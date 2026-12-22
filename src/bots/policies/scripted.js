// ============================================================
// Políticas "scripted": deterministas, legibles y sin búsqueda.
//
// Sirven de ORÁCULO (Hito 1): fijan un comportamiento razonable y
// reproducible contra el que medir la heurística del Hito 2. No buscan ser
// óptimas; buscan ser correctas, explicables y estables por semilla.
//
// Toda decisión se toma con la `Observation` (datos de mesa), nunca leyendo
// el `Game`. Las acciones se devuelven como datos y el driver las aplica.
// ============================================================

import { ACTION, action } from '../actions.js';
import { MOVEMENT_UNCERTAIN, RESOLUTION_STATE } from '../observation.js';
import {
  ADJACENCY, SIDE, PHASE, CARDS, GATE_AREAS, RESERVES_ENTER_TURN,
} from '../../engine/index.js';
import {
  isContested, spanishMovableFrom, blockedByArtillery, frenchGates,
} from '../forecast.js';

/** PRNG pequeño y determinista, independiente del motor. */
function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Semilla estable para una decisión concreta (reproducible entre partidas). */
export function decisionSeed(observation, salt = 0) {
  const key = `${observation.side}|${observation.turn}|${observation.phase}|${salt}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const other = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);

// ------------------------------------------------------------
// Parte común: preparación y decisiones administrativas
// ------------------------------------------------------------

/**
 * Prepara las acciones de Preparación de un bando.
 * Orden: carta inicial (Francia) → inmediatas → robo → denegación → confirmación.
 */
function preparationActions(observation) {
  const out = [];
  const p = observation.preparation;

  if (!p.startingCardsDone) {
    if (observation.side === SIDE.FRENCH) {
      out.push(action(ACTION.START_CARD, { cardId: 'artilleria' }));
    }
    return out;
  }
  if (!p.startingCardsAcknowledged) {
    out.push(action(ACTION.ACK_START_CARD));
    return out;
  }

  // Cartas inmediatas: son obligatorias y bloquean cualquier otra decisión.
  for (const cardId of observation.hand) {
    if (CARDS[cardId]?.playImmediately) {
      out.push(action(ACTION.PLAY_CARD, { cardId }));
    }
  }
  if (out.length) return out;

  // Reclutamiento de Preparación con objetivo elegido por la política.
  const recruit = (cardId, targets) => {
    const card = CARDS[cardId];
    if (!card || !observation.hand.includes(cardId)) return null;
    if (card.minTurn && observation.turn < card.minTurn) return null;
    if (card.maxTurn && observation.turn > card.maxTurn) return null;
    return { cardId, targets };
  };
  const velarde = recruit('velarde', [2, 3, 4]);
  if (velarde) {
    const area = bestSpanishRecruitArea(observation, velarde.targets);
    if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: velarde.cardId, target: { area } }));
  }
  const soldados = recruit('soldados_cuarteles', null);
  if (soldados) {
    const area = bestSpanishRecruitArea(observation, null);
    if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: soldados.cardId, target: { area } }));
  }

  // Robo: primero denegar si compensa, luego robar.
  if (!p.acknowledged) {
    if (p.canDenyDraw && shouldDenyDraw(observation)) {
      out.push(action(ACTION.DENY_DRAW));
    }
    if (!p.drawn && !p.drawDenied) out.push(action(ACTION.DRAW));
    if (out.length) return out;
    out.push(action(ACTION.ACK_PREPARATION));
  }
  return out;
}

/**
 * Área de reclutamiento español: refuerza la zona propia más amenazada.
 * Con `targets`, solo esas; sin `targets`, cualquiera con grupo español.
 */
function bestSpanishRecruitArea(observation, targets) {
  const board = observation.board;
  const candidates = observation.areas.filter((area) => {
    if (targets && !targets.includes(area)) return false;
    return board[area].spanish > 0;
  });
  if (!candidates.length) return null;
  // Preferimos contienda donde perdemos por poco, luego puertas.
  const ranked = [...candidates].sort((a, b) => threatScore(board, b) - threatScore(board, a));
  return ranked[0];
}

/** Amenaza sobre una zona española: rival presente y pocos defensores. */
function threatScore(board, area) {
  const own = board[area].spanish;
  const rival = board[area].french;
  const contested = own > 0 && rival > 0;
  const gate = GATE_AREAS.includes(area) ? 3 : 0;
  if (!contested) return gate;
  return 10 + rival - own + gate;
}

/**
 * Denegar el robo rival: Francia usa la denegación para frenar a España
 * (sus cartas son su principal vía de victoria). España la usa si Francia
 * acumula amenaza de puertas. La regla exacta (≥3 cartas menos) la valida el
 * motor: aquí solo se decide la intención.
 */
function shouldDenyDraw(observation) {
  const gates = frenchGates(observation.board);
  if (observation.side === SIDE.SPANISH) {
    // Denegar cuando Francia ya domina puertas y queda poco tiempo.
    return gates >= 2 && observation.turn >= 6;
  }
  // Francia deniega pronto: las cartas españolas son la principal amenaza.
  return observation.turn <= 4;
}

// ------------------------------------------------------------
// Órdenes
// ------------------------------------------------------------

const SPANISH_PRIORITY_TARGETS = [14, 15, 9, 12, 10, 17, 18, 20, 16];

function spanishOrderActions(observation) {
  const board = observation.board;
  const actions = [];
  // Orígenes ya presentes en el borrador: el paquete se construye de forma
  // incremental entre llamadas, así que no se repiten.
  const used = new Set((observation.ownDraft ?? []).map((o) => o.from));

  for (const from of observation.areas) {
    const group = board[from].spanish;
    if (group < 1 || used.has(from)) continue;
    const movable = spanishMovableFrom(board, from, {
      joseBlas: observation.joseBlas ?? null,
      turn: observation.turn,
    });
    if (movable < 1) continue;

    const targets = ADJACENCY[from]
      .filter((to) => !blockedByArtillery({ ...fakeState(observation), board }, from, to))
      .sort((a, b) => targetScore(board, from, b) - targetScore(board, from, a));

    const chosen = targets[0];
    if (chosen == null) continue;
    if (targetScore(board, from, chosen) <= 0) continue;

    actions.push(action(ACTION.ADD_DRAFT, { from, to: chosen }));
    used.add(from);
    // Solo un grupo por origen: los españoles no se dividen sin La turba.
  }
  return actions;
}

function targetScore(board, from, to) {
  const rivalThere = board[to].french;
  const ownThere = board[to].spanish;
  // Entrar donde hay rival da iniciativa si ganamos; ocupar vacío no da nada.
  let score = 0;
  if (rivalThere === 0 && ownThere === 0) score += 1;          // crear presión
  if (rivalThere > 0) score += 6 + (ownThere > 0 ? 2 : 0);      // choque/contienda
  if (GATE_AREAS.includes(to)) score += 4;                       // disputar puerta
  const idx = SPANISH_PRIORITY_TARGETS.indexOf(to);
  if (idx !== -1) score += (SPANISH_PRIORITY_TARGETS.length - idx) / 4;
  // Evitar abandonar una zona contestada sin necesidad.
  if (isContested(board, from) && rivalThere === 0) score -= 8;
  return score;
}

function frenchOrderActions(observation) {
  const board = observation.board;
  const actions = [];
  const freeOrigin = (area) => [14, 15, 16].includes(area);
  // Borrador ya escrito (el paquete se construye incrementalmente): ni se
  // repiten órdenes ni se ignoran las que ya consumen cupo.
  const draft = observation.ownDraft ?? [];
  const usedOrigins = new Set(draft.filter((o) => !o.enter).map((o) => o.from));
  const usedGates = new Set(draft.filter((o) => o.enter).map((o) => o.to));
  let counted = draft.filter((o) => o.enter || !freeOrigin(o.from)).length;

  // 1) Entradas de reservas: refuerzan puertas flojas y cuentan como orden.
  if (observation.turn >= RESERVES_ENTER_TURN) {
    for (const gate of GATE_AREAS) {
      if (counted >= 2) break;
      if (usedGates.has(gate)) continue;
      const gateState = observation.gates.find((g) => g.area === gate);
      if (gateState?.controlledByFrench && board[gate].spanish === 0) continue;
      if ((gateState?.frenchReserves ?? 0) <= 0) continue;
      // Entrar a una puerta sin defender no aporta: ya está bajo control.
      if (board[gate].french > 0 && board[gate].spanish === 0) continue;
      actions.push(action(ACTION.ADD_DRAFT, { from: null, to: gate }));
      counted += 1;
    }
  }

  // 2) Salidas francesas: nunca desde zona contestada; prioridad a 14/15/16
  //    (no consumen cupo del límite de dos).
  const origins = observation.areas
    .filter((area) => board[area].french > 0 && board[area].spanish === 0 && !usedOrigins.has(area))
    .sort((a, b) => frenchOriginScore(board, b) - frenchOriginScore(board, a));

  for (const from of origins) {
    const isFree = freeOrigin(from);
    if (!isFree && counted >= 2) continue;
    const targets = ADJACENCY[from]
      .filter((to) => !(board[to].french > 0 && board[to].spanish === 0 && !GATE_AREAS.includes(to)))
      .sort((a, b) => frenchTargetScore(board, from, b) - frenchTargetScore(board, from, a));
    const to = targets[0];
    if (to == null) continue;
    if (frenchTargetScore(board, from, to) <= 0) continue;
    actions.push(action(ACTION.ADD_DRAFT, { from, to }));
    if (!isFree) counted += 1;
  }
  return actions;
}

function frenchOriginScore(board, area) {
  let score = 0;
  if ([14, 15, 16].includes(area)) score += 10; // salen gratis del cupo
  score += board[area].french;
  return score;
}

function frenchTargetScore(board, from, to) {
  let score = 0;
  if (board[to].spanish > 0) {
    // Atacar es la vía francesa a la victoria: primero hay que eliminar a
    // todos los españoles; ocupar puertas vacías no acerca ese objetivo.
    score += 14 + board[to].spanish;
  }
  if (GATE_AREAS.includes(to) && board[to].spanish === 0) score += 4; // ocupar puerta libre
  if (board[to].french > 0) score += 1;                               // consolidar
  if ([14, 15, 16].includes(to)) score += 2;
  if (isContested(board, to) && board[to].french === 0) score += 2;
  return score;
}

function movementActions(observation) {
  const out = [];
  const mv = observation.movement;

  // Decisión pendiente PRIMERO: puede aparecer después de que este bando ya
  // confirmara su ventana (España juega Tiesto y obliga a Francia a elegir).
  // Si la elección es del rival, este bando espera.
  const pending = observation.pendingDecision;
  if (pending && !pending.selectedOrderId) {
    if (pending.actor !== observation.side) return null;
    const orderId = choosePendingOrder(observation, pending);
    // Un tiesto valida la elección CONTRA las asignaciones: primero hay que
    // fijar el reparto grupo−1 y después elegir la agrupación.
    if (pending.type === 'tiesto' && observation.side === SIDE.FRENCH) {
      const allocations = frenchAllocations(observation);
      if (allocations.length) out.push(action(ACTION.ALLOCATE, { allocations }));
    }
    if (orderId) out.push(action(ACTION.CHOOSE_PENDING, { orderId }));
    return out;
  }

  // Ventana ya cerrada por este bando: no hay nada más que decidir. Sin esta
  // guarda, Francia reenviaría sus asignaciones indefinidamente e impediría
  // que España confirmara.
  if (mv.confirmed) return null;
  if (pending && pending.actor === observation.side && pending.selectedOrderId) {
    // Tiesto ya elegido: solo falta la asignación coherente (la calcula Francia).
  }

  // Francia fija sus asignaciones inmediatamente antes de confirmar; la
  // asignación y la confirmación viajan juntas para no dejar el paquete a
  // medio cumplir.
  if (mv.state === MOVEMENT_UNCERTAIN) {
    if (observation.side === SIDE.FRENCH) {
      const allocations = frenchAllocations(observation);
      if (allocations.length) out.push(action(ACTION.ALLOCATE, { allocations }));
    }
    out.push(action(ACTION.CONFIRM_MOVEMENT));
  }
  return out;
}

/** Elección de un grupo con pocos cubos para Un tiesto / Desorden. */
function choosePendingOrder(observation, pending) {
  if (!Array.isArray(pending.eligibleOrderIds) || pending.eligibleOrderIds.length === 0) return null;
  const orders = observation.revealedOrders?.french ?? [];
  // Francia deja 1 unidad en el origen: elige el grupo más pequeño no crítico.
  const byId = new Map(orders.map((o) => [o.orderId, o]));
  const ranked = [...pending.eligibleOrderIds].sort((a, b) => {
    const oa = byId.get(a);
    const ob = byId.get(b);
    const sa = oa ? observation.board[oa.from].french : 9;
    const sb = ob ? observation.board[ob.from].french : 9;
    return sa - sb;
  });
  return ranked[0] ?? null;
}

/**
 * Asignación francesa: todo el grupo a cada orden; las entradas 1 cubo.
 * Es la misma política trivial del previsor y evita paquetes imposibles.
 */
function frenchAllocations(observation) {
  const orders = observation.revealedOrders?.french ?? [];
  // Con un tiesto pendiente la agrupación elegida debe mover exactamente
  // grupo−1 y dejar 1 unidad en el origen. Sin esto, la asignación por defecto
  // (grupo completo) es rechazada por el motor.
  const pending = observation.pendingDecision?.type === 'tiesto' ? observation.pendingDecision : null;
  let tiestoOrder = null;
  if (pending && !pending.selectedOrderId) {
    const ids = pending.eligibleOrderIds ?? [];
    // La carta exige una agrupación con UNA sola orden (no se puede dividir).
    // Entre las elegibles se toma la que cumpla esa condición; si ninguna,
    // se usa la primera para no dejar la ventana sin asignar.
    const byId = new Map(orders.map((o) => [o.orderId, o]));
    const eligible = ids.map((id) => byId.get(id)).filter((o) => o && !o.enter);
    tiestoOrder = eligible.find((o) => orders.filter((x) => x.from === o.from).length === 1) ?? eligible[0] ?? null;
  }
  return orders.map((order, index) => {
    if (tiestoOrder && order === tiestoOrder) {
      const group = observation.board[order.from].french;
      return { order: index, cubes: Math.max(1, group - 1) };
    }
    return {
      order: index,
      cubes: order.enter ? 1 : Math.max(1, observation.board[order.from].french),
    };
  });
}

function resolutionActions(observation) {
  const out = [];
  const res = observation.resolution;
  if (res.state !== RESOLUTION_STATE.AWAITING_CARDS) {
    if (res.state === RESOLUTION_STATE.APPLIED && !res.physicalAcknowledged) {
      out.push(action(ACTION.ACK_PHYSICAL_RESOLUTION));
    }
    return out;
  }

  // Cartas de Resolución: solo cuando aportan algo a una contienda real.
  const contested = observation.contestedAreas ?? [];
  if (contested.length) {
    if (observation.side === SIDE.SPANISH && observation.hand.includes('daoiz')) {
      const area = [2, 3, 4].find((a) => contested.includes(a));
      if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: 'daoiz', target: { area } }));
    }
    if (observation.side === SIDE.FRENCH && observation.hand.includes('tropas_elite')) {
      const area = contested.find((a) => observation.board[a].french > 0);
      if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: 'tropas_elite', target: { area } }));
    }
    if (observation.side === SIDE.FRENCH && observation.hand.includes('fuego_cerrado')) {
      const area = contested.find((a) => observation.board[a].french > 0);
      if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: 'fuego_cerrado', target: { area } }));
    }
    if (observation.side === SIDE.SPANISH && observation.hand.includes('jose_blas_molina')) {
      const area = contested.find((a) => observation.board[a].spanish > 0 && observation.board[a].spanish <= 2);
      if (area != null) out.push(action(ACTION.PLAY_CARD, { cardId: 'jose_blas_molina', target: { area } }));
    }
  }
  if (out.length) return out;

  if (!res.confirmed) out.push(action(ACTION.CONFIRM_RESOLUTION));
  return out;
}

/** Estado mínimo compatible con los helpers del motor que solo miran `board`. */
function fakeState(observation) {
  return { board: observation.board, turn: observation.turn, inPlay: observation.inPlay ?? { french: [] } };
}

// ------------------------------------------------------------
// Política completa
// ------------------------------------------------------------

/**
 * Crea una política scripted para un bando.
 * @param {{seed?: number}} [options]
 */
export function scriptedPolicy({ seed = 1 } = {}) {
  const rng = makeRng(seed);
  // Órdenes francesas vetadas por turno: si un paquete se canceló, la mesa
  // recupera el estado y conviene no volver a proponer la misma orden.
  const vetoed = new Map(); // turno → Set<`from>to`>

  const vetoKey = (o) => (o.from == null ? `enter>${o.to}` : `${o.from}>${o.to}`);
  const vetoedFor = (turn) => {
    if (!vetoed.has(turn)) vetoed.set(turn, new Set());
    return vetoed.get(turn);
  };

  return {
    id: 'scripted',
    /** Marca una orden como poco fiable tras un rechazo del motor. */
    veto(turn, order) {
      vetoedFor(turn).add(vetoKey(order));
    },
    /** Estado observable útil para depurar una partida. */
    vetoedOrders(turn) {
      return [...vetoedFor(turn)];
    },
    decide(observation) {
      const decision = scriptedDecision(observation, vetoedFor, vetoKey);
      // Una lista vacía significa «no actúo»: se normaliza a null para que el
      // driver no la confunda con una decisión sin acciones.
      if (Array.isArray(decision) && decision.length === 0) return null;
      return decision;
    },
    /** El bot no necesita azar propio por ahora; se conserva para el Hito 4. */
    rng,
  };
}

/** Cuerpo de decisión, separado del objeto de política para poder reutilizarlo. */
function scriptedDecision(observation, vetoedFor, vetoKey) {
  switch (observation.phase) {
    case PHASE.PREPARATION:
      return preparationActions(observation);
    case PHASE.ORDERS: {
      if (observation.ownConfirmed) return null;
      const banned = vetoedFor(observation.turn);
      const filterBanned = (list) => list.filter((a) => !banned.has(vetoKey(a)));
      const ownDraft = observation.ownDraft ?? [];
      const hasVetoed = banned.size > 0 && ownDraft.some((o) => banned.has(vetoKey(o)));

      // Tras una corrección bilateral el borrador vuelve con las órdenes del
      // intento rechazado. Se retiran las vetadas y se reconstruye el paquete,
      // en lugar de confirmar algo que volvería a fallar.
      const removals = [];
      if (hasVetoed) {
        ownDraft.forEach((order, index) => {
          if (banned.has(vetoKey(order))) removals.push(action(ACTION.REMOVE_DRAFT, { index }));
        });
        removals.reverse();
      }

      // La propuesta se calcula sobre un borrador sin las vetadas.
      const survivingDraft = ownDraft.filter((o) => !banned.has(vetoKey(o)));
      const basis = { ...observation, ownDraft: survivingDraft };
      const raw = observation.side === SIDE.SPANISH
        ? spanishOrderActions(basis)
        : frenchOrderActions(basis);
      const orders = [...removals, ...filterBanned(raw)];
      if (orders.length) return orders;
      // Confirmar solo cuando el borrador ya está completo: pasar vacía el
      // paquete, así que nunca debe pisar órdenes ya escritas.
      if (ownDraft.length > 0) return action(ACTION.CONFIRM);
      return action(ACTION.PASS);
    }
    case PHASE.MOVEMENT:
      return movementActions(observation);
    case PHASE.RESOLUTION:
      return resolutionActions(observation);
    default:
      return null;
  }
}

export { other as otherSide };
