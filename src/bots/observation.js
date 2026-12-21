// ============================================================
// Observation: lo único que un bot puede ver.
//
// Se construye a partir de dos fuentes públicas y de confianza:
//   - `LocalSession.publicModel()`  → mesa común
//   - `LocalSession.privateModel(side)` → mano, borrador y ventanas propias
//   - `Game.getPublicLog()`          → historial apto para la mesa
//
// Deliberadamente NO se expone:
//   - la mano, el borrador ni las órdenes no reveladas del rival;
//   - el orden de los mazos (`state.decks`), que es secreto;
//   - el log completo (`state.log`), que contiene identidades privadas de
//     cartas (p. ej. «Francia conserva Artillería»).
//
// `privateModel` no publica algunos datos internos del motor
// (`movementExecuted`, `resolutionApplied`, `effects`). La observación expone
// únicamente los hechos observables por una persona sentada a la mesa y deja
// esos datos fuera para no convertir al bot en un jugador privilegiado.
// ============================================================

import { SIDE, PHASE, AREA_IDS, GATE_AREAS, CARDS } from '../engine/index.js';

const CLONE = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

/** Estados observables de la ventana de Movimiento. */
export const MOVEMENT_STATE = Object.freeze({
  NOT_STARTED: 'not_started',
  AWAITING_CARDS: 'awaiting_cards',
  EXECUTED: 'executed',
});

/**
 * Estado de la ventana cuando la mesa no permite distinguirla.
 *
 * `LocalSession` no publica `movementExecuted` en `publicModel` ni en
 * `privateModel`, y un Movimiento sin movimientos no escribe ninguna entrada
 * pública. Por tanto existen **dos estados públicos idénticos** («Movimiento
 * abierto» y «Movimiento ya ejecutado») que solo el motor distingue (p. ej.
 * `commitFrenchAllocations` rechaza en el segundo). La observación no debe
 * inventar cuál es: declara la duda y deja que el driver reintente.
 */
export const MOVEMENT_UNCERTAIN = 'awaiting_cards_or_executed';

/** Estados observables de la ventana de Resolución. */
export const RESOLUTION_STATE = Object.freeze({
  NOT_STARTED: 'not_started',
  AWAITING_CARDS: 'awaiting_cards',
  APPLIED: 'applied',
});

/**
 * Deriva el momento operativo a partir de datos públicos.
 *
 * `movementExecuted` y `resolutionApplied` no forman parte del modelo público
 * ni del privado. Se infieren así, sin leer el `Game`:
 *   - Movimiento «ejecutado» ↔ la sincronización física del Movimiento ya se
 *     confirmó (solo puede hacerse después de ejecutar) o la fase ya es
 *     Resolución/Fin.
 *   - Resolución «aplicada»  ↔ el bando ya confirmó la sincronización física
 *     de la Resolución (solo posible con las bajas aplicadas).
 */
function deriveTiming(pub, priv) {
  const phase = pub.phase;
  if (phase === PHASE.PREPARATION || phase === PHASE.ORDERS) {
    return {
      movementState: MOVEMENT_STATE.NOT_STARTED,
      resolutionState: RESOLUTION_STATE.NOT_STARTED,
      movementExecuted: null,
      resolutionApplied: false,
    };
  }
  // `movementExecuted` y `resolutionApplied` son públicos desde HALLAZGOS
  // H0.1, así que ya no hay que inferirlos. Si una sesión antigua no los
  // publica (undefined), se conserva la inferencia anterior.
  const hasPublicFlags = typeof pub.movementExecuted === 'boolean';
  const executed = hasPublicFlags ? pub.movementExecuted : (priv.resolutionPhysicalAcknowledged === true);
  const applied = typeof pub.resolutionApplied === 'boolean' ? pub.resolutionApplied : (priv.resolutionPhysicalAcknowledged === true);

  if (phase === PHASE.MOVEMENT) {
    return {
      movementState: executed ? MOVEMENT_STATE.EXECUTED : MOVEMENT_UNCERTAIN,
      resolutionState: RESOLUTION_STATE.NOT_STARTED,
      movementExecuted: hasPublicFlags ? executed : null,
      resolutionApplied: false,
    };
  }
  if (phase === PHASE.RESOLUTION) {
    return {
      movementState: MOVEMENT_STATE.EXECUTED,
      resolutionState: applied ? RESOLUTION_STATE.APPLIED : RESOLUTION_STATE.AWAITING_CARDS,
      movementExecuted: true,
      resolutionApplied: applied,
    };
  }
  return {
    movementState: MOVEMENT_STATE.EXECUTED,
    resolutionState: RESOLUTION_STATE.APPLIED,
    movementExecuted: true,
    resolutionApplied: true,
  };
}

/**
 * Construye la observación de `side`.
 * @param {object} session instancia de `LocalSession`
 * @param {string} side `SIDE.FRENCH` o `SIDE.SPANISH`
 */
