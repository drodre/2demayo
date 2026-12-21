// ============================================================
// Driver: aplica acciones semánticas de un bot sobre `LocalSession`.
//
// El driver es el único punto que toca la sesión. Una acción de bot es un
// dato (`actions.js`); aquí se traduce a la llamada de sesión equivalente a
// la que haría una persona desde la UI. Así el bot:
//   - pasa por las mismas validaciones que un jugador humano;
//   - no puede mutar el motor directamente;
//   - se puede auditar, registrar y probar sin UI.
//
// Hito 0: no decide *qué* hacer (eso son las políticas del Hito 1), solo
// traduce una acción bien formada y expone un bucle de un solo paso.
// ============================================================

import { ACTION, describeAction } from './actions.js';
import { observe } from './observation.js';
import { SIDE, enterOrder } from '../engine/index.js';

const SIDES = new Set([SIDE.FRENCH, SIDE.SPANISH]);

/**
 * Aplica una acción de `side` sobre `session`.
 * @returns {object} modelo público resultante (o el privado cuando la acción
 *   no cambia nada público), tal y como lo devolvería la sesión.
 */
export function applyAction(session, side, a) {
  if (!SIDES.has(side)) throw new Error(`Bando inválido en el driver: ${String(side)}`);
  if (!a || typeof a.type !== 'string') throw new Error('Acción de bot sin tipo');

  switch (a.type) {
    case ACTION.START_CARD:
      return session.setupStartingCards(a.cardId);
    case ACTION.ACK_START_CARD:
      return session.acknowledgeStartingCards();
    case ACTION.DRAW:
      return session.draw(side);
    case ACTION.DENY_DRAW:
      return session.denyDraw(side);
    case ACTION.PLAY_CARD:
      return session.playCard(side, a.cardId, a.target ?? {});
    case ACTION.ACTIVATE_VICTORY:
      return session.activateSpanishVictory(side, a.cardIds);
    case ACTION.ADD_DRAFT: {
      // `LocalSession.addDraft` convierte el origen con `Number()` y no puede
      // representar una entrada de reservas (`from: null`). La orden de
      // entrada se construye con el helper del motor y se valida igual.
      if (a.from == null) return addEnterDraft(session, side, a.to);
      return session.addDraft(side, a.from, a.to, a.cubes ?? null, a.options ?? {});
    }
    case ACTION.REMOVE_DRAFT:
      return session.removeDraft(side, a.index);
    case ACTION.CONFIRM:
      return session.confirm(side);
    case ACTION.PASS:
      return session.pass(side);
    case ACTION.ALLOCATE:
      return session.commitFrenchAllocations(a.allocations);
    case ACTION.CHOOSE_PENDING: {
      if (side === SIDE.FRENCH) return session.chooseTiestoLegrandGroup(side, a.orderId);
      return session.chooseDisorderOrder(side, a.orderId);
    }
    case ACTION.CONFIRM_MOVEMENT:
      return session.confirmMovement(side);
    case ACTION.CONFIRM_RESOLUTION:
      return session.confirmResolution(side);
    case ACTION.ACK_PREPARATION:
      return session.acknowledgePreparation(side);
    case ACTION.ACK_PHYSICAL_MOVEMENT:
      return session.acknowledgePhysicalMovement();
    case ACTION.ACK_PHYSICAL_RESOLUTION:
      return session.acknowledgePhysicalResolution();
    case ACTION.ADVANCE_TURN:
      return session.resolve();
    default:
      throw new Error(`Acción no soportada por el driver: ${a.type}`);
  }
}

/**
 * Añade al borrador una orden de entrada de reservas (origen fuera de Madrid).
 * Replica la validación y el alta de `addDraft` sin pasar por `Number(null)`.
 */
function addEnterDraft(session, side, gate) {
  const game = session.game;
  if (game.state.phase !== 'orders') throw new Error('Las órdenes ya no están abiertas');
  if (session.confirmed?.[side]) throw new Error('Este paquete ya está confirmado');
  const draft = enterOrder(gate);
  // Validar contra el paquete ya escrito, sin publicar el borrador.
  const current = game.state.orders[side];
  game.state.orders[side] = [];
  try {
    for (const existing of session.drafts[side]) game.addOrder(side, existing);
    game.addOrder(side, draft);
  } finally {
    game.state.orders[side] = current;
  }
  session.drafts[side].push(draft);
  return session.privateModel(side);
}

/**
 * Ejecuta una decisión de una política.
 *
 * - Una acción sola o una lista de acciones se aplican en orden.
 * - La primera que lance **se propaga**: el Hito 0 no adivina alternativas.
 *   El Hito 1 introducirá reintento con la siguiente candidata.
 *
 * @param {object} session
 * @param {string} side
 * @param {object|object[]|null} decision
 * @param {{ onAction?: Function }} [options]
 * @returns {{ applied: object[], error?: Error }}
 */
export function applyDecision(session, side, decision, { onAction } = {}) {
  const list = decision == null ? [] : (Array.isArray(decision) ? decision : [decision]);
  const applied = [];
  for (const a of list) {
    if (a == null) continue;
    if (onAction) onAction(side, a, describeAction(a));
    try {
      applyAction(session, side, a);
      applied.push(a);
    } catch (error) {
      return { applied, error };
    }
  }
  return { applied };
}

/**
 * Un solo paso: observa, pide decisión a la política y la aplica.
 *
 * Devuelve `{ observation, decision, applied, error }`. Nunca lanza por una
 * acción ilegal: el error se devuelve para que el llamador decida (reintentar
 * con otra candidata, en el Hito 1).
 */
export function step(session, side, policy, options = {}) {
  if (!policy || typeof policy.decide !== 'function') {
    throw new Error('La política del bot debe exponer decide(observation)');
  }
  const observation = options.observe
    ? options.observe(session, side)
    : observe(session, side);
  // Las políticas con búsqueda necesitan simular sobre la sesión; el resto
  // ignora el contexto.
  const decision = policy.decide(observation, { session });
  const result = applyDecision(session, side, decision, options);
  return { observation, decision, ...result };
}

/**
 * Arnés mínimo del Hito 0: permite registrar políticas y recorre una decisión
 * por llamada. No es el planificador (Hito 1–3) ni el autoplay (Hito 1).
 */
export function createRunner({ observe: observeOverride } = {}) {
  const logs = [];
  return {
    logs,
    run(session, side, policy, options = {}) {
      const result = step(session, side, policy, {
        ...(observeOverride ? { observe: observeOverride } : {}),
        onAction: (who, a, description) => logs.push({ side: who, action: a, description }),
        ...options,
      });
      return result;
    },
    /** Devuelve y vacía el registro de acciones aplicadas. */
    drain() {
      const out = logs.splice(0, logs.length);
      return out;
    },
  };
}

