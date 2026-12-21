// ============================================================
// Autoplay: dos bots juegan una partida completa sin UI.
//
// Es el arnés de regresión del módulo de bots: recorre la MISMA secuencia de
// llamadas que la interfaz web (revelación → asignación → ejecución →
// sincronización física → Resolución → avance de turno), pero sin DOM.
//
// Todo pasa por `LocalSession`: el bot nunca muta el `Game` directamente.
// ============================================================

import { SIDE, PHASE, MAX_TURN } from '../engine/index.js';
import { ACTION, action } from './actions.js';
import { observe } from './observation.js';
import { applyDecision, step } from './driver.js';
import { guarded } from './fairness.js';

const OTHER = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);

/**
 * Traduce un estado de la sesión al siguiente paso pendiente.
 * Devuelve `null` si no hay nada que hacer sin intervención humana.
 */
function pendingWork(session) {
  const state = session.game.state;
  if (state.phase === PHASE.GAME_OVER) return null;
  return state.phase;
}

/**
 * Juega un turno completo alternando ambos bandos hasta agotar la fase.
 *
 * @param {object} session LocalSession
 * @param {{french: object, spanish: object}} policies
 * @param {{maxSteps?: number, onStep?: Function, physics?: boolean}} options
 * @returns {{steps: number, phase: string, turn: number, error?: Error}}
 */
export function playTurn(session, policies, { maxSteps = 200, onStep = null, physics = true } = {}) {
  const startPhase = session.game.state.phase;
  const startTurn = session.game.state.turn;
  let steps = 0;

  const policyFor = (side) => guarded(policies[side]);
  const order = [SIDE.FRENCH, SIDE.SPANISH];

  for (; steps < maxSteps; steps++) {
    const state = session.game.state;

    // Fin de fase o de turno: se devuelve el control al llamador.
    if (state.phase === PHASE.GAME_OVER) break;
    if (state.phase !== startPhase || state.turn !== startTurn) break;

    // ¿Alguien tiene trabajo? Se prueba bando por bando en orden fijo para
    // que una partida con la misma semilla sea siempre idéntica.
    //
    // En Movimiento y Resolución cada bando confirma UNA sola vez: cuando la
    // ventana ya ejecutó (fase aún «movement» pero sin nada que confirmar),
    // preguntar de nuevo produciría un bucle con acciones rechazadas.
    let progressed = false;
    for (const side of order) {
      const policy = policyFor(side);
      const observation = observe(session, side);
      const decision = policy.decide(observation, { session });
      if (!decision) continue;
      const list = Array.isArray(decision) ? decision : [decision];
      if (list.length === 0) continue;

      const { applied, error } = applyDecision(session, side, list, {
        onAction: (who, a, description) => onStep?.({ side: who, action: a, description, turn: state.turn, phase: state.phase }),
      });
      if (error) {
        // El Movimiento puede rechazarse porque el rival conteste una zona y
        // el paquete deje de ser cumplible. No es un fallo del bot: la mesa
        // recupera el estado anterior a revelar y reescribe el paquete con
        // lo que ahora sabe. Se hace de forma bilateral, como en la UI.
        const recovered = tryRecoverMovement(session, error, onStep, policies);
        if (recovered) {
          progressed = true;
          break;
        }
        // Cualquier otro error sí es un fallo del bot y se propaga.
        const wrapped = new Error(
          `[${side} turno ${state.turn} ${state.phase}] ${error.message}`,
        );
        wrapped.cause = error;
        wrapped.partial = applied;
        throw wrapped;
      }
      if (applied.length > 0) progressed = true;
      break;
    }
    if (!progressed) {
      // Ningún bando tiene trabajo pendiente en esta fase.
      break;
    }

    // Sincronización física: en el arnés "la mesa" aplica los cambios.
    if (physics) {
      const s = session.game.state;
      if (s.phase === PHASE.MOVEMENT && s.movementExecuted && !session.physicalMoveAcknowledged) {
        session.acknowledgePhysicalMovement();
        continue;
      }
      if (s.phase === PHASE.RESOLUTION && s.resolutionApplied && !session.resolutionPhysicalAcknowledged) {
        session.acknowledgePhysicalResolution();
        continue;
      }
    }
  }

  return {
    steps,
    phase: session.game.state.phase,
    turn: session.game.state.turn,
  };
}

