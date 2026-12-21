// ============================================================
// Política "search": bot con búsqueda en la fase de Órdenes.
//
// Reutiliza la política scripted para las fases administrativas
// (Preparación, Movimiento, Resolución) —que el Hito 3 mejorará— y sustituye
// la elección de órdenes por el planificador con simulación real.
// ============================================================

import { ACTION, action } from '../actions.js';
import { PHASE } from '../../engine/index.js';
import { scriptedPolicy } from './scripted.js';
import { planOrders } from '../planner.js';
import { DELTA_WEIGHTS } from '../evaluator.js';

export function searchPolicy({
  seed = 1, limit = 14, depth = 2, budgetMs = undefined, weights = DELTA_WEIGHTS,
  base = null,
} = {}) {
  const fallback = base ?? scriptedPolicy({ seed });

  return {
    id: 'search',
    // El veto de la política base se conserva para la recuperación bilateral.
    veto: (turn, order) => fallback.veto?.(turn, order),
    vetoedOrders: (turn) => fallback.vetoedOrders?.(turn) ?? [],
    decide(observation, context = {}) {
      if (observation.phase !== PHASE.ORDERS) return fallback.decide(observation);
      if (observation.ownConfirmed) return null;
      const session = context.session;
      if (!session) {
        // Sin acceso a la sesión no se puede simular: se delega.
        return fallback.decide(observation);
      }

      // España no puede dividir grupos: se limita la búsqueda a un solo
      // origen para no generar paquetes que el motor rechazaría al escribir.
      const maxOrders = observation.side === 'spanish' ? 1 : 2;
      const plan = planOrders(session, {
        side: observation.side, limit, maxOrders, depth, weights,
        ...(budgetMs != null ? { budgetMs } : {}),
      });

      if (plan.orders.length === 0) {
        // No mejora sobre pasar: se confirma lo escrito o se pasa.
        if ((observation.ownDraft ?? []).length > 0) return action(ACTION.CONFIRM);
        return action(ACTION.PASS);
      }
      const actions = plan.orders.map((o) => (o.enter
        ? action(ACTION.ADD_DRAFT, { from: null, to: o.to })
        : action(ACTION.ADD_DRAFT, { from: o.from, to: o.to, cubes: o.cubes ?? null })));
      actions.push(action(ACTION.CONFIRM));
      return actions;
    },
  };
}