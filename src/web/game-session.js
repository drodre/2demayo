import { Game, SIDE, PHASE, order, enterOrder, CARDS } from '../engine/index.js';

const clone = (value) => JSON.parse(JSON.stringify(value));
const otherSide = (side) => side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH;

/**
 * Coordinador local para dos personas en un solo dispositivo.
 * Mantiene los borradores fuera de Game hasta que ambas personas confirman:
 * así el motor sigue siendo la fuente de verdad y la UI no filtra órdenes.
 */
export class LocalSession {
  constructor({ seed = 1 } = {}) {
    this.game = new Game({ seed });
    // La elección inicial pertenece a la mesa: no se selecciona ni se juega
    // Artillería (ni Murat) automáticamente.
    this.startingCardsAcknowledged = false;
    this.preparationAcknowledged = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.drafts = { [SIDE.FRENCH]: [], [SIDE.SPANISH]: [] };
    this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.passFor = null;
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
    this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.resolutionConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    // Compatibilidad con la API anterior: solo se usa si una llamada legacy a
    // resolve() ya fue rechazada por falta de sincronización física.
    this.legacyResolutionAdvanceRequested = false;
    // Volver a editar órdenes reveladas exige consentimiento bilateral. El
    // snapshot se toma antes de revelar/jugar cartas para que una corrección
    // pueda devolver cartas, efectos y órdenes a un estado explícito, sin
    // consumirlos ni perder vínculos por índice.
    this.movementRecovery = null;
    this.movementRecoveryBase = null;
  }

  publicModel() {
    const s = this.game.state;
    return {
      turn: s.turn,
      phase: s.phase,
      initiative: s.initiative,
      board: clone(s.board),
      contestedAreas: this.game.contestedAreas(),
      movementRevealed: s.phase === PHASE.MOVEMENT || s.phase === PHASE.RESOLUTION || s.phase === PHASE.GAME_OVER,
      // Hechos de mesa, no información oculta: permiten a la UI deshabilitar
      // botones con precisión y evitan que los bots tengan que inferirlos
      // (HALLAZGOS H0.1).
      movementExecuted: Boolean(s.movementExecuted),
      resolutionApplied: Boolean(s.resolutionApplied),
      winner: s.winner,
      startingCardsDone: s.startingCardsDone,
      startingCardsAcknowledged: this.startingCardsAcknowledged,
      preparationAcknowledged: { ...this.preparationAcknowledged },
      preparationDrawn: { ...s.preparationDrawn },
      // La mesa solo sabe que existe una obligación; la identidad queda en
      // la vista privada del lado que debe jugarla.
      pendingImmediate: Object.values(s.hands).flat().filter((cardId) => CARDS[cardId]?.playImmediately).length,
      movementRecovery: this.movementRecovery ? {
        reason: this.movementRecovery.reason,
        requested: { ...this.movementRecovery.requested },
        revealedOrders: clone(this.movementRecovery.revealedOrders),
      } : null,
      // El historial completo está disponible; la UI decide cómo desplazarlo.
      log: this.game.getPublicLog(),
    };
  }

  /** Modelo privado: nunca contiene la mano, borrador u órdenes del rival. */
  privateModel(side) {
    const s = this.game.state;
    return {
      side,
      hand: [...s.hands[side]],
      // Solo Francia recibe el rótulo canónico de su elección inicial.
      startingCardChoice: side === SIDE.FRENCH && s.startingCardsDone
        ? (s.inPlay.french.includes('artilleria') ? 'artilleria'
          : s.hands.french.includes('murat') ? 'murat' : null)
        : null,
      ownDraft: clone(this.drafts[side]),
      ownConfirmed: this.confirmed[side],
      passFor: this.passFor,
      phase: s.phase,
      // Solo después de la revelación se hace visible el paquete completo.
      revealedOrders: s.phase === PHASE.MOVEMENT || s.phase === PHASE.RESOLUTION
        ? clone(s.orders) : null,
      allocations: side === SIDE.FRENCH && s.phase === PHASE.MOVEMENT ? clone(s.allocations) : [],
      startingCardsDone: s.startingCardsDone,
      startingCardsAcknowledged: this.startingCardsAcknowledged,
      preparationAcknowledged: this.preparationAcknowledged[side],
      preparationDrawn: s.preparationDrawn[side],
      drawDenied: s.denial[side],
      hasDeniedDraw: s.denial[otherSide(side)],
      canDenyDraw: !this.preparationAcknowledged[side] && this.game.canDenyDraw(side),
      turbaActive: s.effects.turbaActive,
      resolutionPhysicalAcknowledged: this.resolutionPhysicalAcknowledged,
      movementConfirmed: this.movementConfirmed[side],
      resolutionConfirmed: this.resolutionConfirmed[side],
      pendingDecision: s.effects.tiestoPending
        ? { type: 'tiesto', actor: s.effects.tiestoPending.actor, eligibleOrderIds: [...s.effects.tiestoPending.eligibleOrderIds], selectedOrderId: s.effects.tiestoPending.selectedOrderId }
        : s.effects.cancellationPending
          ? { type: s.effects.cancellationPending.cardId, actor: s.effects.cancellationPending.actor, eligibleOrderIds: [...s.effects.cancellationPending.eligibleOrderIds] }
          : null,
    };
  }

