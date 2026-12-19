import { Game, SIDE, PHASE, order } from '../engine/index.js';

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
    this.drafts = { [SIDE.FRENCH]: [], [SIDE.SPANISH]: [] };
    this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.passFor = null;
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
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
      winner: s.winner,
      startingCardsDone: s.startingCardsDone,
      startingCardsAcknowledged: this.startingCardsAcknowledged,
      log: this.game.getLog().slice(-8),
    };
  }

  /** Modelo privado: nunca contiene la mano, borrador u órdenes del rival. */
  privateModel(side) {
    const s = this.game.state;
    return {
      side,
      hand: [...s.hands[side]],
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
      resolutionPhysicalAcknowledged: this.resolutionPhysicalAcknowledged,
    };
  }

  addDraft(side, from, to) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('Las órdenes ya no están abiertas');
    const parsedFrom = Number(from);
    const parsedTo = Number(to);
    const candidate = order(parsedFrom, parsedTo);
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

  confirm(side) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('No se pueden confirmar órdenes ahora');
    if (this.confirmed[side]) return this.privateModel(side);
    if (this.drafts[side].length === 0) throw new Error('Añade al menos una orden o usa «pasar»');
    this.confirmed[side] = true;
    this.passFor = otherSide(side);
    if (this.confirmed.french && this.confirmed.spanish) {
      this.game.writeOrders(SIDE.FRENCH, this.drafts.french);
      this.game.writeOrders(SIDE.SPANISH, this.drafts.spanish);
      this.game.startMovement();
      this.passFor = null;
    }
    return this.privateModel(side);
  }

  pass(side) {
    if (this.game.state.phase !== PHASE.ORDERS) throw new Error('No se puede pasar ahora');
    if (this.confirmed[side]) return;
    this.drafts[side] = [];
    this.confirmed[side] = true;
    this.passFor = otherSide(side);
    if (this.confirmed.french && this.confirmed.spanish) {
      // Pasar solo vacía el paquete de quien pasa; el del rival sigue intacto.
      this.game.writeOrders(SIDE.FRENCH, this.drafts.french);
      this.game.writeOrders(SIDE.SPANISH, this.drafts.spanish);
      this.game.startMovement();
      this.passFor = null;
    }
  }

  commitFrenchAllocations(allocations) {
    this.game.commitFrenchAllocations(allocations);
  }

  executeMovement() {
    if (this.game.state.phase !== PHASE.MOVEMENT) throw new Error('No estamos en Movimiento');
    this.game.executeMovement();
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
    return this.publicModel();
  }

  acknowledgePhysicalMovement() {
    if (!this.game.state.movementExecuted) throw new Error('El motor aún no ha ejecutado el Movimiento');
    if (this.game.state.phase !== PHASE.MOVEMENT) throw new Error('El Movimiento ya fue sincronizado');
    this.physicalMoveAcknowledged = true;
    this.game.startResolution();
    // El motor calcula las bajas ahora, pero el turno queda detenido para
    // enseñar instrucciones y sincronizar el tablero físico.
    this.game.resolve({ deferAdvance: true });
  }

  acknowledgePhysicalResolution() {
    if (this.game.state.phase !== PHASE.RESOLUTION) throw new Error('La Resolución aún no está abierta');
    this.resolutionPhysicalAcknowledged = true;
  }

  resolve() {
    if (!this.physicalMoveAcknowledged) throw new Error('Confirma primero que el tablero físico refleja el Movimiento');
    if (!this.resolutionPhysicalAcknowledged) throw new Error('Confirma primero que el tablero físico refleja la Resolución');
    this.game.resolve();
    this.drafts = { [SIDE.FRENCH]: [], [SIDE.SPANISH]: [] };
    this.confirmed = { [SIDE.FRENCH]: false, [SIDE.SPANISH]: false };
    this.passFor = null;
    this.physicalMoveAcknowledged = false;
    this.resolutionPhysicalAcknowledged = false;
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