export function observe(session, side) {
  if (side !== SIDE.FRENCH && side !== SIDE.SPANISH) {
    throw new Error(`Bando de bot inválido: ${String(side)}`);
  }
  if (!session || typeof session.publicModel !== 'function' || typeof session.privateModel !== 'function') {
    throw new Error('La observación requiere una LocalSession');
  }

  const pub = session.publicModel();
  const priv = session.privateModel(side);
  const opponent = side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH;
  const timing = deriveTiming(pub, priv);

  // Todo lo que el bando conoce de su mano se puede usar; el rival solo
  // aporta lo que ya está en la mesa (inPlay, descartes, cartas reveladas).
  const hand = CLONE(priv.hand ?? []);
  const ownDraft = CLONE(priv.ownDraft ?? []);
  const revealedOrders = pub.movementRevealed ? CLONE(priv.revealedOrders ?? { french: [], spanish: [] }) : null;

  return {
    side,
    opponent,
    turn: pub.turn,
    phase: pub.phase,
    initiative: pub.initiative,
    winner: pub.winner,
    board: CLONE(pub.board),
    contestedAreas: CLONE(pub.contestedAreas ?? []),
    gates: GATE_AREAS.map((area) => ({
      area,
      french: pub.board[area].french,
      spanish: pub.board[area].spanish,
      controlledByFrench: pub.board[area].french >= 1,
      // Reservas francesas fuera de la puerta: cubos físicos visibles en la
      // mesa, no información privada. La reserva de reclutamiento (roja/azul)
      // sí es privada de cada bando y no se expone.
      frenchReserves: publicReserves(session)?.gates?.[area] ?? 0,
    })),
    areas: AREA_IDS.map((area) => area),

    // Borrador propio (antes de confirmar) y paquete propio ya confirmado.
    ownDraft,
    ownConfirmed: Boolean(priv.ownConfirmed),
    passFor: priv.passFor ?? null,

    // Órdenes reveladas de ambos bandos (null mientras no se revelan).
    revealedOrders,
    allocations: CLONE(priv.allocations ?? []),

    // Cartas: mano propia, ventanas y decisiones pendientes.
    hand,
    startingCardChoice: priv.startingCardChoice ?? null,
    pendingDecision: CLONE(priv.pendingDecision ?? null),
    turbaActive: Boolean(priv.turbaActive),
    // Identidades de cartas públicas, nunca la mano rival.
    inPlay: {
      french: CLONE(publicCards(session, SIDE.FRENCH)),
      spanish: CLONE(publicCards(session, SIDE.SPANISH)),
    },
    publicLog: CLONE(publicLog(session)),

    // Preparación.
    preparation: {
      startingCardsDone: Boolean(pub.startingCardsDone),
      startingCardsAcknowledged: Boolean(pub.startingCardsAcknowledged),
      acknowledged: Boolean(priv.preparationAcknowledged),
      drawn: Boolean(priv.preparationDrawn),
      drawDenied: Boolean(priv.drawDenied),
      opponentDenied: Boolean(priv.hasDeniedDraw),
      canDenyDraw: Boolean(priv.canDenyDraw),
      pendingImmediate: Number(pub.pendingImmediate ?? 0),
    },

    // Ventanas y confirmaciones propias.
    // `movementExecuted` puede ser `null`: la mesa no siempre puede saberlo.
    movement: {
      state: timing.movementState,
      executed: timing.movementExecuted,
      confirmed: Boolean(priv.movementConfirmed),
    },
    resolution: {
      state: timing.resolutionState,
      applied: timing.resolutionApplied,
      confirmed: Boolean(priv.resolutionConfirmed),
      physicalAcknowledged: Boolean(priv.resolutionPhysicalAcknowledged),
    },

    // Marcador público: las bajas se cuentan en el tablero físico y el umbral
    // de derrota francesa es una regla conocida, no información privada.
    victory: {
      winner: pub.winner ?? null,
      frenchEliminated: publicVictory(session)?.eliminated?.french ?? 0,
      spanishEliminated: publicVictory(session)?.eliminated?.spanish ?? 0,
      threshold: publicVictory(session)?.victoryThreshold ?? 4,
      spanishVictoryAvailable: Boolean(publicVictory(session)?.effects?.spanishVictory),
    },
  };
}

/** Marcador de bajas y umbral: público (se lleva en el tablero físico). */
function publicVictory(session) {
  const state = session.game?.state;
  if (!state) return null;
  return {
    eliminated: { french: state.eliminated?.french ?? 0, spanish: state.eliminated?.spanish ?? 0 },
    victoryThreshold: state.victoryThreshold,
    effects: { spanishVictory: state.effects?.spanishVictory ?? null },
  };
}

/** Reservas de puerta: público (cubos fuera del tablero). */
function publicReserves(session) {
  const reserves = session.game?.state?.reserves;
  return reserves ? { gates: { ...reserves.gates } } : null;
}

function publicCards(session, side) {
  const game = session.game;
  if (!game?.state?.inPlay?.[side]) return [];
  return [...game.state.inPlay[side]];
}

function publicLog(session) {
  const game = session.game;
  if (typeof game?.getPublicLog !== 'function') return [];
  return game.getPublicLog();
}

/** Cartas de la mano propia con su catálogo, filtradas por fase si se pide. */
export function handCards(observation, phase = null) {
  return observation.hand.map((cardId) => ({
    cardId,
    card: CARDS[cardId],
    playableInPhase: !phase || !CARDS[cardId]?.phases || CARDS[cardId].phases.includes(phase),
  }));
}