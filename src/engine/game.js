// ============================================================
// Motor del juego "2 de Mayo".
//
// Máquina de estados: Preparación → Órdenes → Movimiento → Resolución.
// El estado (`this.state`) es un objeto POJO serializable para poder
// guardar/cargar partidas y, más adelante, montar una UI encima.
//
// Interpretaciones del reglamento documentadas en DEVELOPMENT.md.
// ============================================================

import {
  SIDE, PHASE, MAX_TURN, FRENCH_MAX_ORDERS, FRENCH_FREE_ORIGIN_AREAS,
  GATE_AREAS, RESERVES_PER_GATE, RESERVES_ENTER_TURN, FRENCH_DEFEAT_THRESHOLD,
  RECRUIT_RED_RESERVED, RECRUIT_BLUE_RESERVED, FRENCH_SETUP, SPANISH_SETUP,
} from './constants.js';
import { AREA_IDS, areAdjacent, isGate } from './board.js';
import {
  CARDS, FRENCH_DECK, SPANISH_DECK, getCard,
  strengthBonusFor, artilleryBlocksSpanishRoute,
} from './cards.js';
import { describeOrder } from './orders.js';
import { makeRng, shuffle } from './rng.js';

const otherSide = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);
const sideName = (side) => (side === SIDE.FRENCH ? 'Francia' : 'España');

export class Game {
  /** @param {{seed?: number}} opts */
  constructor({ seed = 1 } = {}) {
    this.seed = seed;
    this.rng = makeRng(seed);
    this.state = this.#createState();
  }

  // ------------------------------------------------------------
  // Estado inicial / puesta en escena
  // ------------------------------------------------------------

  #createState() {
    const board = {};
    for (const id of AREA_IDS) board[id] = { french: 0, spanish: 0 };
    for (const [area, n] of Object.entries(FRENCH_SETUP)) board[area].french = n;
    for (const area of SPANISH_SETUP) board[area].spanish = 1;

