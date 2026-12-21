// ============================================================
// Planificador de órdenes (Hito 2).
//
// Estrategia: enumerar → filtrar con el motor → simular los mejores con
// `executeMovement()` sobre una copia → puntuar con el evaluador → elegir.
//
// Por qué simular y no "razonar": el motor cancela paquetes enteros, resuelve
// choques con la iniciativa y aplica Artillería/Presos. Replicar todo eso en
// el bot sería una segunda implementación de reglas y una fuente de deriva.
// Simular cuesta ~200 µs y elimina esa clase de errores.
// ============================================================

import { SIDE } from '../engine/index.js';
import { candidatePackages, packageToOrders } from './legal-moves.js';
import { simulatePackage } from './forecast.js';
import { score, DEFAULT_WEIGHTS } from './evaluator.js';
import { observe } from './observation.js';

/**
 * Elige el paquete de órdenes de `side`.
 *
 * @param {object} session LocalSession
 * @param {object} [options]
 * @param {number} [options.limit] candidatos a simular (Top-K)
 * @param {object} [options.weights] pesos del evaluador
 * @returns {{ orders: object[], cancelled: boolean, considered: number, error?: Error }}
 */
export function planOrders(session, options = {}) {
  const { limit = 14, weights = DEFAULT_WEIGHTS, maxOrders = 2 } = options;
  const game = session.game;
  const side = game.state.phase === 'orders' ? options.side : options.side;
  if (!side) throw new Error('planOrders necesita el bando');

  const observation = observe(session, side);
  const packages = candidatePackages(observation, { maxOrders, limit });

  // La partida real es la referencia: un paquete que se cancela es peor que
  // pasar, porque deja al bando sin mover y consume las cartas de la mesa.
  const baseline = score(observation, weights);
  let best = { orders: [], value: baseline, cancelled: false, empty: true };

  for (const pkg of packages) {
    const orders = packageToOrders(pkg);
    const result = simulatePackage(game, side === SIDE.FRENCH ? { french: orders } : { spanish: orders });
    if (!result.ok) continue;

    const cancelled = result.cancelled.length > 0;
    // Se evalúa la posición simulada desde el punto de vista del bando.
    const simObservation = {
      ...observation,
      board: result.game.state.board,
      contestedAreas: result.game.contestedAreas(),
      turn: observation.turn,
      victory: {
        ...observation.victory,
        frenchEliminated: result.game.state.eliminated.french,
        spanishEliminated: result.game.state.eliminated.spanish,
      },
    };
    let value = score(simObservation, weights);
    if (cancelled) value -= 5_000; // penalización fuerte y explícita

    if (value > best.value) {
      best = { orders, value, cancelled, empty: orders.length === 0 };
    }
  }

  return {
    orders: best.orders,
    cancelled: best.cancelled,
    value: best.value,
    considered: packages.length,
  };
}