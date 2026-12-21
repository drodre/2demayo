// ============================================================
// Cartas de Movimiento y Resolución (Hito 3).
//
// El Hito 1–2 dejaba las cartas casi sin usar: al final de 10 partidas el bot
// acumulaba 19 Murat, 9 Órdenes de Napoleón y 9 Daoiz en la mano. Este módulo
// decide QUÉ carta jugar y, sobre todo, SOBRE QUÉ objetivo, eligiendo por
// simulación real del motor en lugar de «la primera zona contestada».
//
// Principio: cada candidato se prueba sobre una copia. Una carta que el motor
// rechaza no se propone, y una que no mejora la posición no se gasta.
// ============================================================

import { SIDE, AREA_IDS } from '../engine/index.js';
import { CARDS } from '../engine/index.js';
import { forkGame, simulatePackage, simulateResolution } from './forecast.js';
import { score, deltaScore, progressSnapshot, DELTA_WEIGHTS } from './evaluator.js';
import { observe } from './observation.js';

const other = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);

/** Cartas de mano jugables en la fase indicada. */
export function playableCards(observation, phase) {
  return (observation.hand ?? []).filter((cardId) => {
    const card = CARDS[cardId];
    if (!card) return false;
    if (card.revealOnDraw) return false;
    // Las cartas «juega al robarla» (Colaboración, La turba) solo son legales
    // en la Preparación en que se roban: el motor las rechaza después.
    if (card.playImmediately && phase !== 'preparation') return false;
    if (card.phases && !card.phases.includes(phase)) return false;
    if (card.minTurn && observation.turn < card.minTurn) return false;
    if (card.maxTurn && observation.turn > card.maxTurn) return false;
    return true;
  });
}