    return {
      turn: 1,
      phase: PHASE.PREPARATION,
      // La Resolución solo puede abrirse después de ejecutar Movimiento.
      // Forma parte del estado para conservarse al serializar una partida.
      movementExecuted: false,
      // Permite mostrar y sincronizar las bajas antes de avanzar de turno.
      resolutionApplied: false,
      board,
      reserves: {
        gates: Object.fromEntries(GATE_AREAS.map((g) => [g, RESERVES_PER_GATE])),
        red: RECRUIT_RED_RESERVED,   // cubos españoles reservados (reclutamiento)
        blue: RECRUIT_BLUE_RESERVED, // cubo francés reservado (reclutamiento)
      },
      // Convención: el ÚLTIMO elemento del array es la próxima carta a robar.
      decks: {
        french: shuffle([...FRENCH_DECK], this.rng),
        spanish: shuffle([...SPANISH_DECK], this.rng),
      },
      hands: { french: [], spanish: [] },
      discards: { french: [], spanish: [] },
      inPlay: { french: [], spanish: [] }, // cartas persistentes/visibles
      effects: {
        joseBlas: null,      // { area, expiresAfterTurn, leaveUntilTurn }
        turbaActive: false,  // este turno el español puede dividir un solo grupo en dos
        turbaSplitOrigin: null, // origen de la única división permitida por La turba se dispersa
        presosActive: false, // compatibilidad: este turno hay una selección de Presos
        presosSelection: null, // { area, order, orderId, omitResolution }
        cancellationPending: null, // { cardId, actor, eligibleOrderIds } — elección española obligatoria
        tiestoPending: null, // { cardId, actor, eligibleOrderIds, selectedOrderId?, origin? }
        muratActive: false, // solo este Movimiento; no es una carta permanente
        caballeriaPending: null, // { cardId, actor, orderId, eligibleOrderIds }
        // Bonus elegidos para la Resolución abierta; se limpian al resolver el turno.
        resolutionBonuses: { french: null, spanish: null },
        fuegoCerrado: null, // { area } — segunda Resolución solo de esa zona
        spanishVictory: null, // { cards: [...] } — Ruiz activado con Alcalde y/o Fusilamientos
        // TODO: efectos del resto de cartas cuando se conozca su texto.
      },
      orders: { french: [], spanish: [] },
      nextOrderId: 1,
      allocations: [], // Francia: [{ order: índice, orderId, cubes: nº }]
      denial: { french: false, spanish: false }, // robadura denegada este turno
      preparationDrawn: { french: false, spanish: false }, // una robadura normal por jugador y turno
      eliminated: { french: 0, spanish: 0 },   // cubos perdidos por cada bando
      eliminatedBy: { french: 0, spanish: 0 }, // cubos eliminados POR cada bando
      initiative: SIDE.SPANISH, // empate de iniciativa → español [CONFIRMADO]
      victoryThreshold: FRENCH_DEFEAT_THRESHOLD,
      startingCardsDone: false,
      winner: null,
      log: [{
        turn: 1,
        phase: PHASE.PREPARATION,
        msg: '--- Turno 1: fase de Preparación ---',
        public: true,
      }],
    };
  }

  #log(msg, { public: isPublic = true } = {}) {
    this.state.log.push({ turn: this.state.turn, phase: this.state.phase, msg, public: isPublic });
  }

  #requirePhase(...phases) {
    if (!phases.includes(this.state.phase)) {
      throw new Error(
        `Acción no permitida en la fase '${this.state.phase}' (se requiere: ${phases.join(' ó ')})`,
      );
    }
  }

  /** Cartas iniciales del turno 1. [CONFIRMADO]
   *  - España: José Blas Molina y Soriano va a su mano (acción de Preparación).
   *  - Francia: elige entre Artillería o Murat; la otra carta vuelve al mazo.
   *    Si `playImmediately`, la elegida se deja visible toda la partida. */
  setupStartingCards({ frenchCard, playImmediately = false }) {
    const st = this.state;
    if (st.turn !== 1 || st.phase !== PHASE.PREPARATION) {
      throw new Error('Las cartas iniciales solo se eligen en la Preparación del turno 1');
    }
    if (st.startingCardsDone) throw new Error('Las cartas iniciales ya se eligieron');
    if (frenchCard !== 'artilleria' && frenchCard !== 'murat') {
      throw new Error('Francia solo puede elegir entre Artillería o Mariscal Murat');
    }
    if (frenchCard === 'murat' && playImmediately) {
      throw new Error('Mariscal Murat no puede revelarse en el turno 1; solo Artillería puede jugarse de inmediato');
    }
    // Francia: la elegida sale del mazo; la otra vuelve.
    const deck = st.decks.french;
    const idx = deck.indexOf(frenchCard);
    if (idx === -1) throw new Error(`La carta ${frenchCard} no está en el mazo francés`);
    deck.splice(idx, 1);
    const other = frenchCard === 'artilleria' ? 'murat' : 'artilleria';
    if (playImmediately) {
      st.inPlay.french.push(frenchCard);
      this.#log(`Francia juega ${CARDS[frenchCard].name} de inmediato (visible toda la partida).`);
    } else {
      st.hands.french.push(frenchCard);
    }
    deck.push(other);
    this.#log(`Francia conserva ${CARDS[frenchCard].name}; ${CARDS[other].name} vuelve al mazo.`, { public: false });

    // España: José Blas a mano.
    const sDeck = st.decks.spanish;
    const sIdx = sDeck.indexOf('jose_blas_molina');
    if (sIdx !== -1) sDeck.splice(sIdx, 1);
    st.hands.spanish.push('jose_blas_molina');
    this.#log('España elige José Blas Molina y Soriano como acción de Preparación del turno 1.', { public: false });

    st.startingCardsDone = true;
  }

  // ------------------------------------------------------------
  // Fase 1: Preparación
  // ------------------------------------------------------------

  /** Roba 1 carta. Lanza error si la robadura fue denegada. */
  draw(side) {
    this.#requirePhase(PHASE.PREPARATION);
    const st = this.state;
    const pendingImmediate = this.#pendingImmediateCards();
    if (pendingImmediate.length > 0) {
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de continuar');
    }
    if (st.preparationDrawn[side]) {
      throw new Error(`${sideName(side)} ya ha robado una carta en esta Preparación`);
    }
    if (st.denial[side]) {
      throw new Error(`${sideName(side)}: su robadura ha sido denegada por el rival`);
    }
    if (st.denial[otherSide(side)]) {
      throw new Error(`${sideName(side)} ya ha denegado el robo rival en esta Preparación`);
    }
    st.preparationDrawn[side] = true;
    const deck = st.decks[side];
    if (deck.length === 0) {
      this.#log(`${sideName(side)}: el mazo está vacío, no roba.`, { public: false });
      return null;
    }
    const cardId = deck.pop();
    const card = CARDS[cardId];
    this.#log(`${sideName(side)} roba una carta.`, { public: false });
    if (card.revealOnDraw) {
      // Fusilamientos no pasa por una mano: se revela al robar y queda
      // visible de forma permanente, sin consumir una segunda robadura.
      if (!st.inPlay[side].includes(cardId)) st.inPlay[side].push(cardId);
      this.#log(`${card.name} se revela y queda visible permanentemente.`);
      return cardId;
    }
    st.hands[side].push(cardId);
    if (card.playImmediately) {
      // La identidad de una carta privada no se anuncia a la mesa hasta que
      // su juego haga público el efecto.
      this.#log(`⚠️ Hay una carta que debe jugarse INMEDIATAMENTE.`, { public: false });
    }
    return cardId;
  }

  /**
   * Activa la victoria española de Ruiz de forma atómica.
   *
   * Las únicas combinaciones legales son Ruiz+Alcalde (ambas cartas en mano)
   * o Ruiz solo cuando Fusilamientos ya está revelada en `inPlay.french`.
   * Si las tres están disponibles, la primera combinación consume Ruiz y
   * Alcalde y Fusilamientos sigue siendo el habilitante visible.
   */
  activateSpanishVictory(cardIds) {
    const st = this.state;
    const pendingImmediate = this.#pendingImmediateCards();
    if (pendingImmediate.length > 0) {
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de activar una victoria');
    }
    if (st.phase === PHASE.GAME_OVER) throw new Error('La partida ya ha terminado');
    if (!Array.isArray(cardIds) ||
        !cardIds.every((id) => id === 'jacinto_ruiz' || id === 'alcalde_mostoles') ||
        new Set(cardIds).size !== cardIds.length) {
      throw new Error('La combinación debe indicar Ruiz y, opcionalmente, Alcalde, sin repetir cartas');
    }
    const hasRuiz = cardIds.includes('jacinto_ruiz');
    const hasAlcalde = cardIds.includes('alcalde_mostoles');
    const hasFusilamientos = st.inPlay.french.includes('fusilamientos');
    if (!hasRuiz || (!hasAlcalde && !hasFusilamientos)) {
      throw new Error('Ruiz debe combinarse con Alcalde y/o Fusilamientos revelada');
    }
    if (cardIds.length !== (hasAlcalde ? 2 : 1)) {
      throw new Error('La combinación solicitada no es válida');
    }
    const hand = st.hands.spanish;
    if (cardIds.some((id) => !hand.includes(id))) {
      throw new Error('Ruiz y Alcalde deben estar en la mano española para consumirlos');
    }

    // Todas las comprobaciones preceden a cualquier mutación: una llamada
    // inválida no consume cartas ni habilita una victoria parcial.
    for (const id of cardIds) {
      hand.splice(hand.indexOf(id), 1);
      st.discards.spanish.push(id);
    }
    st.effects.spanishVictory = { cards: [...cardIds, ...(hasFusilamientos ? ['fusilamientos'] : [])] };
    this.#log(`España activa la combinación de ${cardIds.join(' + ')}${hasFusilamientos ? ' + Fusilamientos' : ''}.`);
    this.#checkSpanishVictory();
    return true;
  }

  #pendingImmediateCards() {
    return [SIDE.FRENCH, SIDE.SPANISH]
      .flatMap((side) => this.state.hands[side]
        .filter((cardId) => CARDS[cardId]?.playImmediately));
  }

  /** Comprueba la victoria especial sin alterar el contador de bajas ni el turno. */
  #checkSpanishVictory() {
    const st = this.state;
    if (!st.effects?.spanishVictory || st.eliminated.french < 3) return false;
    // La comprobación puede repetirse en la misma Resolución; el resultado
    // terminal ya anunciado no debe volver a registrarse.
    if (st.phase === PHASE.GAME_OVER && st.winner === SIDE.SPANISH) return true;
    st.phase = PHASE.GAME_OVER;
    st.winner = SIDE.SPANISH;
    this.#log('=== Victoria inmediata de España: 3 unidades francesas eliminadas ===');
    return true;
  }

  /** ¿`side` puede negar la robadura del rival? (rival tiene ≥3 cartas más) [CONFIRMADO] */
  canDenyDraw(side) {
    const st = this.state;
    if (this.#pendingImmediateCards().length > 0) return false;
    // La decisión debe llegar antes de que el rival consuma su robadura y
    // quien deniega no puede haber elegido ya robar este turno.
    if (st.preparationDrawn[otherSide(side)] || st.preparationDrawn[side]) return false;
    if (st.denial[otherSide(side)]) return false;
    return st.hands[otherSide(side)].length - st.hands[side].length >= 3;
  }

  /** Niega la robadura del rival este turno de Preparación.
   *  Denegar y robar son elecciones excluyentes para quien decide. */
  denyDraw(side) {
    this.#requirePhase(PHASE.PREPARATION);
    const pendingImmediate = this.#pendingImmediateCards();
    if (pendingImmediate.length > 0) {
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de denegar o decidir');
    }
    if (this.state.preparationDrawn[otherSide(side)]) {
      throw new Error('La denegación debe hacerse antes de que el rival robe');
    }
    if (this.state.preparationDrawn[side]) {
      throw new Error(`${sideName(side)} ya ha elegido robar en esta Preparación`);
    }
    if (!this.canDenyDraw(side)) {
      throw new Error(`${sideName(side)} no tiene 3+ cartas menos que su rival: no puede denegar`);
    }
    this.state.denial[otherSide(side)] = true;
    this.#log(`${sideName(side)} niega la opción de robar a ${sideName(otherSide(side))}.`);
  }

  // ------------------------------------------------------------
  // Cartas (la fase permitida depende de cada carta)
  // ------------------------------------------------------------

  /** Juega una carta de la mano. `target` depende de la carta
   *  (p.ej. { area } para José Blas, { discardCardId } para Colaboración).
   *  Las cartas de Resolución se juegan tras `startResolution()` y antes de `resolve()`. */
  playCard(side, cardId, target = {}) {
    this.#requirePhase(PHASE.PREPARATION, PHASE.ORDERS, PHASE.MOVEMENT, PHASE.RESOLUTION);
    const st = this.state;
    const card = getCard(cardId);
    const pendingImmediate = this.#pendingImmediateCards();
    if (pendingImmediate.length > 0 && !pendingImmediate.includes(cardId)) {
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de otra decisión');
    }
    if (card.side !== side) throw new Error(`${card.name} no es una carta de ${sideName(side)}`);
    if (card.effect === 'spanish_victory_combination') {
      throw new Error(`${card.name}: usa activateSpanishVictory([...]) para jugar la combinación atómicamente`);
    }
    if (card.revealOnDraw) {
      throw new Error(`${card.name}: se revela automáticamente al robar y no es una carta privada jugable`);
    }
    const hand = st.hands[side];
    const idx = hand.indexOf(cardId);
    if (idx === -1) throw new Error(`${sideName(side)} no tiene ${card.name} en la mano`);
    if (card.maxTurn && st.turn > card.maxTurn) {
      throw new Error(`${card.name} solo es jugable hasta el turno ${card.maxTurn} (turno actual: ${st.turn})`);
    }
    if (card.minTurn && st.turn < card.minTurn) {
      throw new Error(`${card.name} solo es jugable desde el turno ${card.minTurn}`);
    }
    if (card.playImmediately && st.phase !== PHASE.PREPARATION) {
      throw new Error(`${card.name} debe jugarse inmediatamente al robarla (Preparación)`);
    }
    if (card.phases && !card.phases.includes(st.phase)) {
      throw new Error(`${card.name} solo se juega en: ${card.phases.join(', ')}`);
    }
    if (st.phase === PHASE.RESOLUTION && !card.phases?.includes(PHASE.RESOLUTION)) {
      throw new Error(`${card.name} no se puede jugar durante Resolución`);
    }
    // Validar antes de retirar la carta: un objetivo inválido no la consume.
    const validatedTarget = this.#validateCardTarget(side, card, target);
    // Foto de los cubos franceses de los orígenes asignados, para detectar si
    // la carta los cambia (HALLAZGOS H1.2).
    const allocationsBoardSnapshot = st.allocations.length > 0
      ? Object.fromEntries(AREA_IDS.map((a) => [a, st.board[a].french]))
      : null;
    hand.splice(idx, 1);
    this.#applyCardEffect(side, card, validatedTarget ?? target);
    // HALLAZGOS H1.2: una carta jugada en Movimiento puede CAMBIAR EL TABLERO
    // (reclutar cubos, reducir un grupo) y dejar obsoletas las asignaciones ya
    // comprometidas. Las cartas de cancelación, en cambio, remapean las
    // asignaciones por `orderId` y siguen siendo válidas: invalidar siempre
    // rompería ese flujo. Se comparan los cubos de los orígenes asignados.
    if (st.phase === PHASE.MOVEMENT && !st.movementExecuted && st.allocations.length > 0) {
      const before = allocationsBoardSnapshot;
      const stale = st.allocations.some((allocation) => {
        const order = st.orders.french[allocation.order];
        if (!order || order.enter || order.from == null) return false;
        return before?.[order.from] !== st.board[order.from].french;
      });
      if (stale) {
        st.allocations = [];
        this.#log('Asignaciones francesas descartadas: la carta jugada cambia los cubos de un origen; Francia debe reasignar.');
      }
    }
    // Destino de la carta tras el efecto.
    if (card.persistent || cardId === 'jose_blas_molina') {
      if (!st.inPlay[side].includes(cardId)) st.inPlay[side].push(cardId);
    } else {
      st.discards[side].push(cardId);
    }
  }

  #validateCardTarget(side, card, target) {
    const st = this.state;
    if (card.effect === 'protect_group') {
      // José Blas Molina — impreso: «una agrupación Española de hasta 2 unidades
      // elude la Fase de Resolución este turno»; jugable en Movimiento y/o Resolución.
      if (st.phase === PHASE.RESOLUTION && st.resolutionApplied) {
        throw new Error(`${card.name}: la Resolución de este turno ya se ha aplicado`);
      }
      const spanishInArea = st.board[target.area]?.spanish ?? 0;
      if (target.area == null || spanishInArea <= 0) {
        throw new Error(`${card.name}: se necesita un área con grupo español`);
      }
      if (spanishInArea > 2) {
        throw new Error(
          `${card.name}: solo protege agrupaciones de hasta 2 unidades ` +
          `(el área ${target.area} tiene ${spanishInArea})`,
        );
      }
      return { area: target.area };
    }
    if (card.effect === 'spanish_discard') {
      // El texto exige azar: se ignora cualquier discardCardId legado para que
      // una API/UI no pueda forzar la carta. No se muta nada en la validación.
      return {};
    }
    if (card.effect === 'double_movement') {
      if (side !== SIDE.FRENCH || st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
        throw new Error(`${card.name}: debe jugarse en Movimiento, tras revelar y antes de ejecutar`);
      }
      if (st.effects.caballeriaPending) throw new Error(`${card.name}: ya está activa este turno`);
      const candidates = st.orders.french
        .map((o) => ({ o, orderId: o.orderId }))
        .filter(({ o }) => o.cavalry && o.conditionedOn === 'caballeria' && !o.enter);
      if (candidates.length === 0) {
        throw new Error(`${card.name}: no hay una orden C elegible preparada`);
      }
      const requested = target?.orderId;
      if (requested != null && !candidates.some(({ orderId }) => orderId === requested)) {
        throw new Error(`${card.name}: orderId no identifica una orden C elegible`);
      }
      if (requested == null && candidates.length !== 1) {
        throw new Error(`${card.name}: selecciona una sola orden C mediante orderId`);
      }
      const selected = candidates.find(({ orderId }) => orderId === requested) ?? candidates[0];
      const sameOrigin = st.orders.french.filter((o) => !o.enter && o.from === selected.o.from);
      if (sameOrigin.length !== 1) {
        throw new Error(`${card.name}: la agrupación seleccionada debe tener una sola orden y no puede dividirse`);
      }
      if (st.board[selected.o.from].french < 1 || st.board[selected.o.from].french > 3) {
        throw new Error(`${card.name}: la agrupación efectiva debe tener entre 1 y 3 unidades`);
      }
      if (st.board[selected.o.from].spanish > 0) {
        throw new Error(`${card.name}: el origen está contestado`);
      }
      return { orderId: selected.orderId, eligibleOrderIds: candidates.map(({ orderId }) => orderId) };
    }
    if (card.effect === 'murat') {
      if (side !== SIDE.FRENCH || st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
        throw new Error(`${card.name}: debe jugarse en Movimiento, tras revelar y antes de ejecutar`);
      }
      if (st.effects.muratActive) throw new Error(`${card.name}: ya está activa este turno`);
      if (target && Object.keys(target).length > 0) {
        throw new Error(`${card.name}: no admite objetivo`);
      }
      const origins = new Set(st.orders.french.filter((o) => !o.enter).map((o) => o.from));
      if (origins.size > 5) {
        throw new Error(`${card.name}: afecta como máximo a 5 agrupaciones francesas (orígenes distintos)`);
      }
      return {};
    }
    if (card.effect === 'recruit_red' || card.effect === 'recruit_blue') {
      this.#validateRecruitmentTarget(card, target);
      return;
    }
    if (card.effect === 'unlock_artillery_areas') {
      this.#validatePresosTarget(target);
      return;
    }
    if (card.effect === 'cancel_own_movement_order' ||
        card.effect === 'cancel_french_movement_order' ||
        card.effect === 'cancel_spanish_movement_order' ||
        card.effect === 'cancel_french_entry_to_20') {
      return this.#validateCancellationTarget(side, card, target);
    }
    if (card.effect === 'leave_french_unit_pending') {
      if (side !== SIDE.SPANISH || st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
        throw new Error(`${card.name}: España debe jugarla en Movimiento, tras revelar y antes de ejecutar`);
      }
      if (st.effects.cancellationPending || st.effects.tiestoPending) {
        throw new Error(`${card.name}: no puede jugarse mientras hay otra elección pendiente`);
      }
      if (Object.keys(target ?? {}).length > 0) {
        throw new Error(`${card.name}: España no elige la agrupación; la elección corresponde a Francia`);
      }
      if (this.#eligibleTiestoGroups().length === 0) {
        throw new Error(`${card.name}: no hay una agrupación francesa elegible que pueda dejar 1 unidad en el origen`);
      }
      return {};
    }
    if (card.effect === 'cancel_spanish_movement_order_pending') {
      if (st.effects.cancellationPending || st.effects.tiestoPending) {
        if (st.effects.cancellationPending?.cardId === 'desorden') {
          throw new Error(`${card.name}: no puede jugarse mientras Desorden espera la elección de España`);
        }
        throw new Error(`${card.name}: no puede jugarse mientras hay otra elección pendiente`);
      }
      if (side !== SIDE.FRENCH || st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
        throw new Error(`${card.name}: debe jugarse en Movimiento, tras revelar y antes de ejecutar`);
      }
      if (target && Object.keys(target).length > 0) {
        throw new Error(`${card.name}: Francia no puede elegir la orden; la elección corresponde a España`);
      }
      return {};
    }
    if (card.effect === 'repeat_resolution') {
      if (side !== SIDE.FRENCH || st.phase !== PHASE.RESOLUTION) {
        throw new Error(`${card.name}: debe jugarse durante Resolución`);
      }
      if (st.effects.fuegoCerrado) {
        throw new Error(`${card.name}: ya se ha elegido una segunda Resolución este turno`);
      }
      const area = target?.area;
      if (!Number.isInteger(area) || !AREA_IDS.includes(area)) {
        throw new Error(`${card.name}: selecciona una zona válida explícitamente`);
      }
      if (st.effects.presosSelection?.omitResolution && st.effects.presosSelection.area === area) {
        throw new Error(`${card.name}: Presos de la Cárcel Real omite la Resolución de la zona ${area}`);
      }
      if (st.board[area].french <= 0 || st.board[area].spanish <= 0) {
        throw new Error(`${card.name}: la zona ${area} debe estar en contienda`);
      }
      return { area };
    }
    if (card.effect !== 'resolution_strength_bonus') return;
    const area = target.area;
    const allowedAreas = card.id === 'daoiz' ? [2, 3, 4] : AREA_IDS;
    if (!allowedAreas.includes(area)) {
      throw new Error(`${card.name}: se necesita una zona válida${card.id === 'daoiz' ? ' (2, 3 o 4)' : ''}`);
    }
    // HALLAZGOS E2.3: un bonus de Resolución en una zona SIN contienda no tiene
    // efecto (la Resolución solo actúa donde hay cubos de ambos bandos) y la
    // carta se gastaría en balde. Fuego Cerrado ya exigía contienda; ahora las
    // dos cartas de Resolución comparten el mismo criterio.
    if (!st.board[area] || st.board[area].french <= 0 || st.board[area].spanish <= 0) {
      throw new Error(`${card.name}: la zona ${area} debe estar en contienda (cubos de ambos bandos)`);
    }
    const targetSide = card.id === 'daoiz' ? SIDE.SPANISH : SIDE.FRENCH;
    if (side !== targetSide) {
      throw new Error(`${card.name}: la carta debe jugarla ${sideName(targetSide)}`);
    }
    if (this.state.board[area][targetSide] <= 0) {
      throw new Error(`${card.name}: se necesita una agrupación ${targetSide === SIDE.SPANISH ? 'española' : 'francesa'} en el área ${area}`);
    }
  }

  #normalizeOrderIdentities() {
    const st = this.state;
    st.orders ??= { french: [], spanish: [] };
    st.orders.french ??= [];
    st.orders.spanish ??= [];
    st.nextOrderId ??= 1;

    const orderIds = new Set();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      for (const order of st.orders[side]) {
        if (order.conditionedOn != null &&
            (side !== SIDE.FRENCH || !['murat', 'caballeria'].includes(order.conditionedOn))) {
          throw new Error('Partida restaurada inválida: condición de orden desconocida');
        }
        if (typeof order.orderId !== 'string') continue;
        if (orderIds.has(order.orderId)) {
          throw new Error(`Partida restaurada ambigua: orderId duplicado '${order.orderId}'`);
        }
        orderIds.add(order.orderId);
      }
    }
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      for (const order of st.orders[side]) {
        if (typeof order.orderId === 'string') continue;
        let orderId;
        do {
          orderId = `${side}-${st.nextOrderId++}`;
        } while (orderIds.has(orderId));
        order.orderId = orderId;
        orderIds.add(orderId);
      }
    }

    st.allocations = (st.allocations ?? []).map((allocation) => {
      if (allocation.orderId != null) return allocation;
      const frenchOrder = st.orders.french[allocation.order];
      if (!frenchOrder) {
        throw new Error('Partida restaurada inválida: asignación francesa sin orden');
      }
      return { ...allocation, orderId: frenchOrder.orderId };
    });

    const cavalry = st.effects?.caballeriaPending;
    if (cavalry) {
      const frenchOrders = st.orders.french;
      const ids = new Set(frenchOrders.map((order) => order.orderId));
      if (cavalry.cardId !== 'caballeria' || cavalry.actor !== SIDE.FRENCH ||
          typeof cavalry.orderId !== 'string' || !ids.has(cavalry.orderId) ||
          !Array.isArray(cavalry.eligibleOrderIds) ||
          cavalry.eligibleOrderIds.some((id) => !ids.has(id))) {
        throw new Error('Partida con Caballería pendiente inválida: la selección no coincide con las órdenes restauradas');
      }
    }

    const selection = st.effects?.presosSelection;
    if (!selection) return;
    const spanishOrders = st.orders.spanish;
    let index;
    if (typeof selection.orderId === 'string') {
      index = spanishOrders.findIndex((order) => order.orderId === selection.orderId);
      if (index === -1) {
        throw new Error('Partida restaurada ambigua: la selección de Presos no coincide con las órdenes');
      }
      if (selection.order != null && selection.order !== index) {
        throw new Error('Partida restaurada ambigua: Presos identifica dos órdenes distintas');
      }
    } else if (Number.isInteger(selection.order)) {
      index = selection.order;
      if (!spanishOrders[index]) {
        throw new Error('Partida restaurada inválida: la selección de Presos no existe');
      }
    } else {
      throw new Error('Partida restaurada inválida: la selección de Presos no identifica una orden');
    }
    st.effects.presosSelection = {
      ...selection,
      order: index,
      orderId: spanishOrders[index].orderId,
    };
  }

  #movementOrderId(side, index) {
    this.state.nextOrderId ??= 1;
    const order = this.state.orders[side]?.[index];
    if (!order) throw new Error('La orden seleccionada no existe');
    if (!order.orderId) {
      order.orderId = `${side}-${this.state.nextOrderId++}`;
    }
    return order.orderId;
  }

  #eligibleMovementOrders(side) {
    return this.state.orders[side]
      .map((order, index) => ({ order, index, orderId: this.#movementOrderId(side, index) }))
      .filter(({ order }) => !order.enter);
  }

  #findTargetedMovementOrder(side, target, card) {
    const eligible = this.#eligibleMovementOrders(side);
    if (!target || typeof target.orderId !== 'string') {
      throw new Error(`${card.name}: selecciona una orden mediante orderId (no un índice mutable)`);
    }
    const selected = eligible.find(({ orderId }) => orderId === target.orderId);
    if (!selected) throw new Error(`${card.name}: la orden elegida no es una orden de agrupación elegible`);
    return selected;
  }

  #eligibleTiestoGroups() {
    const byOrigin = new Map();
    for (const entry of this.#eligibleMovementOrders(SIDE.FRENCH)) {
      const { order } = entry;
      if (this.state.board[order.from].french < 2) continue;
      const group = byOrigin.get(order.from) ?? { origin: order.from, orderIds: [], orderCount: 0 };
      group.orderIds.push(entry.orderId);
      group.orderCount += 1;
      byOrigin.set(order.from, group);
    }
    return [...byOrigin.values()].filter(({ origin, orderCount }) =>
      orderCount < this.state.board[origin].french,
    );
  }

  #tiestoGroupForOrder(orderId) {
    const selected = this.#eligibleMovementOrders(SIDE.FRENCH)
      .find(({ orderId: currentId }) => currentId === orderId);
    if (!selected) return null;
    const group = this.#eligibleTiestoGroups().find(({ origin }) => origin === selected.order.from);
    return group ? { ...group, selectedOrderId: orderId } : null;
  }

  #validateTiestoAllocation(allocations) {
    const pending = this.state.effects.tiestoPending;
    if (pending?.origin == null || !Array.isArray(pending.orderIds)) return;
    const selectedAllocations = allocations
      .filter((allocation) => allocation.orderId && pending.orderIds.includes(allocation.orderId));
    // Al elegir la agrupación todavía puede no existir ninguna asignación. En
    // cambio, una asignación ya presentada debe ser completa: dejar menos de
    // grupo−1 cubos no es una ejecución parcial que pueda aprobarse después.
    if (selectedAllocations.length === 0) return;
    const moving = selectedAllocations
      .reduce((sum, allocation) => sum + allocation.cubes, 0);
    const groupSize = this.state.board[pending.origin].french;
    if (moving !== groupSize - 1) {
      throw new Error('Un tiesto: la asignación elegida debe mover exactamente grupo−1 cubos y dejar 1 unidad en el origen');
    }
  }

  #validateCancellationTarget(side, card, target) {
    const st = this.state;
    if (st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
      throw new Error(`${card.name}: debe jugarse en Movimiento, tras revelar y antes de ejecutar`);
    }
    if (st.effects.cancellationPending || st.effects.tiestoPending) {
      if (st.effects.cancellationPending?.cardId === 'desorden') {
        throw new Error(`${card.name}: no puede jugarse mientras Desorden espera la elección de España`);
      }
      throw new Error(`${card.name}: no puede cancelar otra orden mientras hay una elección pendiente`);
    }
    if (card.effect === 'cancel_french_entry_to_20') {
      if (side !== SIDE.SPANISH) {
        throw new Error(`${card.name}: solo España puede jugar esta carta`);
      }
      const area = target?.spanishArea;
      if (!Number.isInteger(area) || !AREA_IDS.includes(area) || st.board[area].spanish < 1) {
        throw new Error(`${card.name}: selecciona una zona con una unidad/agrupación española`);
      }
      if (!target || typeof target.orderId !== 'string') {
        throw new Error(`${card.name}: selecciona una orden mediante orderId (no un índice mutable)`);
      }
      const selected = this.state.orders.french
        .map((order, index) => ({ order, index, orderId: this.#movementOrderId(SIDE.FRENCH, index) }))
        .find(({ order, orderId }) => orderId === target.orderId && order.enter && order.to === 20);
      if (!selected) {
        throw new Error(`${card.name}: la orden elegida no es una entrada externa a la zona 20`);
      }
      return selected;
    }
    const targetSide = card.effect === 'cancel_french_movement_order' ? SIDE.FRENCH : SIDE.SPANISH;
    if (side !== (card.effect === 'cancel_own_movement_order' ? SIDE.SPANISH :
      card.effect === 'cancel_french_movement_order' ? SIDE.SPANISH : SIDE.FRENCH)) {
      throw new Error(`${card.name}: bando no autorizado para elegir esta orden`);
    }
    return this.#findTargetedMovementOrder(targetSide, target, card);
  }

  #validateRecruitmentTarget(card, target) {
    const st = this.state;
    if (card.effect === 'recruit_blue') {
      if (st.effects.tiestoPending?.selectedOrderId) {
        throw new Error(`${card.name}: no puede cambiar la agrupación elegida por Un tiesto`);
      }
      if (st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
        throw new Error(`${card.name}: debe anunciarse en Movimiento antes de ejecutar las órdenes`);
      }
      if (st.reserves.blue < 1) {
        throw new Error(`${card.name}: no queda reserva azul`);
      }
    } else if (st.reserves.red < 1) {
      throw new Error(`${card.name}: no quedan reservas rojas`);
    }
    const area = target?.area;
    if (!Number.isInteger(area) || !AREA_IDS.includes(area)) {
      throw new Error(`${card.name}: se necesita elegir una zona válida`);
    }
    if (card.id === 'velarde' && (![2, 3, 4].includes(area) || st.board[area].spanish < 1)) {
      throw new Error(`${card.name}: elige 2, 3 o 4 con al menos una unidad española`);
    }
  }

  #validatePresosTarget(target) {
    const st = this.state;
    if (st.phase !== PHASE.MOVEMENT || st.movementExecuted) {
      throw new Error('Presos de la Cárcel Real debe anunciarse en Movimiento antes de ejecutar las órdenes');
    }
    if (st.turn > 8) throw new Error('Presos de la Cárcel Real solo puede jugarse antes del turno 9');
    if (target.area !== 15 && target.area !== 16) {
      throw new Error('Presos de la Cárcel Real requiere elegir exactamente la zona 15 o 16');
    }
    const orders = st.orders.spanish;
    let orderIndex = target.order ?? target.orderIndex;
    if (orderIndex == null && target.groupArea != null) {
      const matches = orders
        .map((o, index) => ({ o, index }))
        .filter(({ o }) => !o.enter && o.from === target.groupArea && o.to === target.area);
      if (matches.length !== 1) {
        throw new Error('Presos de la Cárcel Real requiere una única orden española del grupo y destino elegidos');
      }
      orderIndex = matches[0].index;
    }
    if (typeof target.orderId === 'string') {
      const byId = orders.findIndex((order) => order.orderId === target.orderId);
      if (byId === -1) {
        throw new Error('Presos de la Cárcel Real requiere una orden española existente (orderId)');
      }
      if (orderIndex != null && orderIndex !== byId) {
        throw new Error('Presos de la Cárcel Real: orderId y order no identifican la misma orden');
      }
      orderIndex = byId;
    }
    if (!Number.isInteger(orderIndex) || !orders[orderIndex]) {
      throw new Error('Presos de la Cárcel Real requiere identificar una orden española existente (order o orderId)');
    }
    const selected = orders[orderIndex];
    if (selected.enter || selected.to !== target.area) {
      throw new Error('Presos de la Cárcel Real solo puede eximir una orden española que entre en la zona elegida');
    }
    // El tamaño se comprueba al ejecutar: una orden anterior puede haber
    // aportado cubos al origen (p. ej. 8→9 antes de 9→15). No se puede
    // convertir esto en una división implícita: la validación de órdenes
    // sigue exigiendo una sola orden por origen salvo La turba se dispersa.
    if (target.groupArea != null && target.groupArea !== selected.from) {
      throw new Error('Presos de la Cárcel Real: grupo y orden seleccionados no coinciden');
    }
    // La carta solo permite ejecutar una agrupación de hasta 2 efectivos.
    // Se valida ya al anunciar para no consumir una carta con un origen inválido;
    // la comprobación se repite al ejecutar porque otra orden puede haber
    // aportado efectivos al origen mientras tanto.
    const announcedMoving = selected.cubes ?? st.board[selected.from].spanish;
    if (!Number.isInteger(announcedMoving) || announcedMoving < 1 ||
        announcedMoving > st.board[selected.from].spanish || announcedMoving > 2) {
      throw new Error('Presos de la Cárcel Real: la agrupación seleccionada debe tener como máximo 2 efectivos');
    }
    // La carta queda anunciada, pero no activa todavía: solo la ejecución
    // atómica y exitosa de esta orden puede activar su exención/omisión.
    return {
      area: target.area,
      order: orderIndex,
      orderId: selected.orderId ?? this.#movementOrderId(SIDE.SPANISH, orderIndex),
      omitResolution: false,
      requestedOmitResolution: Boolean(target.omitResolution),
      executed: false,
    };
  }

  #cancelMovementOrder(side, orderId, cardName) {
    const st = this.state;
    this.#normalizeOrderIdentities();
    const orders = st.orders[side];
    const oldIndex = orders.findIndex((order) => order.orderId === orderId);
    if (oldIndex === -1) throw new Error(`${cardName}: la orden ya no existe`);
    const removed = orders[oldIndex];

    // Normaliza el formato antiguo antes del splice: una asignación sin
    // orderId identifica a la orden por su índice PREVIO. Capturamos esa
    // identidad ahora para que cancelar la primera no la reasigne a la segunda.
    const allocationsWithIdentity = st.allocations.map((allocation) => {
      if (side !== SIDE.FRENCH || allocation.orderId != null) return allocation;
      const previousOrder = orders[allocation.order];
      return previousOrder?.orderId
        ? { ...allocation, orderId: previousOrder.orderId }
        : allocation;
    });
    orders.splice(oldIndex, 1);

    // Las asignaciones se remapean por identidad estable, nunca por el índice
    // previo. La orden cancelada suelta sus cubos; las supervivientes conservan
    // cantidad y pasan a su nuevo índice.
    st.allocations = allocationsWithIdentity
      .filter((allocation) => allocation.orderId !== orderId &&
        !(side === SIDE.FRENCH && allocation.orderId == null && allocation.order === oldIndex))
      .map((allocation) => {
        if (side !== SIDE.FRENCH) return allocation;
        if (allocation.orderId == null) {
          return allocation.order > oldIndex ? { ...allocation, order: allocation.order - 1 } : allocation;
        }
        const newIndex = orders.findIndex((order) => order.orderId === allocation.orderId);
        return newIndex === -1 ? null : { ...allocation, order: newIndex };
      })
      .filter(Boolean);

    const tiesto = st.effects.tiestoPending;
    if (tiesto?.selectedOrderId === orderId || tiesto?.orderIds?.includes(orderId) ||
        (!tiesto?.selectedOrderId && tiesto?.eligibleOrderIds?.includes(orderId))) {
      st.effects.tiestoPending = null;
      this.#log('Un tiesto: se invalida la elección pendiente porque cambió la lista de órdenes.');
    }
    const cavalry = st.effects.caballeriaPending;
    if (cavalry) {
      if (cavalry.orderId === orderId) {
        st.effects.caballeriaPending = null;
        this.#log('Caballería: se invalida la selección porque se canceló su orden.');
      } else {
        cavalry.eligibleOrderIds = cavalry.eligibleOrderIds.filter((id) => id !== orderId);
      }
    }
    const presos = st.effects.presosSelection;
    if (presos?.orderId === orderId || (!presos?.orderId && presos?.order === oldIndex)) {
      st.effects.presosSelection = null;
      st.effects.presosActive = false;
    } else if (presos?.orderId) {
      const newPresosIndex = orders.findIndex((order) => order.orderId === presos.orderId);
      if (newPresosIndex !== -1) st.effects.presosSelection = { ...presos, order: newPresosIndex };
    }
    this.#log(`${cardName}: se cancela la orden ${orderId} (${describeOrder(removed)}).`);
    return removed;
  }

  #applyCardEffect(side, card, target) {
    const st = this.state;
    switch (card.effect) {
      case 'murat':
        st.effects.muratActive = true;
        this.#log(`${card.name}: Francia puede afectar hasta 5 agrupaciones este Movimiento.`);
        break;
      case 'double_movement':
        st.effects.caballeriaPending = {
          cardId: 'caballeria', actor: SIDE.FRENCH,
          orderId: target.orderId, eligibleOrderIds: target.eligibleOrderIds,
        };
        this.#log(`Caballería: se autoriza una sola orden C (${target.orderId}).`);
        break;
      case 'cancel_own_movement_order':
      case 'cancel_french_movement_order':
      case 'cancel_french_entry_to_20':
      case 'cancel_spanish_movement_order':
        this.#cancelMovementOrder(
          (card.effect === 'cancel_french_movement_order' || card.effect === 'cancel_french_entry_to_20')
            ? SIDE.FRENCH : SIDE.SPANISH,
          target.orderId,
          card.name,
        );
        break;
      case 'leave_french_unit_pending': {
        const eligibleGroups = this.#eligibleTiestoGroups();
        st.effects.tiestoPending = {
          cardId: card.id,
          actor: SIDE.FRENCH,
          eligibleOrderIds: eligibleGroups.flatMap(({ orderIds }) => orderIds),
          selectedOrderId: null,
          origin: null,
          orderIds: null,
        };
        this.#log(`${card.name}: queda pendiente la elección inequívoca de una agrupación francesa por Francia.`);
        break;
      }
      case 'cancel_spanish_movement_order_pending': {
        const eligibleOrderIds = this.#eligibleMovementOrders(SIDE.SPANISH).map(({ orderId }) => orderId);
        if (eligibleOrderIds.length === 0) {
          this.#log(`${card.name}: España no tiene órdenes de agrupación elegibles; no hay elección que resolver.`);
        } else {
          st.effects.cancellationPending = {
            cardId: card.id,
            actor: SIDE.SPANISH,
            eligibleOrderIds,
          };
          this.#log(`${card.name}: queda pendiente la elección de una orden española por España.`);
        }
        break;
      }
      case 'resolution_strength_bonus': {
        const bonusSide = card.id === 'daoiz' ? SIDE.SPANISH : SIDE.FRENCH;
        st.effects.resolutionBonuses[bonusSide] = { area: target.area, value: 1, cardId: card.id };
        this.#log(`${card.name}: +1 de fuerza para la agrupación ${bonusSide === SIDE.SPANISH ? 'española' : 'francesa'} del área ${target.area} en Resolución.`);
        break;
      }
      case 'repeat_resolution':
        st.effects.fuegoCerrado = { area: target.area };
        this.#log(`Fuego Cerrado: se repetirá Resolución en la zona ${target.area} si conserva contienda.`);
        break;
      case 'protect_group': {
        // José Blas Molina y Soriano [DERIVADO, ej. turnos 1-2]. Objetivo ya validado
        // en #validateCardTarget (área con grupo español de hasta 2 unidades).
        // Impreso: «elude la Fase de Resolución este turno». El ejemplo del
        // reglamento añade únicamente que en el Movimiento siguiente puede
        // abandonar por completo una zona contestada: no extiende la protección
        // a la Resolución del turno siguiente.
        const expiresAfterTurn = st.turn;
        const leaveUntilTurn = st.turn + 1;
        st.effects.joseBlas = { area: target.area, expiresAfterTurn, leaveUntilTurn };
        this.#log(
          st.phase === PHASE.RESOLUTION
            ? `${card.name}: el grupo español del área ${target.area} no sufre bajas durante esta Resolución.`
            : `${card.name}: el grupo español del área ${target.area} no sufre bajas y puede salir ` +
              `completo de zona contestada hasta la Movimiento del turno ${st.turn + 1}.`,
        );
        break;
      }
      case 'spanish_discard': {
        // Colaboración con los franceses [CONFIRMADO ej. turno 2]. Impreso: España
        // descarta una carta «al azar» usando exclusivamente el RNG de la
        // partida (determinista por semilla). Se ignora discardCardId legado.
        const hand = st.hands.spanish;
        if (hand.length === 0) {
          this.#log(`${card.name}: la mano española está vacía, sin efecto.`);
          break;
        }
        let discardId;
        discardId = hand[Math.floor(this.rng() * hand.length)];
        hand.splice(hand.indexOf(discardId), 1);
        st.discards.spanish.push(discardId);
        // No revelar la identidad privada de la carta descartada en la mesa.
        this.#log(`${card.name}: España descarta una carta al azar.`);
        break;
      }
      case 'spanish_split_once': {
        // La turba se dispersa [CONFIRMADO ej. turno 4]
        st.effects.turbaActive = true;
        st.effects.turbaSplitOrigin = null;
        this.#log(`${card.name}: España puede dividir una agrupación en dos grupos en el próximo Movimiento (indicando nº de cubos).`);
        break;
      }
      case 'unlock_artillery_areas': {
        const selection = this.#validatePresosTarget(target);
        st.effects.presosActive = false;
        st.effects.presosSelection = selection;
        this.#log(
          `Presos de la Cárcel Real: se anuncia la exención de la orden española ${selection.order} hacia ${selection.area}` +
          (selection.requestedOmitResolution ? ' (omisión de Resolución solicitada).' : '.'),
        );
        break;
      }
      case 'recruit_red': {
        // Capitán Pedro Velarde y Los soldados se escapan de los cuarteles consumen exactamente una reserva roja y colocan
        // exactamente una unidad en el destino elegido. La validación previa
        // impide consumir la carta o mutar el estado si falta algún requisito.
        const area = target.area;
        st.board[area].spanish += 1;
        st.reserves.red -= 1;
        this.#log(`${card.name}: entra 1 unidad española en el área ${area}; consume 1 reserva roja.`);
        break;
      }
      case 'recruit_blue': {
        // Órdenes de Napoleón se anuncia tras revelar las órdenes y antes de
        // ejecutarlas: no es una orden, no consume una puerta ni el cupo francés.
        const area = target.area;
        st.board[area].french += 1;
        st.reserves.blue -= 1;
        this.#log(`${card.name}: entra 1 unidad francesa en el área ${area}; consume 1 reserva azul.`);
        break;
      }
      case 'spanish_victory_combination':
        // Estas cartas solo se consumen mediante activateSpanishVictory(),
        // que valida la combinación completa antes de mutar la mano.
        throw new Error(`${card.name}: la combinación debe activarse con activateSpanishVictory([...])`);
      default: {
        this.#log(`⚠️ ${card.name}: efecto NO implementado todavía (FALTA el texto de la carta). Se descarta.`);
      }
    }
  }

  // ------------------------------------------------------------
  // Fase 2: Órdenes
  // ------------------------------------------------------------

  startOrders() {
    this.#requirePhase(PHASE.PREPARATION);
    const pendingImmediate = this.#pendingImmediateCards();
    if (pendingImmediate.length > 0) {
      throw new Error('Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de salir de Preparación');
    }
    this.state.movementExecuted = false;
    this.state.phase = PHASE.ORDERS;
    this.state.orders = { french: [], spanish: [] };
    this.#log(`--- Turno ${this.state.turn}: fase de Órdenes ---`);
  }

  /** Sustituye el paquete de órdenes de un bando. */
  writeOrders(side, orders, options = {}) {
    this.#requirePhase(PHASE.ORDERS);
    this.state.orders[side] = [];
    for (const o of orders) this.addOrder(side, o, options);
  }

  /** Añade una orden validándola estáticamente.
   * `conditionedOn: 'murat'` prepara una orden adicional sin revelar la carta;
   * solo puede afectar a Francia y se ignora atómicamente si Murat no se juega.
   */
  addOrder(side, o, options = {}) {
    this.#requirePhase(PHASE.ORDERS);
    const conditionedOn = options.conditionedOn ?? o.conditionedOn;
    const candidate = conditionedOn == null ? o : { ...o, conditionedOn };
    const errors = this.#validateOrderStatic(side, candidate);
    if (errors.length) {
      throw new Error(`Orden inválida (${describeOrder(o)}): ${errors.join('; ')}`);
    }
    // La sesión puede reabrir una revelación tras una corrección bilateral.
    // Conservamos la identidad de las órdenes no tocadas; las nuevas reciben
    // el siguiente identificador libre como antes.
    const usedOrderIds = new Set([...this.state.orders.french, ...this.state.orders.spanish]
      .map((existing) => existing.orderId).filter(Boolean));
    let orderId = candidate.orderId;
    if (orderId != null) {
      if (usedOrderIds.has(orderId)) throw new Error(`orderId duplicado '${orderId}'`);
    } else {
      do orderId = `${side}-${this.state.nextOrderId++}`;
      while (usedOrderIds.has(orderId));
    }
    this.state.orders[side].push({ ...candidate, orderId });
  }

  clearOrders(side) {
    this.#requirePhase(PHASE.ORDERS);
    this.state.orders[side] = [];
  }

  #validateOrderStatic(side, o) {
    const st = this.state;
    const errors = [];
    const mine = st.orders[side];
    const conditionedOn = o.conditionedOn;
    if (conditionedOn != null && (side !== SIDE.FRENCH || !['murat', 'caballeria'].includes(conditionedOn))) {
      errors.push('solo Francia puede condicionar una orden a Mariscal Murat o Caballería');
    }
    if (o.cavalry) {
      if (side !== SIDE.FRENCH || conditionedOn !== 'caballeria') {
        errors.push('una orden C solo puede ser francesa y estar condicionada a Caballería');
      }
      if (!AREA_IDS.includes(o.via) || o.via === o.from || o.via === o.to) {
        errors.push('la orden C debe indicar una zona intermedia distinta y válida');
      } else if (!FRENCH_FREE_ORIGIN_AREAS.includes(o.via)) {
        errors.push('la zona intermedia de Caballería debe ser 14, 15 o 16');
      } else if (!areAdjacent(o.from, o.via) || !areAdjacent(o.via, o.to)) {
        errors.push('la orden C necesita dos adyacencias explícitas (origen-intermedia y intermedia-destino)');
      }
    }

    if (!AREA_IDS.includes(o.to)) {
      errors.push(`área destino ${o.to} inexistente`);
      return errors;
    }

    if (o.enter) {
      if (side !== SIDE.FRENCH) errors.push('solo Francia tiene reservas fuera de Madrid');
      if (!isGate(o.to)) errors.push('solo se puede entrar por las áreas de acceso (1, 6, 16, 20)');
      if (st.turn < RESERVES_ENTER_TURN) {
        errors.push(`las reservas francesas solo pueden entrar desde el turno ${RESERVES_ENTER_TURN}`);
      }
      if (st.reserves.gates[o.to] <= 0) errors.push('no quedan reservas francesas en esa puerta');
      return errors;
    }

    if (!AREA_IDS.includes(o.from)) {
      errors.push(`área origen ${o.from} inexistente`);
      return errors;
    }
    // Una orden C se valida por sus dos tramos explícitos; no se exige una
    // arista directa origen→destino. Las órdenes ordinarias sí conservan la
    // validación de adyacencia directa.
    if (!o.cavalry && !areAdjacent(o.from, o.to)) errors.push(`${o.to} no es adyacente a ${o.from}`);
    if (o.cubes != null && (!Number.isInteger(o.cubes) || o.cubes < 1)) {
      errors.push('el nº de cubos debe ser un entero ≥ 1');
    }

    const myCubes = side === SIDE.SPANISH ? st.board[o.from].spanish : st.board[o.from].french;
    if (myCubes < 1) errors.push(`no hay grupo ${side === SIDE.SPANISH ? 'español' : 'francés'} en el área ${o.from}`);

    if (side === SIDE.SPANISH) {
      // Los grupos españoles NO se dividen (salvo La turba se dispersa) [CONFIRMADO]
      const fromSame = mine.filter((x) => !x.enter && x.from === o.from);
      if (fromSame.length > 0 && !st.effects.turbaActive) {
        errors.push(`los grupos españoles no pueden dividirse ni tener dos órdenes desde el mismo origen (salvo ${CARDS.turba.name})`);
      }
      if (o.cubes != null && !st.effects.turbaActive) {
        errors.push(`solo con ${CARDS.turba.name} se indica el nº de cubos por orden`);
      }
      if (st.effects.turbaActive) {
        const splitOrigins = new Set(mine.filter((x) => x.cubes != null).map((x) => x.from));
        if (o.cubes != null) splitOrigins.add(o.from);
        if (splitOrigins.size > 1) {
          errors.push(`${CARDS.turba.name} solo permite una división por turno`);
        }
        if (fromSame.length >= 2) {
          errors.push(`${CARDS.turba.name} solo permite separar una agrupación en dos grupos`);
        }
        const isSplit = fromSame.length > 0;
        if (isSplit && (fromSame[0].cubes == null || o.cubes == null)) {
          errors.push(`con ${CARDS.turba.name} cada orden de la división debe indicar sus cubos explícitamente`);
        }
        if (o.cubes != null) {
          const total = fromSame.reduce((s, x) => s + (x.cubes ?? 0), 0) + o.cubes;
          if (total > myCubes) errors.push(`la división superaría el grupo del área ${o.from} (${total} > ${myCubes})`);
        }
      }
      // El español SÍ puede salir de zona contestada dejando la mitad → no se rechaza en órdenes.
    }

    if (side === SIDE.FRENCH) {
      // Un grupo francés NUNCA sale de zona contestada [CONFIRMADO]
      if (st.board[o.from].spanish > 0) {
        errors.push(`el área ${o.from} está contestada: un grupo francés no puede salir de ella`);
      }
      // Límite de 2 órdenes, salvo las que originan en 14/15/16 [CONFIRMADO]
      const counts = (x) => (x.enter ? true : !FRENCH_FREE_ORIGIN_AREAS.includes(x.from));
      const isConditional = (x) => ['murat', 'caballeria'].includes(x.conditionedOn);
      const counted = mine.filter((x) => counts(x) && !isConditional(x)).length;
      if (!isConditional(o) && counts(o) && counted >= FRENCH_MAX_ORDERS) {
        errors.push(`Francia solo puede dar ${FRENCH_MAX_ORDERS} órdenes por turno (las que originan en 14/15/16 no cuentan)`);
      }
    }

    return errors;
  }

  // ------------------------------------------------------------
  // Fase 3: Movimiento
  // ------------------------------------------------------------

  startMovement() {
    this.#requirePhase(PHASE.ORDERS);
    if (this.state.effects.turbaActive) {
      const splitOrders = this.state.orders.spanish.filter((order) => order.cubes != null);
      if (splitOrders.length > 0) {
        const origins = new Set(splitOrders.map((order) => order.from));
        const origin = splitOrders[0].from;
        const sameOrigin = this.state.orders.spanish.filter((order) => order.from === origin);
        const groupSize = this.state.board[origin]?.spanish ?? 0;
        const total = splitOrders.reduce((sum, order) => sum + order.cubes, 0);
        const partialSingle = sameOrigin.length === 1 && splitOrders.length === 1 && total < groupSize;
        const completeDouble = sameOrigin.length === 2 && splitOrders.length === 2 && total === groupSize;
        if (origins.size !== 1 || (!partialSingle && !completeDouble) || total > groupSize) {
          throw new Error(`${CARDS.turba.name} solo permite una división de una agrupación en dos grupos; el remanente en origen cuenta como segundo grupo`);
        }
      }
    }
    this.state.movementExecuted = false;
    this.state.resolutionApplied = false;
    this.state.phase = PHASE.MOVEMENT;
    this.state.allocations = [];
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      this.state.orders[side].forEach((order, index) => this.#movementOrderId(side, index));
    }
    this.#log(`--- Turno ${this.state.turn}: fase de Movimiento (revelación simultánea) ---`);
  }

  /** Abre Resolución para poder jugar cartas con objetivo antes de resolver bajas. */
  startResolution() {
    this.#requirePhase(PHASE.MOVEMENT);
    if (!this.state.movementExecuted) {
      throw new Error('No se puede abrir Resolución antes de ejecutar Movimiento');
    }
    this.state.phase = PHASE.RESOLUTION;
    this.state.resolutionApplied = false;
    this.#log(`--- Turno ${this.state.turn}: fase de Resolución ---`);
  }

  /** Francia asigna cuántos cubos ejecuta cada orden.
   *  [CONFIRMADO] Cada orden debe ejecutarse con ≥1 cubo y todas deben cumplirse.
   *  Nota: en el juego físico Francia elige DESPUÉS de ver el movimiento español;
   *  aquí se hace antes de ejecutar, porque los compromisos españoles son
   *  deterministas (grupo completo, o nº explícito con La turba se dispersa) y los choques
   *  (swaps) se resuelven con esos compromisos. Ver DEVELOPMENT.md. */
  commitFrenchAllocations(allocations) {
    this.#requirePhase(PHASE.MOVEMENT);
    const nextAllocations = allocations.map((a) => {
      const order = this.state.orders.french[a.order];
      if (!order) throw new Error(`No existe la orden francesa ${a.order}`);
      return { order: a.order, orderId: order.orderId, cubes: a.cubes };
    });
    this.#validateTiestoAllocation(nextAllocations);
    this.state.allocations = nextAllocations;
  }

  /** Francia resuelve la elección obligatoria creada por Un tiesto. */
  chooseTiestoLegrandGroup(side, { orderId } = {}) {
    this.#requirePhase(PHASE.MOVEMENT);
    const pending = this.state.effects.tiestoPending;
    if (!pending || pending.cardId !== 'tiesto_legrand') {
      throw new Error('No hay una elección de Un tiesto pendiente');
    }
    if (side !== pending.actor) throw new Error('Un tiesto: la elección corresponde a Francia');
    if (typeof orderId !== 'string' || !pending.eligibleOrderIds.includes(orderId)) {
      throw new Error('Un tiesto: elige una agrupación francesa mediante orderId');
    }
    const group = this.#tiestoGroupForOrder(orderId);
    if (!group) throw new Error('Un tiesto: la agrupación ya no puede dejar 1 unidad en el origen');
    const previousSelection = {
      selectedOrderId: pending.selectedOrderId,
      origin: pending.origin,
      orderIds: pending.orderIds,
    };
    pending.selectedOrderId = orderId;
    pending.origin = group.origin;
    pending.orderIds = group.orderIds;
    try {
      this.#validateTiestoAllocation(this.state.allocations);
    } catch (error) {
      Object.assign(pending, previousSelection);
      throw error;
    }
    this.#log(`Un tiesto: Francia elige la agrupación del área ${group.origin}; debe quedar 1 unidad en el origen.`);
  }

  /** España resuelve la elección obligatoria creada por Desorden. */
  chooseDisorderOrder(side, { orderId } = {}) {
    this.#requirePhase(PHASE.MOVEMENT);
    const pending = this.state.effects.cancellationPending;
    if (!pending || pending.cardId !== 'desorden') {
      throw new Error('No hay una elección de Desorden pendiente');
    }
    if (side !== pending.actor) throw new Error('Desorden: la elección corresponde a España');
    const stillEligible = this.#eligibleMovementOrders(SIDE.SPANISH)
      .some(({ orderId: currentId }) => currentId === orderId);
    if (typeof orderId !== 'string' || !pending.eligibleOrderIds.includes(orderId) || !stillEligible) {
      throw new Error('Desorden: elige una orden española elegible mediante orderId');
    }
    this.#cancelMovementOrder(SIDE.SPANISH, orderId, CARDS.desorden.name);
    this.state.effects.cancellationPending = null;
    this.#log('Desorden: España resolvió la elección; no se cancela ninguna otra orden.');
  }

  #cloneBoard() {
    return Object.fromEntries(AREA_IDS.map((a) => [a, { ...this.state.board[a] }]));
  }

  /** La zona intermedia de Caballería debe estar libre en la proyección
   * española usada para adjudicar el Movimiento. Las órdenes ordinarias no
   * tienen esta restricción. */
  #cavalryRouteIsEligible(order, board) {
    return !order.cavalry || board[order.via].spanish <= 0;
  }

  /** Ejecuta la fase de movimiento completa de forma transaccional.
   *
   * La ejecución interna puede podar órdenes antes de encontrar una
   * asignación inválida. Se trabaja sobre un estado aislado y solo se publica
   * si todo termina bien: en caso de rechazo no se sustituye `this.state`, ni
   * se mutan referencias que el llamador pueda conservar.
   */
  executeMovement() {
    const originalState = this.state;
    const originalRngState = this.rng.getState?.();
    const workingState = structuredClone(originalState);
    this.state = workingState;

    try {
      const result = this.#executeMovement();
      this.state = originalState;
      if (!result) {
        if (originalRngState != null) this.rng.setState(originalRngState);
        return result;
      }

      // Conserva las referencias públicas principales por compatibilidad,
      // aunque el plan se haya calculado sobre el clon aislado. `reserves` y
      // `effects` también son API observable: sus contenedores no se
      // sustituyen, y los efectos activos que la semántica no reemplaza se
      // reconcilian en sitio. Los efectos que sí se asignan explícitamente
      // durante la resolución (p.ej. resolutionBonuses/presosSelection)
      // conservan esa semántica de reemplazo.
      const board = originalState.board;
      const orders = originalState.orders;
      const log = originalState.log;
      const reserves = originalState.reserves;
      const gates = reserves.gates;
      const effects = originalState.effects;
      const replacedEffectKeys = new Set([
        'resolutionBonuses', 'presosSelection', 'cancellationPending', 'tiestoPending',
      ]);
      const stableEffectRefs = new Map(Object.entries(effects)
        .filter(([key, value]) => value && typeof value === 'object' && !replacedEffectKeys.has(key)));

      const reconcile = (target, source) => {
        if (Array.isArray(target) && Array.isArray(source)) {
          target.splice(0, target.length, ...source);
          return target;
        }
        for (const key of Object.keys(target)) {
          if (!(key in source)) delete target[key];
        }
        for (const [key, value] of Object.entries(source)) {
          if (value && typeof value === 'object' && target[key] &&
              typeof target[key] === 'object' &&
              Array.isArray(value) === Array.isArray(target[key])) {
            reconcile(target[key], value);
          } else {
            target[key] = value;
          }
        }
        return target;
      };

      Object.assign(originalState, workingState);

      originalState.board = board;
      for (const area of AREA_IDS) Object.assign(board[area], workingState.board[area]);

      originalState.orders = orders;
      for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
        orders[side].splice(0, orders[side].length, ...workingState.orders[side]);
      }

      originalState.log = log;
      log.splice(0, log.length, ...workingState.log);

      originalState.reserves = reserves;
      Object.assign(reserves, workingState.reserves);
      reserves.gates = gates;
      Object.assign(gates, workingState.reserves.gates);

      originalState.effects = effects;
      Object.assign(effects, workingState.effects);
      for (const [key, reference] of stableEffectRefs) {
        const value = workingState.effects[key];
        if (value && typeof value === 'object') {
          effects[key] = reference;
          reconcile(reference, value);
        }
      }

      this.state = originalState;
      return result;
    } catch (error) {
      this.state = originalState;
      if (originalRngState != null) this.rng.setState(originalRngState);
      throw error;
    }
  }

  /** Implementación interna de la ejecución transaccional. */
  #executeMovement() {
    this.#requirePhase(PHASE.MOVEMENT);
    // La ejecución es idempotente por turno: una segunda llamada no debe
    // volver a consumir reservas ni aplicar las mismas órdenes al tablero.
    if (this.state.movementExecuted) return false;

    const st = this.state;
    // Estas elecciones son barreras transaccionales: no se poda ni se
    // normaliza nada antes de rechazarlas. Así una llamada bloqueada conserva
    // órdenes, asignaciones y la elección pendiente byte por byte.
    if (st.effects.cancellationPending) {
      throw new Error('No se puede ejecutar Movimiento mientras Desorden espera la elección de España');
    }
    if (st.effects.tiestoPending && !st.effects.tiestoPending.selectedOrderId) {
      throw new Error('No se puede ejecutar Movimiento mientras Un tiesto espera la elección de Francia');
    }

    const frenchOriginsBeforePrune = new Set(st.orders.french.filter((o) => !o.enter).map((o) => o.from));
    if (st.effects.muratActive && frenchOriginsBeforePrune.size > 5) {
      throw new Error('Mariscal Murat: afecta como máximo a 5 agrupaciones francesas (orígenes distintos)');
    }
    if (!st.effects.muratActive) {
      const conditional = st.orders.french.filter((o) => o.conditionedOn === 'murat');
      if (conditional.length > 0) {
        // Primero comprobamos la única validación posterior que puede lanzar
        // durante la poda, sin tocar el estado. Así una elección Tiesto ya
        // resuelta pero mal asignada tampoco deja una poda a medias.
        const tiesto = st.effects.tiestoPending;
        if (tiesto?.selectedOrderId) {
          const allocationsWithIdentity = st.allocations.map((allocation) => {
            if (allocation.orderId != null) return allocation;
            const previousOrder = st.orders.french[allocation.order];
            return previousOrder ? { ...allocation, orderId: previousOrder.orderId } : allocation;
          });
          this.#validateTiestoAllocation(allocationsWithIdentity);
        }
        // Primero damos identidad estable a las asignaciones antiguas. La
        // poda se hace después por orderId y se reconstruye el índice público,
        // de modo que una orden ordinaria posterior no herede la asignación
        // de la orden condicionada eliminada.
        this.#normalizeOrderIdentities();
        const ids = new Set(conditional.map((o) => o.orderId));
        const survivingOrders = st.orders.french.filter((o) => !ids.has(o.orderId));
        const survivingAllocations = st.allocations
          .map((allocation) => {
            if (allocation.orderId != null) return allocation;
            const previousOrder = st.orders.french[allocation.order];
            return previousOrder ? { ...allocation, orderId: previousOrder.orderId } : allocation;
          })
          .filter((allocation) => !ids.has(allocation.orderId))
          .map((allocation) => {
            const order = survivingOrders.findIndex((candidate) => candidate.orderId === allocation.orderId);
            return order === -1 ? null : { ...allocation, order };
          })
          .filter(Boolean);
        st.orders.french = survivingOrders;
        st.allocations = survivingAllocations;

        // Una selección Tiesto ya resuelta por una orden ordinaria sigue
        // siendo válida; solo se depuran referencias a la orden podada.
        const tiestoAfterPrune = st.effects.tiestoPending;
        if (tiestoAfterPrune) {
          tiestoAfterPrune.eligibleOrderIds = tiestoAfterPrune.eligibleOrderIds.filter((id) => !ids.has(id));
          tiestoAfterPrune.orderIds = tiestoAfterPrune.orderIds?.filter((id) => !ids.has(id)) ?? tiestoAfterPrune.orderIds;
          if (tiestoAfterPrune.selectedOrderId && ids.has(tiestoAfterPrune.selectedOrderId)) st.effects.tiestoPending = null;
        }
        this.#log('Mariscal Murat no se juega: las órdenes preparadas bajo esa condición se anulan sin efecto ni consumo adicional.');
      }
    }

    // Caballería también se prepara de forma condicionada. Sin carta, las C
    // desaparecen; con carta, solo queda la única orden/grupo seleccionado.
    const cavalryOrders = st.orders.french.filter((o) => o.conditionedOn === 'caballeria');
    if (cavalryOrders.length > 0) {
      const selectedId = st.effects.caballeriaPending?.orderId;
      this.#normalizeOrderIdentities();
      const removeIds = new Set(cavalryOrders
        .filter((o) => o.orderId !== selectedId)
        .map((o) => o.orderId));
      const survivingOrders = st.orders.french.filter((o) => !removeIds.has(o.orderId));
      const survivingAllocations = st.allocations
        .map((allocation) => {
          if (allocation.orderId != null) return allocation;
          const previousOrder = st.orders.french[allocation.order];
          return previousOrder ? { ...allocation, orderId: previousOrder.orderId } : allocation;
        })
        .filter((allocation) => !removeIds.has(allocation.orderId))
        .map((allocation) => {
          const order = survivingOrders.findIndex((candidate) => candidate.orderId === allocation.orderId);
          return order === -1 ? null : { ...allocation, order };
        })
        .filter(Boolean);
      st.orders.french = survivingOrders;
      st.allocations = survivingAllocations;
      if (st.effects.caballeriaPending) {
        st.effects.caballeriaPending.eligibleOrderIds =
          st.effects.caballeriaPending.eligibleOrderIds.filter((id) => !removeIds.has(id));
      }
      if (removeIds.size > 0) {
        this.#log(st.effects.caballeriaPending
          ? 'Caballería: se descartan las órdenes C no seleccionadas.'
          : 'Caballería no se juega: las órdenes C se anulan sin efecto ni consumo adicional.');
      }
    }
    const snap = this.#cloneBoard();

    const spanish = st.orders.spanish.map((o, index) => ({ ...o, index }));
    const french = st.orders.french.map((o, index) => ({ ...o, index }));

    const presosAllows = (orderId, orderIndex, from, to, size) => {
      const selection = st.effects.presosSelection;
      return (selection?.orderId === orderId || (!selection?.orderId && selection?.order === orderIndex)) &&
        selection.area === to && from !== to && to !== 9 && to !== 17 && size >= 1 && size <= 2;
    };
    const routeBlocked = (orderId, orderIndex, from, to, size) =>
      artilleryBlocksSpanishRoute(st, from, to) && !presosAllows(orderId, orderIndex, from, to, size);

    const allocationFor = (fo) => st.allocations.find((a) => a.orderId === fo.orderId) ??
      st.allocations.find((a) => a.order === fo.index);

    // --- 1) Validar asignaciones francesas (estructura) ---
    const allocErrors = [];
    if (french.length > 0) {
      const byIndex = new Map();
      for (const allocation of st.allocations) {
        if (byIndex.has(allocation.order)) {
          allocErrors.push(`asignación duplicada para la orden francesa ${allocation.order}`);
        } else {
          byIndex.set(allocation.order, allocation.cubes);
        }
      }
      for (const fo of french) {
        const cubes = byIndex.get(fo.index);
        if (cubes == null) allocErrors.push(`la orden ${fo.index} (${describeOrder(fo)}) no tiene asignación de cubos`);
        else if (!Number.isInteger(cubes) || cubes < 1) allocErrors.push(`asignación inválida (debe ser entero ≥1) en la orden ${fo.index}`);
      }
      for (const extra of byIndex.keys()) {
        if (!french.some((fo) => fo.index === extra)) allocErrors.push(`asignación para una orden inexistente: ${extra}`);
      }
      const perOrigin = new Map();
      for (const fo of french) {
        const cubes = byIndex.get(fo.index);
        if (cubes == null) continue;
        const key = fo.enter ? `gate:${fo.to}` : `area:${fo.from}`;
        perOrigin.set(key, (perOrigin.get(key) ?? 0) + cubes);
      }
      for (const [key, total] of perOrigin) {
        if (key.startsWith('gate:')) {
          const gate = Number(key.slice(5));
          if (total > st.reserves.gates[gate]) {
            allocErrors.push(`entrada por la puerta ${gate}: se asignan ${total} cubos pero solo quedan ${st.reserves.gates[gate]} reservas`);
          }
        } else {
          const area = Number(key.slice(5));
          if (total > snap[area].french) {
            allocErrors.push(`origen ${area}: se asignan ${total} cubos pero el grupo tiene ${snap[area].french}`);
          }
        }
      }
      // Caballería mueve la agrupación completa incluso cuando la orden acaba
      // en un swap. Validarlo aquí (antes de simular España) evita que un
      // compromiso parcial gane o pierda un choque y mueva solo parte del grupo.
      for (const fo of french) {
        if (!fo.cavalry) continue;
        const cubes = byIndex.get(fo.index);
        const sourceOrders = french.filter((candidate) => !candidate.enter && candidate.from === fo.from);
        if (sourceOrders.length !== 1 || snap[fo.from].french < 1 || snap[fo.from].french > 3) {
          allocErrors.push(`${describeOrder(fo)}: la agrupación efectiva debe ser única y tener entre 1 y 3 unidades`);
        } else if (cubes !== snap[fo.from].french) {
          allocErrors.push(`${describeOrder(fo)}: Caballería mueve la agrupación completa, sin dividirla`);
        }
      }
    }
    if (allocErrors.length) {
      throw new Error(`Asignaciones francesas inválidas: ${allocErrors.join('; ')}`);
    }
    // Debe rechazarse antes de simular/aplicar el paquete español: una
    // asignación insuficiente de la agrupación elegida por Tiesto no puede
    // convertirse silenciosamente en una cancelación francesa ni avanzar la
    // fase. La misma comprobación se hace al elegir y al comprometer.
    this.#validateTiestoAllocation(st.allocations);

    // --- 2) Simular secuencialmente España y resolver sus swaps ---
    // El compromiso se calcula sobre el grupo que existe en ese momento. Así,
    // una cadena 5→8→9→15 mueve 3, no tres aportes independientes de 1.
    // Los movimientos bloqueados, omitidos por perder un swap o inválidos no
    // alteran la proyección de las órdenes posteriores.
    const sim = this.#cloneBoard();
    const spanishErrors = [];
    const selectedPresos = st.effects.presosSelection;
    let selectedPresosExecuted = false;
    const swapResults = [];
    const swapResultBySpanish = new Map();
    const swapByFrench = new Map();
    const usedFrenchSwaps = new Set();

    // La elegibilidad de una C se decide contra el resultado EFECTIVO del
    // movimiento español. Una orden española que pierde su swap no despeja la
    // intermedia: proyectarla como movimiento ordinario haría que una C
    // posterior pareciese elegible. Primero resolvemos la proyección con la C
    // supuesta elegible y, ya con los swaps perdidos reteniendo sus grupos,
    // re-evaluamos la C. La misma decisión se usa abajo al simular España.
    const projectSpanish = (cavalryEligible) => {
      const projection = this.#cloneBoard();
      const usedFrench = new Set();
      for (const o of spanish) {
        const group = projection[o.from].spanish;
        const moving = o.cubes ?? group;
        const selected = selectedPresos?.orderId === o.orderId ||
          (!selectedPresos?.orderId && selectedPresos?.order === o.index);
        const routeIsBlocked = routeBlocked(o.orderId, o.index, o.from, o.to, moving);
        if (!Number.isInteger(moving) || moving < 1 || moving > group || routeIsBlocked) continue;
        if (selected && moving > 2) continue;
        const canLeaveWithMolina = st.effects.joseBlas?.area === o.from &&
          st.turn <= (st.effects.joseBlas.leaveUntilTurn ?? st.effects.joseBlas.expiresAfterTurn);
        if (projection[o.from].french > 0 && !canLeaveWithMolina && moving > Math.floor(group / 2)) continue;

        const fo = !o.enter && !routeIsBlocked
          ? french.find((candidate) => !candidate.enter &&
              !usedFrench.has(candidate.index) &&
              o.from === candidate.to && o.to === candidate.from)
          : null;
        if (fo) {
          usedFrench.add(fo.index);
          if (fo.cavalry && !cavalryEligible) {
            // Una C inhabilitada no convierte ni cancela la contraorden
            // española: esta orden sigue siendo un movimiento ordinario.
          } else {
            const fC = allocationFor(fo).cubes;
            const winner = moving > fC ? SIDE.SPANISH : moving < fC ? SIDE.FRENCH : st.initiative;
            // La misma salvaguarda que en la simulación efectiva: si el
            // español que pierde sale de la intermedia, no se adjudica C.
            if (!(fo.cavalry && winner === SIDE.FRENCH && o.from === fo.via) &&
                winner !== SIDE.SPANISH) continue;
          }
        }
        projection[o.from].spanish -= moving;
        projection[o.to].spanish += moving;
      }
      return projection;
    };

    const cavalry = french.find((fo) => fo.cavalry);
    let spanishProjection = projectSpanish(true);
    if (cavalry) {
      const cavalryEligible = this.#cavalryRouteIsEligible(cavalry, spanishProjection);
      spanishProjection = projectSpanish(cavalryEligible);
    }

    for (const o of spanish) {
      const group = sim[o.from].spanish;
      const moving = o.cubes ?? group;
      const selected = selectedPresos?.orderId === o.orderId ||
        (!selectedPresos?.orderId && selectedPresos?.order === o.index);
      const routeIsBlocked = routeBlocked(o.orderId, o.index, o.from, o.to, moving);
      let fo = !o.enter && !routeIsBlocked
        ? french.find((candidate) => !candidate.enter &&
            !usedFrenchSwaps.has(candidate.index) &&
            o.from === candidate.to && o.to === candidate.from &&
            this.#cavalryRouteIsEligible(candidate, spanishProjection))
        : null;
      let swap = null;
      if (fo) {
        const fC = allocationFor(fo).cubes;
        const winner = moving > fC ? SIDE.SPANISH : moving < fC ? SIDE.FRENCH : st.initiative;
        // Si C ganaría, el español que permanece en la intermedia bloquea el
        // segundo tramo. No se puede adjudicar primero el swap y comprobar la
        // ruta después: eso dejaría atravesar una zona ocupada.
        if (fo.cavalry && winner === SIDE.FRENCH && o.from === fo.via) {
          fo = null;
        } else {
          swap = { so: o, fo, sC: moving, fC, winner };
        }
        if (fo) {
          swapResults.push(swap);
          swapResultBySpanish.set(o.index, swap);
          swapByFrench.set(fo.index, swap);
          usedFrenchSwaps.add(fo.index);
        }
      }

      // Se valida antes de omitir un swap perdido: el tamaño real de la orden
      // sigue siendo relevante para Presos de la Cárcel Real y para la atomicidad del paquete.
      if (selected && (!Number.isInteger(moving) || moving < 1 || moving > 2)) {
        spanishErrors.push(`${describeOrder(o)}: Presos de la Cárcel Real solo permite ejecutar hasta 2 efectivos`);
        continue;
      }
      if (!Number.isInteger(moving) || moving < 1 || moving > group) {
        spanishErrors.push(`${describeOrder(o)}: el grupo del área ${o.from} no tiene tantos cubos`);
        continue;
      }
      const canLeaveWithMolina = st.effects.joseBlas?.area === o.from &&
        st.turn <= (st.effects.joseBlas.leaveUntilTurn ?? st.effects.joseBlas.expiresAfterTurn);
      if (sim[o.from].french > 0 && !canLeaveWithMolina && moving > Math.floor(group / 2)) {
        spanishErrors.push(
          `${describeOrder(o)}: sale de zona contestada ${o.from} sin dejar la mitad ` +
          `(deben quedarse ≥ ${Math.ceil(group / 2)} de ${group})`,
        );
        continue;
      }
      if (routeIsBlocked) {
        spanishErrors.push(`${describeOrder(o)}: Artillería bloquea esa ruta`);
        continue;
      }
      if (swap && swap.winner !== SIDE.SPANISH) continue;
      sim[o.from].spanish -= moving;
      sim[o.to].spanish += moving;
      if (selected) selectedPresosExecuted = true;
    }

    // Si el paquete español se cancela, ninguna C puede conservar un swap
    // calculado contra la proyección de un movimiento que nunca se aplicó.
    // Al quitarlo, la C vuelve al paquete francés normal y se valida contra el
    // tablero español efectivo (el original, porque España fue cancelada).
    if (spanishErrors.length > 0) {
      for (let i = swapResults.length - 1; i >= 0; i--) {
        const swap = swapResults[i];
        if (!swap.fo.cavalry) continue;
        swapResultBySpanish.delete(swap.so.index);
        swapByFrench.delete(swap.fo.index);
        swapResults.splice(i, 1);
      }
    }

    // Tiesto depende también del resultado de los swaps. Validarlo aquí, antes
    // de copiar `sim` al tablero o escribir el log, evita dejar un movimiento
    // español parcialmente aplicado si la agrupación francesa pierde el choque
    // y ya no puede cumplir grupo−1.
    const tiesto = st.effects.tiestoPending;
    if (tiesto?.selectedOrderId && tiesto.origin != null) {
      const movedFromTiestoOrigin = french
        .filter((fo) => !fo.enter && fo.from === tiesto.origin)
        .reduce((sum, fo) => {
          const swap = swapByFrench.get(fo.index);
          return sum + (swap?.winner === SIDE.FRENCH ? swap.fC :
            (!swap ? allocationFor(fo).cubes : 0));
        }, 0);
      if (movedFromTiestoOrigin !== snap[tiesto.origin].french - 1) {
        throw new Error(
          'Asignaciones francesas inválidas: Un tiesto: la agrupación del área ' +
          `${tiesto.origin} no puede dejar exactamente 1 unidad en el origen`,
        );
      }
    }

    // El log también forma parte de la transacción: no se escribe el choque
    // hasta que Tiesto y el resto de validaciones previas hayan pasado.
    for (const { so, fo, sC, fC, winner } of swapResults) {
      this.#log(
        `Choque ${describeOrder(so)} vs ${describeOrder(fo)}: España compromete ${sC}, ` +
        `Francia ${fC} → gana ${sideName(winner)}; el grupo perdedor permanece en su área.`,
      );
    }

    // --- 3) Aplicar el resultado español (validar TODAS las órdenes antes de ejecutar) ---
    if (spanishErrors.length > 0) {
      // La atomicidad del paquete impide activar Presos si cualquier orden falla.
      if (selectedPresos) st.effects.presosSelection = { ...selectedPresos, executed: false, omitResolution: false };
      st.effects.presosActive = false;
      this.#log(`⚠️ España no puede cumplir todas sus órdenes (${spanishErrors.join('; ')}) → se CANCELA el paquete español.`);
    } else {
      for (const a of AREA_IDS) st.board[a] = { ...sim[a] };
      if (selectedPresos && selectedPresosExecuted) {
        st.effects.presosActive = true;
        st.effects.presosSelection = { ...selectedPresos, executed: true, omitResolution: selectedPresos.requestedOmitResolution };
      }
      for (const o of spanish) {
        const swap = swapResultBySpanish.get(o.index);
        if (!swap || swap.winner === SIDE.SPANISH) this.#log(`España ejecuta ${describeOrder(o)}.`);
      }
    }

    // --- 5) Paquete francés: validar contra el tablero ACTUAL y ejecutar ---
    const frenchErrors = [];
    const frenchNonSwap = french.filter((o) => !swapByFrench.has(o.index));
    const frenchSim = this.#cloneBoard(); // empieza igual que st.board (post-español)
    const reservedUsed = { ...st.reserves.gates };

    for (const fo of frenchNonSwap) {
      const cubes = allocationFor(fo).cubes;
      if (fo.enter) {
        if (cubes > reservedUsed[fo.to]) {
          frenchErrors.push(`entrada ${describeOrder(fo)}: sin reservas suficientes`);
          continue;
        }
        reservedUsed[fo.to] -= cubes;
        frenchSim[fo.to].french += cubes;
        continue;
      }
      // Origen: debe existir grupo y NO estar contestada en este momento
      // (el español ya se movió: un grupo francés NUNCA sale de zona contestada)
      if (frenchSim[fo.from].french < 1) {
        frenchErrors.push(`${describeOrder(fo)}: no hay grupo francés en ${fo.from}`);
        continue;
      }
      if (st.board[fo.from].spanish > 0 || (fo.from !== fo.to && frenchSim[fo.from].spanish > 0)) {
        frenchErrors.push(`${describeOrder(fo)}: el área ${fo.from} quedó contestada tras el movimiento español`);
        continue;
      }
      if (fo.cavalry) {
        const sourceOrders = french.filter((candidate) => !candidate.enter && candidate.from === fo.from);
        if (st.effects.caballeriaPending?.orderId !== fo.orderId) {
          frenchErrors.push(`${describeOrder(fo)}: la orden C no fue seleccionada por Caballería`);
          continue;
        }
        if (sourceOrders.length !== 1 || snap[fo.from].french < 1 || snap[fo.from].french > 3) {
          frenchErrors.push(`${describeOrder(fo)}: la agrupación efectiva debe ser única y tener entre 1 y 3 unidades`);
          continue;
        }
        if (cubes !== snap[fo.from].french) {
          frenchErrors.push(`${describeOrder(fo)}: Caballería mueve la agrupación completa, sin dividirla`);
          continue;
        }
        if (!this.#cavalryRouteIsEligible(fo, frenchSim)) {
          frenchErrors.push(`${describeOrder(fo)}: la zona intermedia ${fo.via} tiene enemigos`);
          continue;
        }
      }
    }
    // Tamaño de grupo por origen (órdenes no-entry) contra el snapshot
    const perOriginFrench = new Map();
    for (const fo of frenchNonSwap) {
      if (fo.enter) continue;
      const cubes = allocationFor(fo).cubes;
      perOriginFrench.set(fo.from, (perOriginFrench.get(fo.from) ?? 0) + cubes);
    }
    for (const [area, total] of perOriginFrench) {
      if (total > snap[area].french) {
        frenchErrors.push(`origen ${area}: se asignan ${total} cubos pero el grupo tiene ${snap[area].french}`);
      }
    }

    if (tiesto?.selectedOrderId && tiesto.origin != null) {
      const movedFromTiestoOrigin = french
        .filter((fo) => !fo.enter && fo.from === tiesto.origin)
        .reduce((sum, fo) => {
          const swap = swapByFrench.get(fo.index);
          return sum + (swap?.winner === SIDE.FRENCH ? swap.fC :
            (!swap ? allocationFor(fo).cubes : 0));
        }, 0);
      if (movedFromTiestoOrigin !== snap[tiesto.origin].french - 1) {
        frenchErrors.push(`Un tiesto: la agrupación del área ${tiesto.origin} no puede dejar exactamente 1 unidad en el origen`);
      }
    }

    if (frenchErrors.length > 0) {
      if (tiesto?.selectedOrderId && frenchErrors.some((error) => error.startsWith('Un tiesto:'))) {
        throw new Error(`Asignaciones francesas inválidas: ${frenchErrors.join('; ')}`);
      }
      this.#log(`⚠️ Francia no puede cumplir todas sus órdenes (${frenchErrors.join('; ')}) → se CANCELA el paquete francés.`);
    } else {
      // Ejecutar ganadores franceses de swaps
      for (const r of swapResults) {
        if (r.winner === SIDE.FRENCH) {
          st.board[r.fo.from].french -= r.fC;
          st.board[r.fo.to].french += r.fC;
          this.#log(`Francia ejecuta ${describeOrder(r.fo)} con ${r.fC} cubos.`);
        }
      }
      // Ejecutar órdenes normales
      for (const fo of frenchNonSwap) {
        const cubes = allocationFor(fo).cubes;
        if (fo.enter) {
          st.reserves.gates[fo.to] -= cubes;
          st.board[fo.to].french += cubes;
          this.#log(`Francia ejecuta entrada ${describeOrder(fo)} con ${cubes} cubos.`);
        } else {
          st.board[fo.from].french -= cubes;
          st.board[fo.to].french += cubes;
          this.#log(`Francia ejecuta ${describeOrder(fo)} con ${cubes} cubos.`);
        }
      }
    }

    // Las órdenes españolas se proyectan secuencialmente; por eso una misma
    // agrupación puede recorrer una cadena de órdenes en este turno.

    // Los efectos por turno (Turba/Presos) expiran al pasar a Resolución.
    // (Se limpian en resolve().)
    st.movementExecuted = true;
    return true;
  }

  // ------------------------------------------------------------
  // Fase 4: Resolución
  // ------------------------------------------------------------

  /** Resuelve una zona una vez. Los efectos de Resolución activos se consultan
   * en cada pasada, pero las cartas solo se consumen al anunciarlas. */
  #resolveArea(areaId) {
    const st = this.state;
    const cell = st.board[areaId];
    if (st.effects.presosSelection?.omitResolution && st.effects.presosSelection.area === areaId) {
      this.#log(`Resolución área ${areaId}: omitida por Presos de la Cárcel Real.`);
      return;
    }
    if (cell.french <= 0 || cell.spanish <= 0) return;

    const sBonus = strengthBonusFor(SIDE.SPANISH, areaId, st.inPlay.spanish) +
      (st.effects.resolutionBonuses.spanish?.area === areaId ? st.effects.resolutionBonuses.spanish.value : 0);
    const fBonus = strengthBonusFor(SIDE.FRENCH, areaId, st.inPlay.french) +
      (st.effects.resolutionBonuses.french?.area === areaId ? st.effects.resolutionBonuses.french.value : 0);
    const sStr = cell.spanish + sBonus;
    const fStr = cell.french + fBonus;
    this.#log(`Resolución área ${areaId}: España ${cell.spanish}+${sBonus}=${sStr} vs Francia ${cell.french}+${fBonus}=${fStr}`);

    if (sStr === fStr) {
      this.#log('  Fuerzas iguales: sin bajas.');
      return;
    }
    const spanishWeaker = sStr < fStr;
    const weakerCubes = spanishWeaker ? cell.spanish : cell.french;
    const strongerStr = spanishWeaker ? fStr : sStr;
    const weakerStr = spanishWeaker ? sStr : fStr;
    let removed = Math.min(Math.floor(strongerStr / weakerStr), weakerCubes);

    if (!spanishWeaker && areaId === 10 && st.inPlay.french.includes('artilleria')) {
      this.#log('  Artillería protege los cubos franceses del área 10: sin bajas.');
      removed = 0;
    }
    if (spanishWeaker && st.effects.joseBlas?.area === areaId &&
        st.turn <= (st.effects.joseBlas.expiresAfterTurn ?? st.turn)) {
      this.#log(`  José Blas Molina y Soriano protege al grupo español del área ${areaId}: sin bajas.`);
      removed = 0;
    }

    if (removed > 0) {
      if (spanishWeaker) {
        cell.spanish -= removed;
        st.eliminated.spanish += removed;
        st.eliminatedBy.french += removed;
      } else {
        cell.french -= removed;
        st.eliminated.french += removed;
        st.eliminatedBy.spanish += removed;
      }
      this.#log(`  → se elimina ${removed} cubo(s) ${spanishWeaker ? 'español' : 'francés'}.`);
      this.#checkSpanishVictory();
    }
  }

  /** Resuelve las bajas en zonas contestadas y advancea el turno (o acaba la partida).
   * Mantiene compatibilidad: desde Movimiento abre Resolución automáticamente. */
  resolve({ deferAdvance = false } = {}) {
    if (this.state.phase === PHASE.MOVEMENT) {
      // Compatibilidad con la API anterior: resolve() sigue siendo un atajo,
      // pero nunca puede saltarse la ejecución de órdenes pendientes.
      if (!this.state.movementExecuted) this.executeMovement();
      this.startResolution();
    } else this.#requirePhase(PHASE.RESOLUTION);
    const st = this.state;

    if (!st.resolutionApplied) {
      for (const areaId of AREA_IDS) {
        this.#resolveArea(areaId);
        // Ruiz conserva precedencia: la partida termina inmediatamente en la
        // primera pasada y no se abre una segunda Resolución ni se limpia el turno.
        if (this.#checkSpanishVictory()) return;
      }

      const fuegoArea = st.effects.fuegoCerrado?.area;
      if (fuegoArea != null && !this.#checkSpanishVictory() &&
          st.board[fuegoArea].french > 0 && st.board[fuegoArea].spanish > 0 &&
          !(st.effects.presosSelection?.omitResolution && st.effects.presosSelection.area === fuegoArea)) {
        this.#log(`Fuego Cerrado: segunda Resolución de la zona ${fuegoArea}.`);
        this.#resolveArea(fuegoArea);
        if (this.#checkSpanishVictory()) return;
      }
      st.resolutionApplied = true;
    }

    if (deferAdvance) return;

    // José Blas protege solo la Resolución del turno en que se juega. Si se
    // jugó en Movimiento, permanece visible durante el Movimiento siguiente
    // exclusivamente para permitir la salida completa de una zona contestada.
    if (st.effects.joseBlas && st.turn >= (st.effects.joseBlas.leaveUntilTurn ?? st.effects.joseBlas.expiresAfterTurn)) {
      const idx = st.inPlay.spanish.indexOf('jose_blas_molina');
      if (idx !== -1) st.inPlay.spanish.splice(idx, 1);
      st.effects.joseBlas = null;
      this.#log('José Blas Molina y Soriano: el efecto expira.');
    }

    // Efectos de un solo turno.
    st.effects.turbaActive = false;
    st.effects.turbaSplitOrigin = null;
    st.effects.presosActive = false;
    st.effects.muratActive = false;
    st.effects.caballeriaPending = null;
    st.effects.cancellationPending = null;
    st.effects.tiestoPending = null;
    st.effects.presosSelection = null;
    st.effects.fuegoCerrado = null;
    st.effects.resolutionBonuses = { french: null, spanish: null };

    // Iniciativa: quien más cubos rivales ha eliminado; empate → España [CONFIRMADO]
    st.initiative =
      st.eliminatedBy.spanish >= st.eliminatedBy.french ? SIDE.SPANISH : SIDE.FRENCH;

    st.movementExecuted = false;
    st.resolutionApplied = false;
    if (st.turn >= MAX_TURN) {
      st.phase = PHASE.GAME_OVER;
      st.winner = this.#checkVictory() ? SIDE.FRENCH : SIDE.SPANISH;
      this.#log(`=== Fin de la partida. GANA ${sideName(st.winner).toUpperCase()} ===`);
    } else {
      st.turn += 1;
      st.phase = PHASE.PREPARATION;
      st.orders = { french: [], spanish: [] };
      st.allocations = [];
      st.denial = { french: false, spanish: false };
      st.preparationDrawn = { french: false, spanish: false };
      this.#log(`--- Turno ${st.turn}: fase de Preparación ---`);
    }
  }

  #checkVictory() {
    const st = this.state;
    const spanishOnBoard = AREA_IDS.reduce((sum, a) => sum + st.board[a].spanish, 0);
    const allSpanishEliminated = spanishOnBoard === 0;
    const gatesOccupied = GATE_AREAS.every((g) => st.board[g].french >= 1);
    const frenchLossesOk = st.eliminated.french < st.victoryThreshold;
    // TODO: ¿cuentan los cubos españoles aún sin desplegar (reserva de reclutamiento)?
    return allSpanishEliminated && gatesOccupied && frenchLossesOk;
  }

  // ------------------------------------------------------------
  // Consultas (para UI/tests)
  // ------------------------------------------------------------

  strength(side, areaId) {
    const st = this.state;
    const cubes = st.board[areaId][side];
    const resolutionBonus = st.effects.resolutionBonuses?.[side];
    return cubes + strengthBonusFor(side, areaId, st.inPlay[side]) +
      (resolutionBonus?.area === areaId ? resolutionBonus.value : 0);
  }

  contestedAreas() {
    return AREA_IDS.filter((a) => this.state.board[a].french > 0 && this.state.board[a].spanish > 0);
  }

  groups(side) {
    return AREA_IDS.filter((a) => this.state.board[a][side] > 0)
      .map((a) => ({ area: a, cubes: this.state.board[a][side] }));
  }

  totalCubes(side) {
    return AREA_IDS.reduce((sum, a) => sum + this.state.board[a][side], 0);
  }

  getLog() {
    return [...this.state.log];
  }

  /** Eventos aptos para la mesa común; los registros privados quedan locales. */
  getPublicLog() {
    return this.state.log.filter((entry) => entry.public !== false).map((entry) => ({ ...entry }));
  }

  // ------------------------------------------------------------
  // Serialización (guardar/cargar partidas)
  // ------------------------------------------------------------

  toJSON() {
    return JSON.parse(JSON.stringify({
      seed: this.seed,
      rngState: this.rng.getState?.(),
      state: this.state,
    }));
  }

  static fromJSON(data) {
    const game = new Game({ seed: data.seed });
    game.state = data.state;
    // Compatibilidad con partidas guardadas antes de los bonus de Resolución
    // y del indicador de Movimiento ejecutado.
    game.state.effects ??= {};
    game.state.effects.resolutionBonuses ??= { french: null, spanish: null };
    game.state.effects.fuegoCerrado ??= null;
    game.state.effects.presosSelection ??= null;
    game.state.effects.cancellationPending ??= null;
    game.state.effects.tiestoPending ??= null;
    game.state.effects.muratActive ??= false;
    game.state.effects.caballeriaPending ??= null;
    game.state.effects.spanishVictory ??= null;
    game.state.preparationDrawn ??= { french: false, spanish: false };
    // Normaliza partidas antiguas que pudieran haber guardado Fusilamientos
    // en la mano: desde esta regla la carta es pública y permanente.
    const legacyFusilamientos = game.state.hands?.french?.indexOf('fusilamientos');
    if (legacyFusilamientos >= 0) {
      game.state.hands.french.splice(legacyFusilamientos, 1);
      if (!game.state.inPlay.french.includes('fusilamientos')) game.state.inPlay.french.push('fusilamientos');
    }
    game.#normalizeOrderIdentities();
    if (game.state.effects.cancellationPending) {
      const pending = game.state.effects.cancellationPending;
      const currentEligibleIds = (game.state.orders?.spanish ?? [])
        .filter((order) => !order.enter && typeof order.orderId === 'string')
        .map((order) => order.orderId);
      if (pending.cardId !== 'desorden' || pending.actor !== SIDE.SPANISH ||
          !Array.isArray(pending.eligibleOrderIds) || pending.eligibleOrderIds.length === 0 ||
          pending.eligibleOrderIds.some((id) => !currentEligibleIds.includes(id))) {
        throw new Error('Partida con Desorden pendiente inválida: la elección no coincide con las órdenes restauradas');
      }
    }
    if (game.state.effects.tiestoPending) {
      const pending = game.state.effects.tiestoPending;
      const currentFrenchIds = (game.state.orders?.french ?? [])
        .filter((order) => !order.enter && typeof order.orderId === 'string')
        .map((order) => order.orderId);
      if (pending.cardId !== 'tiesto_legrand' || pending.actor !== SIDE.FRENCH ||
          !Array.isArray(pending.eligibleOrderIds) || pending.eligibleOrderIds.length === 0 ||
          pending.eligibleOrderIds.some((id) => !currentFrenchIds.includes(id))) {
        throw new Error('Partida con Un tiesto pendiente inválida: la elección no coincide con las órdenes restauradas');
      }
      if (pending.selectedOrderId != null) {
        if (!currentFrenchIds.includes(pending.selectedOrderId) || !Array.isArray(pending.orderIds) ||
            pending.orderIds.some((id) => !currentFrenchIds.includes(id)) || pending.origin == null) {
          throw new Error('Partida con Un tiesto pendiente inválida: la agrupación elegida ya no existe');
        }
      }
    }
    game.state.nextOrderId ??= 1;
    if (!Object.hasOwn(game.state, 'movementExecuted')) {
      const orders = game.state.orders ?? { french: [], spanish: [] };
      const hasOrders = [...(orders.french ?? []), ...(orders.spanish ?? [])].length > 0;
      const hasAllocations = (game.state.allocations ?? []).length > 0;
      const ambiguousLegacyMovement =
        (game.state.phase === PHASE.MOVEMENT || game.state.phase === PHASE.RESOLUTION) &&
        (hasOrders || hasAllocations);

      // Política conservadora: la fase por sí sola no demuestra que las
      // órdenes se ejecutaran. Una carga antigua ambigua se rechaza para no
      // repetir ni omitir órdenes silenciosamente; solo se infiere ejecución
      // en Resolución/Fin cuando ya no quedan órdenes ni asignaciones.
      if (ambiguousLegacyMovement) {
        throw new Error(
          'Partida antigua ambigua: faltan movementExecuted y quedan órdenes o asignaciones; carga rechazada',
        );
      }
      game.state.movementExecuted =
        game.state.phase === PHASE.RESOLUTION || game.state.phase === PHASE.GAME_OVER;
    }
    // Los guardados nuevos reanudan exactamente la posición del RNG. Los
    // guardados legacy no tenían esa información: se aceptan conservando la
    // posición posterior a la baraja inicial, que es la mejor compatibilidad
    // posible sin inventar consumos históricos.
    if (data.rngState != null) game.rng.setState(data.rngState);
    return game;
  }
}