  addDraft(side, from, to, cubes = null, options = {}) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('Las órdenes ya no están abiertas');
    // Una orden de ENTRADA de reservas tiene origen fuera de Madrid y se
    // representa con `from: null` (ver `enterOrder`). Sin este caso explícito,
    // `Number(null)` la convertía en el área 0 y el motor la rechazaba: no
    // había forma de escribir una entrada desde la API pública.
    const isEnter = from === null || from === undefined || from === '';
    const parsedTo = Number(to);
    const candidate = isEnter ? enterOrder(parsedTo) : order(Number(from), parsedTo, cubes, options);
    // Validar mediante una copia temporal del paquete, sin publicar el borrador.
    const current = this.game.state.orders[side];
    this.game.state.orders[side] = [];
    try {
      for (const draft of this.drafts[side]) this.game.addOrder(side, draft);
      this.game.addOrder(side, candidate);
    } finally {
      this.game.state.orders[side] = current;
    }
    this.drafts[side].push(candidate);
    return this.privateModel(side);
  }

  removeDraft(side, index) {
    if (this.confirmed[side]) throw new Error('Este paquete ya está confirmado');
    this.drafts[side].splice(index, 1);
  }

  #finalizeOrders(previous) {
    // La escritura de ambos paquetes y el cambio de fase forman una sola
    // operación: una incompatibilidad tardía no puede consumir los borradores
    // ni dejar a una persona bloqueada en «confirmado».
    try {
      this.game.writeOrders(SIDE.FRENCH, this.drafts.french);
      this.game.writeOrders(SIDE.SPANISH, this.drafts.spanish);
      this.game.startMovement();
      this.movementRecoveryBase = {
        gameState: clone(previous.gameState),
        rngState: previous.rngState,
        revealedOrders: clone(this.game.state.orders),
      };
      this.passFor = null;
    } catch (error) {
      this.game.state = previous.gameState;
      if (previous.rngState != null) this.game.rng.setState(previous.rngState);
      this.drafts = previous.drafts;
      // Una finalización fallida reabre ambos paquetes para que los dos lados
      // puedan corregir o cambiar entre confirmar y pasar.
      this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
      this.passFor = null;
      throw error;
    }
  }

  confirm(side) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('No se pueden confirmar órdenes ahora');
    if (this.confirmed[side]) return this.privateModel(side);
    if (this.drafts[side].length === 0) throw new Error('Añade al menos una orden o usa «pasar»');
    const previous = {
      gameState: clone(this.game.state),
      drafts: clone(this.drafts),
      confirmed: { ...this.confirmed },
      passFor: this.passFor,
      rngState: this.game.rng.getState?.(),
    };
    this.confirmed[side] = true;
    this.passFor = otherSide(side);
    if (this.confirmed.french && this.confirmed.spanish) this.#finalizeOrders(previous);
    return this.privateModel(side);
  }

  pass(side) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('No se puede pasar ahora');
    if (this.confirmed[side]) return;
    const previous = {
      gameState: clone(this.game.state),
      drafts: clone(this.drafts),
      confirmed: { ...this.confirmed },
      passFor: this.passFor,
      rngState: this.game.rng.getState?.(),
    };
    // Pasar vacía únicamente el paquete propio; el del rival sigue intacto.
    this.drafts[side] = [];
    this.confirmed[side] = true;
    this.passFor = otherSide(side);
    if (this.confirmed.french && this.confirmed.spanish) this.#finalizeOrders(previous);
  }

  draw(side) {
    if (this.game.state.phase !== PHASE.PREPARATION) throw new Error('No estamos en Preparación');
    if (this.preparationAcknowledged[side]) throw new Error('Esta preparación ya está confirmada');
    return this.game.draw(side);
  }

  denyDraw(side) {
    if (this.game.state.phase !== PHASE.PREPARATION) throw new Error('No estamos en Preparación');
    if (this.preparationAcknowledged[side]) throw new Error('Esta preparación ya está confirmada');
    if (this.game.state.preparationDrawn[otherSide(side)]) {
      throw new Error('La denegación debe hacerse antes de que el rival robe');
    }
    this.game.denyDraw(side);
    return this.privateModel(side);
  }

  playCard(side, cardId, target = {}) {
    if (this.game.state.phase === PHASE.PREPARATION) {
      if (this.preparationAcknowledged[side]) throw new Error('Esta preparación ya está confirmada');
    } else if (![PHASE.MOVEMENT, PHASE.RESOLUTION].includes(this.game.state.phase)) {
      throw new Error('Las cartas no se pueden jugar en esta fase');
    } else if ((this.game.state.phase === PHASE.MOVEMENT && this.movementConfirmed[side]) ||
               (this.game.state.phase === PHASE.RESOLUTION && this.resolutionConfirmed[side])) {
      throw new Error('Este bando ya confirmó la ventana de cartas');
    } else if (this.game.state.phase === PHASE.RESOLUTION && this.game.state.resolutionApplied) {
      throw new Error('Las bajas de Resolución ya fueron aplicadas; confirma la sincronización física');
    }
    return this.game.playCard(side, cardId, target);
  }

  activateSpanishVictory(side, cardIds) {
    if (side !== SIDE.SPANISH) throw new Error('La combinación de Ruiz corresponde a España');
    if (this.game.state.phase === PHASE.GAME_OVER) throw new Error('La partida ya ha terminado');
    if (this.game.state.phase === PHASE.MOVEMENT && !this.game.state.movementExecuted) {
      throw new Error('Ruiz puede elegirse en Movimiento después de ejecutar las órdenes');
    }
    if (this.game.state.phase === PHASE.RESOLUTION && !this.physicalMoveAcknowledged) {
      throw new Error('Ruiz puede elegirse en Resolución después de sincronizar el Movimiento');
    }
    return this.game.activateSpanishVictory(cardIds);
  }

  chooseTiestoLegrandGroup(side, orderId) {
    return this.game.chooseTiestoLegrandGroup(side, { orderId });
  }

  chooseDisorderOrder(side, orderId) {
    return this.game.chooseDisorderOrder(side, { orderId });
  }

  confirmMovement(side) {
    if (this.game.state.phase !== PHASE.MOVEMENT || this.game.state.movementExecuted) throw new Error('El Movimiento no está abierto para cartas');
    if ((this.game.state.effects.tiestoPending && !this.game.state.effects.tiestoPending.selectedOrderId) || this.game.state.effects.cancellationPending) throw new Error('Resuelve primero la decisión pendiente');
    this.movementConfirmed[side] = true;
    if (this.movementConfirmed.french && this.movementConfirmed.spanish) {
      try {
        this.executeMovement();
      } catch (error) {
        // La ejecución es transaccional. Para editar una orden ya revelada se
        // exige después consentimiento bilateral; no se restauran cartas ni efectos.
        this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
        this.movementRecovery = {
          reason: error.message,
          requested: { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false },
          revealedOrders: clone(this.game.state.orders),
          // No es el estado parcialmente calculado: es el snapshot anterior a
          // la revelación. Así también se restauran cartas/efectos y cualquier
          // orden cancelada durante el intento, de forma bilateral y visible.
          snapshot: clone(this.movementRecoveryBase),
        };
        throw new Error(`Movimiento rechazado sin cambios: ${error.message}. Corrige la asignación o solicita corrección bilateral y vuelve a confirmar.`);
      }
    }
    return this.publicModel();
  }

  confirmResolution(side) {
    if (this.game.state.phase !== PHASE.RESOLUTION || this.game.state.resolutionApplied) throw new Error('La Resolución no está abierta para cartas');
    this.resolutionConfirmed[side] = true;
    if (this.resolutionConfirmed.french && this.resolutionConfirmed.spanish) this.acknowledgeResolutionForBoard();
    return this.publicModel();
  }

  acknowledgeResolutionForBoard() {
    if (!this.resolutionConfirmed.french || !this.resolutionConfirmed.spanish) throw new Error('Ambos bandos deben confirmar las cartas de Resolución');
    this.game.resolve({ deferAdvance: true });
  }

  acknowledgePreparation(side) {
    if (this.game.state.phase !== PHASE.PREPARATION) throw new Error('La Preparación ya terminó');
    const pendingImmediate = Object.values(this.game.state.hands).flat()
      .find((cardId) => CARDS[cardId]?.playImmediately);
    if (pendingImmediate) {
      // Este error puede aparecer en la vista compartida al confirmar el lado
      // rival: la identidad solo debe seguir en el modelo privado de su dueño.
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de confirmar la Preparación');
    }
    this.preparationAcknowledged[side] = true;
    if (this.preparationAcknowledged.french && this.preparationAcknowledged.spanish) {
      this.game.startOrders();
    }
    return this.publicModel();
  }

  commitFrenchAllocations(allocations) {
    if (this.game.state.phase !== PHASE.MOVEMENT || this.game.state.movementExecuted) throw new Error('Las asignaciones solo se pueden cambiar en Movimiento antes de ejecutar');
    this.game.commitFrenchAllocations(allocations);
    return this.privateModel(SIDE.FRENCH);
  }

  /** Editar un paquete revelado requiere aceptación de ambos bandos. La
   * corrección restaura el snapshot anterior a la revelación y lo anuncia en
   * el feed: cartas, efectos y vínculos no se consumen ni se pierden. */
  requestMovementCorrection(side) {
    if (this.game.state.phase !== PHASE.MOVEMENT || this.game.state.movementExecuted) throw new Error('Solo se puede solicitar corrección tras un Movimiento rechazado');
    if (!this.movementRecovery) throw new Error('No hay un Movimiento rechazado que corregir');
    this.movementRecovery.requested[side] = true;
    if (this.movementRecovery.requested.french && this.movementRecovery.requested.spanish) {
      const snapshot = this.movementRecovery.snapshot;
      this.game.state = clone(snapshot.gameState);
      if (snapshot.rngState != null) this.game.rng.setState(snapshot.rngState);
      // Las órdenes vuelven a ser borradores con sus IDs revelados. Las que no
      // se toquen los conservan; una orden nueva recibirá un ID nuevo al cerrar
      // el paquete. El snapshot restaura además cartas y efectos asociados.
      this.drafts = clone(snapshot.revealedOrders);
      this.game.state.log.push({
        turn: this.game.state.turn,
        phase: this.game.state.phase,
        msg: 'Corrección bilateral: se restaura el estado anterior a la revelación; órdenes, cartas y efectos del intento rechazado no se consumen ni se pierden.',
      });
      this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
      this.passFor = null;
      this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
      this.movementRecovery = null;
      this.movementRecoveryBase = null;
    }
    return this.publicModel();
  }

  reopenOrdersForCorrection(side) { return this.requestMovementCorrection(side); }

  executeMovement() {
    if (this.game.state.phase !== PHASE.MOVEMENT) throw new Error('No estamos en Movimiento');
    if ((this.game.state.effects.tiestoPending && !this.game.state.effects.tiestoPending.selectedOrderId) || this.game.state.effects.cancellationPending) throw new Error('Hay una decisión pendiente que debe resolver el bando indicado');
    // El motor puede cancelar un paquete después de haber calculado y aplicado
    // el otro bando. En la sesión web el intento completo es atómico: el
    // snapshot es el inmediatamente anterior a ejecutar (no el de antes de
    // revelar, que se reserva para la corrección bilateral).
    const attempt = {
      gameState: clone(this.game.state),
      rngState: this.game.rng.getState?.(),
      session: {
        physicalMoveAcknowledged: this.physicalMoveAcknowledged,
        resolutionPhysicalAcknowledged: this.resolutionPhysicalAcknowledged,
        resolutionConfirmed: { ...this.resolutionConfirmed },
      },
    };
    const logStart = attempt.gameState.log.length;
    this.game.executeMovement();
    const rejection = this.game.state.log
      .slice(logStart)
      .find((entry) => /se CANCELA el paquete (?:español|francés)/i.test(entry.msg));
    if (rejection) {
      // No conservamos los movimientos ni los avisos intermedios que el motor
      // haya producido antes de descubrir el rechazo. El diagnóstico vive en
      // movementRecovery y sigue siendo visible sin contaminar el feed público.
      this.game.state = attempt.gameState;
      if (attempt.rngState != null) this.game.rng.setState(attempt.rngState);
      this.physicalMoveAcknowledged = attempt.session.physicalMoveAcknowledged;
      this.resolutionPhysicalAcknowledged = attempt.session.resolutionPhysicalAcknowledged;
      this.resolutionConfirmed = { ...attempt.session.resolutionConfirmed };
      this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
      this.movementRecovery = {
        reason: rejection.msg.replace(/^⚠️\s*/, ''),
        requested: { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false },
        revealedOrders: clone(this.game.state.orders),
        // La recuperación bilateral sigue volviendo al snapshot previo a
        // revelar/jugar, con cartas, efectos, historial e IDs intactos.
        snapshot: clone(this.movementRecoveryBase),
        attemptSnapshot: attempt,
      };
      throw new Error(`Movimiento rechazado sin cambios: ${this.movementRecovery.reason}. Corrige la asignación o solicita corrección bilateral y vuelve a confirmar.`);
    }
    // Un reintento directo (por ejemplo, corrigiendo solo la asignación
    // francesa) no pasa por la corrección bilateral: el intento ya terminó y
    // no debe quedar visible ningún aviso, botón ni bloqueo de recuperación.
    this.movementRecovery = null;
    this.movementRecoveryBase = null;
    this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
    this.resolutionConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    return this.publicModel();
  }

  acknowledgePhysicalMovement() {
    if (!this.game.state.movementExecuted) throw new Error('El motor aún no ha ejecutado el Movimiento');
    if (this.game.state.phase !== PHASE.MOVEMENT) throw new Error('El Movimiento ya fue sincronizado');
    this.physicalMoveAcknowledged = true;
    this.game.startResolution();
    // Resolución queda abierta: ambos bandos tienen ahora una ventana real
    // para jugar cartas con objetivo antes de calcular las bajas.
  }

  acknowledgePhysicalResolution() {
    if (this.game.state.phase !== PHASE.RESOLUTION) throw new Error('La Resolución aún no está abierta');
    if (!this.game.state.resolutionApplied) {
      if (!this.legacyResolutionAdvanceRequested) {
        throw new Error('Las bajas de Resolución aún no han sido aplicadas por el motor');
      }
      // Compatibilidad puntual con la API anterior; la UI nunca expone esta
      // vía y muestra el botón solo después de resolutionApplied=true.
      this.game.resolve({ deferAdvance: true });
    }
    if (!this.resolutionConfirmed.french || !this.resolutionConfirmed.spanish) {
      // La ruta legacy no tenía ventana bilateral; conserva su contrato sin
      // publicar decisiones privadas en la sesión nueva.
      if (!this.legacyResolutionAdvanceRequested) throw new Error('Ambos bandos deben confirmar las cartas de Resolución');
    }
    this.resolutionPhysicalAcknowledged = true;
    this.legacyResolutionAdvanceRequested = false;
  }

  resolve() {
    if (!this.physicalMoveAcknowledged) throw new Error('Confirma primero que el tablero físico refleja el Movimiento');
    if (!this.resolutionPhysicalAcknowledged) {
      this.legacyResolutionAdvanceRequested = true;
      throw new Error('Confirma primero que el tablero físico refleja la Resolución');
    }
    this.game.resolve();
    this.drafts = { [SIDE.FRENCH]: [], [SIDE.SPANISH]: [] };
    this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.passFor = null;
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
    this.movementConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.resolutionConfirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.preparationAcknowledged = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    return this.publicModel();
  }

  setupStartingCards(frenchCard) {
    if (this.game.state.phase !== PHASE.PREPARATION) throw new Error('Las cartas iniciales solo se eligen en Preparación');
    this.game.setupStartingCards({ frenchCard, playImmediately: frenchCard === 'artilleria' });
    this.startingCardsAcknowledged = false;
    return this.publicModel();
  }

  /** Ambas personas confirman que la preparación física coincide con la elección. */
  acknowledgeStartingCards() {
    if (!this.game.state.startingCardsDone) throw new Error('Elige primero la carta inicial francesa');
    if (this.game.state.phase !== PHASE.PREPARATION) throw new Error('La Preparación ya terminó');
    this.startingCardsAcknowledged = true;
    this.game.startOrders();
    return this.publicModel();
  }

  /** Avance explícito de la preparación mínima de esta iteración. */
  beginOrders() {
    return this.acknowledgeStartingCards();
  }
}

export { SIDE, PHASE, otherSide };