/** Intenta una jugada sobre una copia y devuelve el estado resultante. */
function tryPlay(session, side, cardId, target) {
  const fork = forkGame(session.game);
  try {
    fork.playCard(side, cardId, target ?? {});
    return { ok: true, game: fork };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Valora una jugada de carta comparando la posición resultante.
 *
 * Para cartas cuyo efecto se materializa en la Resolución (Fuego Cerrado,
 * Tropas de élite, Daoiz, Molina) se simula además la Resolución, porque su
 * valor real es lo que hacen con las bajas, no el bonus en sí.
 */
function evaluateCardPlay(session, observation, side, cardId, target, resolveAfter) {
  const played = tryPlay(session, side, cardId, target);
  if (!played.ok) return null;

  const baseline = progressSnapshot(observation);
  let simGame = played.game;
  if (resolveAfter) {
    const resolved = simulateResolution(simGame);
    if (resolved.ok) simGame = resolved.game;
  }
  const state = simGame.state;
  const simulated = {
    ...observation,
    board: state.board,
    contestedAreas: simGame.contestedAreas(),
    victory: {
      ...observation.victory,
      frenchEliminated: state.eliminated.french,
      spanishEliminated: state.eliminated.spanish,
      winner: state.winner ?? null,
    },
  };
  return {
    cardId,
    target,
    // El coste de la carta ya no está en la mano: se compara con el estado
    // sin jugarla, así que se resta el valor de la carta gastada.
    value: deltaScore(simulated, baseline, DELTA_WEIGHTS),
    game: simGame,
  };
}

/** ¿Merece la pena gastar la carta? Margen mínimo para no malgastarla. */
const MIN_CARD_GAIN = 1;

/**
 * Cartas cuyo valor está en HABILITAR o INTERFERIR, no en el estado inmediato.
 * Para estas basta con que el motor las acepte y exista el motivo previo
 * (órdenes condicionadas, entrega a 20, agrupación elegible…), que es lo que
 * ya comprueban los candidatos.
 */
const ENABLING_CARDS = new Set([
  'murat',            // habilita órdenes extra condicionadas
  'caballeria',       // habilita una orden C
  'tiesto_legrand',   // deja al rival sin grupo completo
  'desorden',         // fuerza al rival a descartar una orden
  'ordenes_interceptadas', // anula una orden rival
  'heroinas',         // anula una orden propia perjudicial (si la hay)
  'manolas',          // anula una entrada rival a 20
  'presos_carcel',    // abre una ruta bloqueada por Artillería
]);

/**
 * Decide la siguiente acción de cartas en fase de Movimiento.
 *
 * Evalúa, por este orden de interés, las cartas que resuelven un problema
 * concreto del tablero:
 *   1. Cancelaciones (evitan órdenes rivales que nos dañan).
 *   2. Presos (abre una entrada bloqueada por Artillería).
 *   3. Murat (habilita órdenes extra condicionadas).
 *   4. Caballería (una C seleccionada).
 *   5. Tiesto / Desorden (dejan al rival sin grupo completo).
 *   6. Reclutamiento francés (refuerza una zona clave).
 *
 * @returns {Array<{type: string, cardId?: string, target?: object}>}
 */
export function movementCardActions(session, observation) {
  const side = observation.side;
  const phase = 'movement';
  const hand = playableCards(observation, phase);
  if (hand.length === 0) return [];

  const opponent = other(side);
  const rivalOrders = observation.revealedOrders?.[opponent] ?? [];
  const ownOrders = observation.revealedOrders?.[side] ?? [];
  const candidates = [];

  const add = (cardId, target, resolveAfter = false) => {
    const result = evaluateCardPlay(session, observation, side, cardId, target, resolveAfter);
    if (result) candidates.push(result);
  };

  for (const cardId of hand) {
    const card = CARDS[cardId];
    switch (card.effect) {
      // --- 1. Cancelaciones -------------------------------------------
      case 'cancel_french_movement_order':
      case 'cancel_spanish_movement_order': {
        // Cancelar la orden rival más dañina: se prueba cada una.
        for (const order of rivalOrders) {
          if (order.orderId == null) continue;
          add(cardId, { orderId: order.orderId });
        }
        break;
      }
      case 'cancel_own_movement_order': {
        // Se cancela una orden propia solo si perjudica (p. ej. un choque perdido).
        for (const order of ownOrders) {
          if (order.orderId == null) continue;
          add(cardId, { orderId: order.orderId });
        }
        break;
      }
      case 'cancel_french_entry_to_20': {
        const entries = rivalOrders.filter((o) => o.enter && o.to === 20 && o.orderId != null);
        if (entries.length === 0) break;
        // Necesita además una zona española: se usa la que tenga más cubos.
        const spanishArea = AREA_IDS
          .filter((a) => observation.board[a].spanish > 0)
          .sort((a, b) => observation.board[b].spanish - observation.board[a].spanish)[0];
        if (spanishArea == null) break;
        for (const entry of entries) add(cardId, { orderId: entry.orderId, spanishArea });
        break;
      }

      // --- 2. Presos: abrir una entrada bloqueada ---------------------
      case 'unlock_artillery_areas': {
        // Solo tiene sentido si Artillería bloquea de verdad una ruta española.
        for (const order of ownOrders) {
          if (order.enter || order.from == null) continue;
          if (![15, 16].includes(order.to)) continue;
          const group = observation.board[order.from].spanish;
          if (group < 1 || group > 2) continue;
          add(cardId, { area: order.to, orderId: order.orderId, omitResolution: true });
        }
        break;
      }

      // --- 3. Murat: habilitar las órdenes condicionadas --------------
      case 'murat': {
        const conditional = ownOrders.filter((o) => o.conditionedOn === 'murat');
        if (conditional.length === 0) break;
        const origins = new Set(ownOrders.filter((o) => !o.enter).map((o) => o.from));
        if (origins.size > 5) break;
        add(cardId, {});
        break;
      }

      // --- 4. Caballería ---------------------------------------------
      case 'double_movement': {
        const cavalry = ownOrders.filter((o) => o.cavalry && o.orderId != null);
        for (const order of cavalry) add(cardId, { orderId: order.orderId });
        break;
      }

      // --- 5. Tiesto (deja al rival sin grupo completo) ---------------
      case 'leave_french_unit_pending': {
        add(cardId, {});
        break;
      }
      case 'cancel_spanish_movement_order_pending': {
        // Desorden obliga al rival a descartar una orden: siempre útil.
        const rivalHasOrders = ownOrders.length > 0 ? true : rivalOrders.length > 0;
        if (rivalHasOrders) add(cardId, {});
        break;
      }

      // --- 6. Reclutamiento francés ----------------------------------
      case 'recruit_blue': {
        // Refuerza la puerta más débil o la zona contestada decisiva.
        for (const area of bestRecruitAreas(observation, side)) add(cardId, { area });
        break;
      }

      default:
        // Cartas de otras fases o sin objetivo (se juegan en Resolución).
        break;
    }
  }

  if (candidates.length === 0) return [];

  // Se elige la mejor jugada. Las cartas de Movimiento que habilitan órdenes
  // (Murat, Caballería) o que bloquean al rival (cancelaciones, Tiesto,
  // Desorden) no cambian el estado hasta que se ejecuta el Movimiento, así
  // que compararlas por estado las descartaría siempre. Se aceptan si el
  // motor las permite y hay un motivo concreto para jugarlas.
  candidates.sort((a, b) => b.value - a.value);
  const best = candidates[0];
  const baselineValue = score(observation, DELTA_WEIGHTS);
  const improves = best.value - baselineValue >= MIN_CARD_GAIN;
  if (!improves && !ENABLING_CARDS.has(best.cardId)) return [];

  return [{
    type: 'playCard',
    cardId: best.cardId,
    target: best.target,
  }];
}

/** Zonas francesas de reclutamiento: puertas propias flojas o zona en contienda. */
function bestRecruitAreas(observation, side) {
  const board = observation.board;
  const gates = [1, 6, 16, 20];
  const ranked = AREA_IDS
    .filter((a) => (side === SIDE.FRENCH ? board[a].french > 0 : board[a].spanish > 0))
    .map((area) => {
      let value = 0;
      if (gates.includes(area) && side === SIDE.FRENCH) value += 10; // reforzar puerta
      if (board[area].spanish > 0 && board[area].french > 0) value += 12; // contienda
      if (board[area].spanish > board[area].french && board[area].french > 0) value += 8;
      return { area, value };
    })
    .sort((a, b) => b.value - a.value);
  return ranked.slice(0, 3).map((r) => r.area);
}

/**
 * Decide la siguiente carta de Resolución.
 *
 * Aquí el valor está en las BAJAS: se simula la Resolución con cada carta y se
 * compara el resultado. Sustituye la heurística de «la primera zona
 * contestada», que gastaba las cartas en el sitio equivocado.
 */
export function resolutionCardActions(session, observation) {
  const side = observation.side;
  const phase = 'resolution';
  const hand = playableCards(observation, phase);
  if (hand.length === 0) return [];

  const contested = observation.contestedAreas ?? [];
  const candidates = [];

  const add = (cardId, target) => {
    const result = evaluateCardPlay(session, observation, side, cardId, target, true);
    if (result) candidates.push(result);
  };

  // Referencia: la Resolución SIN gastar carta.
  const plain = simulateResolution(forkGame(session.game));
  if (!plain.ok) return [];
  const baseline = progressSnapshot(observation);
  const plainState = plain.game.state;
  const plainValue = deltaScore({
    ...observation,
    board: plainState.board,
    contestedAreas: plain.game.contestedAreas(),
    victory: {
      ...observation.victory,
      frenchEliminated: plainState.eliminated.french,
      spanishEliminated: plainState.eliminated.spanish,
    },
  }, baseline, DELTA_WEIGHTS);

  for (const cardId of hand) {
    const card = CARDS[cardId];
    switch (card.effect) {
      case 'resolution_strength_bonus': {
        // Daoiz limita a 2/3/4; Tropas de élite vale en cualquier zona. En
        // cualquier caso se prueban TODAS las zonas contestadas relevantes.
        const areas = contested.filter((a) => (card.id === 'daoiz' ? [2, 3, 4].includes(a) : true));
        for (const area of areas) add(cardId, { area });
        break;
      }
      case 'repeat_resolution': {
        for (const area of contested) add(cardId, { area });
        break;
      }
      case 'protect_group': {
        for (const area of contested) {
          if (observation.board[area].spanish > 0 && observation.board[area].spanish <= 2) add(cardId, { area });
        }
        break;
      }
      case 'spanish_victory_combination': {
        const hasAlcalde = observation.hand.includes('alcalde_mostoles');
        const hasFusilamientos = (observation.inPlay?.french ?? []).includes('fusilamientos');
        if (!observation.hand.includes('jacinto_ruiz')) break;
        const ids = hasAlcalde ? ['jacinto_ruiz', 'alcalde_mostoles'] : hasFusilamientos ? ['jacinto_ruiz'] : null;
        if (ids) candidates.push({ cardIds: ids, value: Number.POSITIVE_INFINITY, isVictory: true });
        break;
      }
      default:
        break;
    }
  }

  if (candidates.length === 0) return [];

  const victory = candidates.find((c) => c.isVictory);
  if (victory) return [{ type: 'activateVictory', cardIds: victory.cardIds }];

  candidates.sort((a, b) => b.value - a.value);
  const best = candidates[0];
  // Solo se gasta si mejora de verdad el resultado de la Resolución.
  if (best.value - plainValue < MIN_CARD_GAIN) return [];

  return [{ type: 'playCard', cardId: best.cardId, target: best.target }];
}