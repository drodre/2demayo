// ============================================================
// Política "smart" (Hito 3).
//
// Combina lo construido hasta ahora:
//   - Órdenes: planificador con delta + profundidad 2 (Hito 2b).
//   - Movimiento: cartas con objetivo simulado + asignación elegida.
//   - Resolución: cartas elegidas por su efecto en las bajas.
//   - Preparación: heurística scripted (no cambia su valor).
//
// La heurística `scripted` sigue siendo el respaldo de todo lo no cubierto,
// de forma que un fallo de simulación nunca deja al bot sin decisión.
// ============================================================

import { ACTION, action } from '../actions.js';
import { PHASE } from '../../engine/index.js';
import { scriptedPolicy } from './scripted.js';
import { planOrders } from '../planner.js';
import { movementCardActions, resolutionCardActions } from '../cards.js';
import { planAllocations } from '../allocations.js';
import { DELTA_WEIGHTS } from '../evaluator.js';

/** Traduce una acción de `cards.js` a la acción semántica del driver. */
function toAction(decision) {
  if (!decision) return null;
  if (decision.type === 'playCard') {
    return action(ACTION.PLAY_CARD, { cardId: decision.cardId, target: decision.target ?? {} });
  }
  if (decision.type === 'activateVictory') {
    return action(ACTION.ACTIVATE_VICTORY, { cardIds: decision.cardIds });
  }
  return null;
}

export function smartPolicy({
  seed = 1,
  depth = 2,
  budgetMs = undefined,
  weights = DELTA_WEIGHTS,
  base = null,
} = {}) {
  const fallback = base ?? scriptedPolicy({ seed });

  return {
    id: 'smart',
    veto: (turn, order) => fallback.veto?.(turn, order),
    vetoedOrders: (turn) => fallback.vetoedOrders?.(turn) ?? [],

    decide(observation, context = {}) {
      const session = context.session;
      // Sin sesión no se puede simular: se delega por completo.
      if (!session) return fallback.decide(observation, context);

      switch (observation.phase) {
        case PHASE.PREPARATION:
          return fallback.decide(observation, context);

        case PHASE.ORDERS:
          return ordersDecision(observation, session, { depth, budgetMs, weights })
            ?? fallback.decide(observation, context);

        case PHASE.MOVEMENT:
          return movementDecision(observation, session, { weights }, fallback, context);

        case PHASE.RESOLUTION:
          return resolutionDecision(observation, session, fallback, context);

        default:
          return fallback.decide(observation, context);
      }
    },
  };
}

// ------------------------------------------------------------
// Órdenes
// ------------------------------------------------------------
function ordersDecision(observation, session, { depth, budgetMs, weights }) {
  if (observation.ownConfirmed) return null;
  // Tras una corrección bilateral el borrador vuelve con las órdenes del
  // intento rechazado. Hay que RETIRARLAS antes de proponer otras, o el cupo
  // francés y la regla de no dividir chocan con las ya presentes.
  const existing = observation.ownDraft ?? [];
  if (existing.length > 0) {
    const removals = existing.map((_, index) => action(ACTION.REMOVE_DRAFT, { index })).reverse();
    return [...removals, ...proposeOrders(observation, session, { depth, budgetMs, weights })];
  }
  return proposeOrders(observation, session, { depth, budgetMs, weights });
}

function proposeOrders(observation, session, { depth, budgetMs, weights }) {
  const maxOrders = observation.side === 'spanish' ? 1 : 2;
  const plan = planOrders(session, {
    side: observation.side,
    maxOrders,
    depth,
    weights,
    ...(budgetMs != null ? { budgetMs } : {}),
  });
  if (plan.orders.length === 0) {
    return (observation.ownDraft ?? []).length > 0 ? action(ACTION.CONFIRM) : action(ACTION.PASS);
  }
  const actions = plan.orders.map((o) => (o.enter
    ? action(ACTION.ADD_DRAFT, { from: null, to: o.to })
    : action(ACTION.ADD_DRAFT, { from: o.from, to: o.to, cubes: o.cubes ?? null })));
  actions.push(action(ACTION.CONFIRM));
  return actions;
}

// ------------------------------------------------------------
// Movimiento
// ------------------------------------------------------------
function movementDecision(observation, session, { weights }, fallback, context) {
  const mv = observation.movement;

  // 1) Decisión pendiente PRIMERO. Puede aparecer después de que este bando ya
  //    confirmara su ventana (p. ej. España juega Tiesto y obliga a Francia a
  //    elegir), así que la guarda de `confirmed` va DESPUÉS. Si la elección es
  //    del rival, este bando debe esperar: la sesión rechaza cualquier otra
  //    acción mientras hay una elección pendiente.
  const pending = observation.pendingDecision;
  if (pending && !pending.selectedOrderId) {
    if (pending.actor === observation.side) {
      // Un tiesto valida la elección CONTRA las asignaciones ya fijadas, así
      // que primero se asignan los cubos de todas las órdenes y después se
      // elige la agrupación. Para Desorden basta con elegir la orden.
      if (pending.type === 'tiesto' && observation.side === 'french') {
        const plan = planAllocations(session, weights);
        const actions = [];
        if (plan.allocations.length > 0) {
          actions.push(action(ACTION.ALLOCATE, { allocations: plan.allocations }));
        }
        const orderId = pending.eligibleOrderIds?.[0];
        if (orderId) actions.push(action(ACTION.CHOOSE_PENDING, { orderId }));
        if (actions.length > 0) return actions;
      }
      return fallback.decide(observation, context);
    }
    return null;
  }

  if (mv.confirmed) return null;

  // 2) ¿Ventana de cartas abierta? Solo si el Movimiento aún no se ejecutó.
  if (mv.state !== 'executed') {
    const [card] = movementCardActions(session, observation);
    const playCard = toAction(card) ?? (card ? card : null);
    if (playCard) return [playCard];
  }

  // 3) Asignación francesa elegida por simulación + confirmación.
  if (mv.state === 'awaiting_cards_or_executed' || mv.state === 'awaiting_cards') {
    const actions = [];
    if (observation.side === 'french') {
      const plan = planAllocations(session, weights);
      if (plan.allocations.length > 0) {
        actions.push(action(ACTION.ALLOCATE, { allocations: plan.allocations }));
      }
    }
    actions.push(action(ACTION.CONFIRM_MOVEMENT));
    return actions;
  }
  return null;
}

// ------------------------------------------------------------
// Resolución
// ------------------------------------------------------------
function resolutionDecision(observation, session, fallback, context) {
  const res = observation.resolution;
  if (res.state === 'applied') {
    return res.physicalAcknowledged ? null : action(ACTION.ACK_PHYSICAL_RESOLUTION);
  }
  if (res.confirmed) return null;

  const [card] = resolutionCardActions(session, observation);
  const play = toAction(card);
  if (play) return [play];

  return action(ACTION.CONFIRM_RESOLUTION);
}