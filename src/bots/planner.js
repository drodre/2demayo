// ============================================================
// Planificador de órdenes (Hito 2 y 2b).
//
// Estrategia: enumerar → filtrar con el motor → simular → puntuar → elegir.
//
// Hito 2b añade tres cosas sobre el Hito 2:
//   1. Evaluación por DELTA: se puntúa la mejora respecto al inicio del turno,
//      no el estado absoluto. Sin esto «pasar» ganaba por defecto porque mover
//      no cambia ninguna condición hasta la Resolución.
//   2. PROFUNDIDAD 2: tras mi paquete se simula el paquete más probable del
//      rival, para no elegir algo que el contrario capitaliza de inmediato.
//   3. `limit` ADAPTATIVO: cuántos paquetes simular depende de cuántos
//      candidatos hay y del presupuesto de tiempo, no de una constante.
//
// Toda simulación se hace sobre copias (`Game.fromJSON`): la partida real solo
// cambia por las acciones que el driver decide aplicar.
// ============================================================

import { SIDE, AREA_IDS } from '../engine/index.js';
import { candidatePackages, packageToOrders } from './legal-moves.js';
import { simulatePackage } from './forecast.js';
import { score, deltaScore, progressSnapshot, DELTA_WEIGHTS } from './evaluator.js';
import { observe } from './observation.js';

const other = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);

/** Presupuesto por defecto: suficiente para profundidad 2 en un móvil. */
export const DEFAULT_BUDGET_MS = 120;

/**
 * Nº de candidatos a simular según el tamaño del espacio.
 * Pocos candidatos → se prueban todos; muchos → Top-K acotado.
 */
export function adaptiveLimit(candidateCount, { max = 24 } = {}) {
  if (candidateCount <= 6) return candidateCount;
  if (candidateCount <= 16) return Math.min(candidateCount, 12);
  return max;
}

/** Estado simulado → observación equivalente (para poder puntuar). */
function observationFromSimulation(observation, simulated) {
  const state = simulated.game.state;
  return {
    ...observation,
    board: state.board,
    contestedAreas: simulated.game.contestedAreas(),
    victory: {
      ...observation.victory,
      frenchEliminated: state.eliminated.french,
      spanishEliminated: state.eliminated.spanish,
      winner: state.winner ?? null,
    },
  };
}

/**
 * Elige el paquete de órdenes de `side`.
 *
 * @param {object} session LocalSession
 * @param {object} options
 * @param {string} options.side bando que decide
 * @param {number} [options.maxOrders]
 * @param {number} [options.depth] 1 = solo mi paquete, 2 = con respuesta rival
 * @param {number} [options.budgetMs] presupuesto de tiempo
 * @param {object} [options.weights]
 * @returns {{orders: object[], value: number, considered: number, depth: number,
 *            cancelled: boolean, timedOut: boolean}}
 */
export function planOrders(session, options = {}) {
  const {
    side,
    maxOrders = 2,
    depth = 2,
    budgetMs = DEFAULT_BUDGET_MS,
    weights = DELTA_WEIGHTS,
  } = options;
  if (!side) throw new Error('planOrders necesita el bando');
  const game = session.game;
  const rival = other(side);
  const started = Date.now();

  const observation = observe(session, side);
  const baseline = progressSnapshot(observation);

  const packages = candidatePackages(observation, { maxOrders, limit: 64 });
  const limit = adaptiveLimit(packages.length);
  const shortlist = packages.slice(0, limit);

  // Referencia: no hacer nada.
  let best = {
    orders: [],
    value: deltaScore(observation, baseline, weights),
    cancelled: false,
    empty: true,
  };
  let considered = 0;
  let timedOut = false;

  for (const pkg of shortlist) {
    if (Date.now() - started > budgetMs) { timedOut = true; break; }
    const orders = packageToOrders(pkg);
    considered += 1;

    const result = simulatePackage(game, side === SIDE.FRENCH ? { french: orders } : { spanish: orders });
    if (!result.ok) continue;

    const afterMine = observationFromSimulation(observation, result);
    let value = deltaScore(afterMine, baseline, weights);
    if (result.cancelled.length > 0) value -= 5_000;

    // --- Profundidad 2: mejor respuesta rival plausible ---------------
    // Se estima el rival sobre la posición YA simulada. Solo se exige que no
    // arruine por completo el valor; no se compara su óptimo, porque el bot
    // no puede conocer la mano rival (sería información privilegiada).
    if (depth >= 2 && !timedOut && Date.now() - started <= budgetMs) {
      const rivalObservation = { ...afterMine, side: rival };
      const rivalPackages = candidatePackages(rivalObservation, { maxOrders: 2, limit: 3 });
      let worst = value;
      for (const rivalPkg of rivalPackages) {
        const rivalOrders = packageToOrders(rivalPkg);
        const rivalResult = simulatePackage(result.game, rival === SIDE.FRENCH
          ? { french: rivalOrders }
          : { spanish: rivalOrders });
        if (!rivalResult.ok) continue;
        // La respuesta rival se puntúa desde MI punto de vista. Es una
        // aproximación de un paso: no se re-simula mi reacción.
        const afterRival = { ...afterMine, side };
        const rivalBaseline = progressSnapshot(rivalObservation);
        const rivalValue = -deltaScore(
          observationFromSimulation(rivalObservation, rivalResult),
          rivalBaseline,
          weights,
        );
        if (rivalResult.cancelled.length > 0) continue;
        if (rivalValue < worst) worst = rivalValue;
      }
      // Media conservadora entre «nadie responde» y «la peor respuesta».
      value = (value + worst) / 2;
    }

    if (value > best.value) {
      best = { orders, value, cancelled: result.cancelled.length > 0, empty: orders.length === 0 };
    }
  }

  return {
    orders: best.orders,
    value: best.value,
    considered,
    depth,
    cancelled: best.cancelled,
    timedOut,
  };
}