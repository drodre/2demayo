// ============================================================
// Políticas de referencia del Hito 0.
//
// No son bots jugables: son implementaciones mínimas que demuestran el
// contrato `decide(observation) → acción | acción[]`. Sirven de oráculo para
// el Hito 1 y de base para los tests del driver y de la privacidad.
// ============================================================

import { ACTION, action } from '../actions.js';
import { MOVEMENT_UNCERTAIN } from '../observation.js';
import { PHASE } from '../../engine/index.js';

/**
 * Política controlada por un guion externo: útil en tests.
 * `script` puede ser una función `(observation) => acción` o una cola de
 * acciones; cuando la cola se vacía, no hace nada.
 */
export function manualPolicy(script) {
  const queue = typeof script === 'function' ? null : [...(script ?? [])];
  return {
    id: 'manual',
    decide(observation) {
      if (typeof script === 'function') return script(observation);
      return queue.length ? queue.shift() : null;
    },
    remaining() {
      return queue ? queue.length : null;
    },
  };
}

/**
 * Política "primer movimiento legal": confirma/pasa en las fases
 * administrativas y no actúa en Movimiento ni Resolución. Existe solo para
 * recorrer el flujo sin heurística en Hito 0.
 */
export function firstLegalPolicy() {
  return {
    id: 'first-legal',
    decide(observation) {
      const { phase, preparation, movement, resolution } = observation;
      if (phase === PHASE.PREPARATION) {
        if (!preparation.startingCardsDone) {
          // La elección inicial es de Francia.
          return observation.side === 'french'
            ? action(ACTION.START_CARD, { cardId: 'artilleria' })
            : null;
        }
        if (!preparation.startingCardsAcknowledged) return action(ACTION.ACK_START_CARD);
        if (!preparation.acknowledged) return action(ACTION.ACK_PREPARATION);
        return null;
      }
      if (phase === PHASE.ORDERS) {
        if (observation.ownConfirmed) return null;
        // Pasar deja constancia explícita; añadir órdenes es del Hito 2.
        return null;
      }
      if (phase === PHASE.MOVEMENT) {
        // Si la ventana ya se ejecutó (o no puede distinguirse), confirmar
        // haría fallar la sesión: la política de referencia no reintenta.
        if (movement.state !== MOVEMENT_UNCERTAIN || movement.confirmed) return null;
        return action(ACTION.CONFIRM_MOVEMENT);
      }
      if (phase === PHASE.RESOLUTION) {
        if (resolution.confirmed) return null;
        return action(ACTION.CONFIRM_RESOLUTION);
      }
      return null;
    },
  };
}