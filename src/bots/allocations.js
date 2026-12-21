// ============================================================
// Asignación francesa de cubos por orden (Hito 3).
//
// En el Hito 1–2 el bot asignaba el grupo completo a cada orden. Eso cumple la
// regla (todas las órdenes necesitan ≥1 cubo), pero desaprovecha la elección:
// el Motor valida con `total ≤ grupo`, así que repartir bien importa cuando
// hay choques (swaps) y para no dejar una orden sin cubos suficientes.
//
// Aquí se prueban repartos sobre una copia y se elige el que mejor resultado
// deja tras ejecutar el Movimiento.
// ============================================================

import { SIDE } from '../engine/index.js';
import { forkGame } from './forecast.js';
import { deltaScore, progressSnapshot, DELTA_WEIGHTS } from './evaluator.js';
import { observe } from './observation.js';

/**
 * Repartos candidatos para las órdenes francesas.
 *
 * Se generan tres familias:
 *  - completo: cada orden recibe todo su grupo (el comportamiento anterior);
 *  - equilibrado: reparto justo entre órdenes que comparten origen;
 *  - mínimo: 1 cubo por orden, el resto se queda en origen.
 *
 * Más variantes no aportan: el motor exige ≥1 por orden y todas cumplidas.
 */
export function candidateAllocations(observation) {
  const orders = observation.revealedOrders?.french ?? [];
  if (orders.length === 0) return [[]];

  // Un tiesto obliga a la agrupación elegida a mover EXACTAMENTE grupo−1
  // cubos y dejar 1 unidad en el origen. Se respeta desde la generación: el
  // motor rechaza cualquier otro reparto y el Movimiento se cancelaría.
  // `pendingDecision` no publica `origin`; se deduce de las órdenes elegibles
  // (el origen debe ser el mismo para todas). Si están en orígenes distintos,
  // cada uno genera su variante.
  const tiesto = observation.pendingDecision?.type === 'tiesto'
    ? observation.pendingDecision
    : null;
  const tiestoOrigins = new Set();
  if (tiesto) {
    const ids = tiesto.selectedOrderId ? [tiesto.selectedOrderId] : (tiesto.eligibleOrderIds ?? []);
    for (const id of ids) {
      const order = orders.find((o) => o.orderId === id);
      if (order && !order.enter) tiestoOrigins.add(order.from);
    }
  }

  const groupOf = (order) => (order.enter ? 1 : observation.board[order.from].french);
  const usable = (order) => (order.enter ? 1 : Math.max(1, groupOf(order)));

  // completo
  const complete = orders.map((order, index) => ({ order: index, cubes: usable(order) }));
  const layouts = [complete];

  // mínimo: 1 por orden (si el grupo lo permite)
  const minimal = orders.map((order, index) => ({ order: index, cubes: 1 }));
  if (minimal.some((a, i) => a.cubes <= usable(orders[i]))) layouts.push(minimal);

  // equilibrado por origen: reparte el grupo entre las órdenes que comparten
  const byOrigin = new Map();
  orders.forEach((order, index) => {
    if (order.enter) return;
    if (!byOrigin.has(order.from)) byOrigin.set(order.from, []);
    byOrigin.get(order.from).push(index);
  });
  const balanced = [...complete];
  for (const [origin, indices] of byOrigin) {
    if (indices.length < 2) continue;
    const total = Math.min(observation.board[origin].french, indices.length * 1 + 1);
    let left = total;
    for (const index of indices) {
      const share = Math.max(1, Math.floor(total / indices.length));
      const take = Math.min(share, left);
      balanced[index] = { order: index, cubes: Math.max(1, take) };
      left -= take;
    }
  }
  layouts.push(balanced);

  for (const origin of tiestoOrigins) {
    const group = observation.board[origin].french;
    const indices = orders
      .map((order, index) => ({ order, index }))
      .filter(({ order }) => !order.enter && order.from === origin)
      .map(({ index }) => index);
    if (indices.length !== 1) continue; // la carta exige una única orden
    const fixed = [...complete];
    fixed[indices[0]] = { order: indices[0], cubes: Math.max(1, group - 1) };
    layouts.push(fixed);
  }

  return layouts;
}

/**
 * Elige el reparto que deja mejor posición tras ejecutar el Movimiento.
 * Nunca muta la partida: se prueba sobre `forkGame`.
 */
export function planAllocations(session, weights = DELTA_WEIGHTS) {
  const observation = observe(session, SIDE.FRENCH);
  const orders = observation.revealedOrders?.french ?? [];
  if (orders.length === 0) return { allocations: [], value: 0, considered: 0 };

  // Con un tiesto pendiente NO se puede simular: `executeMovement` exige que
  // la agrupación esté ya elegida, y la elección valida contra las
  // asignaciones. Se aplica directamente la regla impresa de la carta
  // (mover exactamente grupo−1, dejar 1 en el origen) para esa agrupación.
  const tiesto = observation.pendingDecision?.type === 'tiesto' ? observation.pendingDecision : null;
  if (tiesto && !tiesto.selectedOrderId) {
    const ids = tiesto.eligibleOrderIds ?? [];
    const order = orders.find((o) => ids.includes(o.orderId) && !o.enter);
    if (order) {
      const group = observation.board[order.from].french;
      const allocations = orders.map((o, index) => ({
        order: index,
        cubes: o === order ? Math.max(1, group - 1) : (o.enter ? 1 : Math.max(1, observation.board[o.from].french)),
      }));
      return { allocations, value: 0, considered: 1, forcedByTiesto: true };
    }
  }

  const baseline = progressSnapshot(observation);
  let best = null;

  for (const allocations of candidateAllocations(observation)) {
    const fork = forkGame(session.game);
    try {
      fork.commitFrenchAllocations(allocations);
      fork.executeMovement();
    } catch {
      continue; // reparto imposible para el motor
    }
    if (fork.state.movementExecuted !== true) continue;
    const simulated = {
      ...observation,
      board: fork.state.board,
      contestedAreas: fork.contestedAreas(),
      victory: {
        ...observation.victory,
        frenchEliminated: fork.state.eliminated.french,
        spanishEliminated: fork.state.eliminated.spanish,
      },
    };
    const value = deltaScore(simulated, baseline, weights);
    if (!best || value > best.value) best = { allocations, value };
  }

  return best ?? { allocations: [], value: 0, considered: 0 };
}