/**
 * Recuperación bilateral tras un Movimiento rechazado.
 *
 * La sesión exige que AMBOS bandos soliciten la corrección; el arnés actúa
 * como la mesa. Solo se recupera una vez por turno para no entrar en un
 * bucle de rechazos idénticos.
 *
 * @returns {boolean} true si se reabrió Órdenes y hay que continuar.
 */
function tryRecoverMovement(session, error, onStep, policies = null) {
  const message = String(error?.message ?? '');
  if (!/Movimiento rechazado sin cambios/.test(message)) return false;
  if (!session.movementRecovery) return false;
  if (session.movementRecovery.requested?.french && session.movementRecovery.requested?.spanish) return false;

  // El paquete francés es el que suele dejar de ser cumplible cuando España
  // contesta un origen. Se veta la orden culpable para que la siguiente
  // propuesta no repita el mismo rechazo (evita un bucle determinista).
  const culprit = /Francia no puede cumplir todas sus órdenes \((\d+)→(\d+)/.exec(message);
  if (culprit && policies?.[SIDE.FRENCH]?.veto) {
    policies[SIDE.FRENCH].veto(session.game.state.turn, { from: Number(culprit[1]), to: Number(culprit[2]) });
    // Un paquete se cancela ENTERO: las demás órdenes tampoco se ejecutarían,
    // así que se retiran también para no reescribir el mismo paquete inválido.
    for (const order of session.game.state.orders.french ?? []) {
      if (!order.enter && order.from != null) {
        policies[SIDE.FRENCH].veto(session.game.state.turn, { from: order.from, to: order.to });
      }
    }
  }
  const spanishCulprit = /España no puede cumplir todas sus órdenes \((\d+)→(\d+)/.exec(message);
  if (spanishCulprit && policies?.[SIDE.SPANISH]?.veto) {
    policies[SIDE.SPANISH].veto(session.game.state.turn, { from: Number(spanishCulprit[1]), to: Number(spanishCulprit[2]) });
  }

  // El estado ya volvió al snapshot previo; se conserva como diagnóstico.
  session.movementRecovery.reason = session.movementRecovery.reason ?? message;
  try {
    if (!session.movementRecovery.requested.french) session.requestMovementCorrection(SIDE.FRENCH);
    if (!session.movementRecovery.requested.spanish) session.requestMovementCorrection(SIDE.SPANISH);
    onStep?.({ side: 'table', action: null, description: 'corrección bilateral de órdenes', turn: session.game.state.turn, phase: session.game.state.phase });
    return session.game.state.phase === PHASE.ORDERS;
  } catch {
    return false;
  }
}

/**
 * Juega una partida completa hasta `GAME_OVER` o hasta agotar turnos.
 *
 * @returns {{
 *   winner: string|null,
 *   turns: number,
 *   steps: number,
 *   history: object[],
 *   error?: Error
 * }}
 */
export function playGame(session, policies, { maxSteps = 8000, maxTurns = MAX_TURN + 1, onStep = null, physics = true } = {}) {
  const history = [];
  let steps = 0;
  const turnSeen = new Set();

  while (steps < maxSteps) {
    const state = session.game.state;
    if (state.phase === PHASE.GAME_OVER) break;
    if (state.turn > maxTurns) break;

    turnSeen.add(state.turn);
    const before = { turn: state.turn, phase: state.phase };
    const result = playTurn(session, policies, { onStep, physics });
    steps += result.steps;
    history.push({ ...before, after: { turn: result.turn, phase: result.phase }, steps: result.steps });

    const after = session.game.state;
    if (after.phase === PHASE.GAME_OVER) break;

    // Avance de turno: la Resolución ya se aplicó y el tablero se sincronizó.
    if (after.phase === PHASE.RESOLUTION && after.resolutionApplied && session.resolutionPhysicalAcknowledged) {
      session.resolve();
      continue;
    }
    // Sin progreso: se evita un bucle infinito silencioso.
    if (result.steps === 0) break;
  }

  const state = session.game.state;
  return {
    winner: state.winner ?? null,
    turns: state.turn,
    turnsPlayed: turnSeen.size,
    steps,
    history,
    phase: state.phase,
  };
}

/** Convierte un ganador de `Game` al bando que lo obtuvo. */
export function winnerSide(gameState) {
  return gameState.winner ?? null;
}