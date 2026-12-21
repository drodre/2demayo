// ============================================================
// Previsión: usa el motor real para saber qué ocurriría.
//
// No se duplican reglas. Se clona el estado del `Game` en una instancia
// independiente (`Game.fromJSON`) y se ejecuta el mismo código del motor.
// Así cualquier corrección futura del reglamento llega gratis al bot.
//
// Toda simulación se hace sobre una COPIA: el `Game` con el que se juega
// nunca se muta salvo por las acciones que el driver decide aplicar.
// ============================================================

import { Game, AREA_IDS, SIDE, GATE_AREAS, artilleryBlocksSpanishRoute } from '../engine/index.js';

/**
 * Clona un `Game` en una instancia independiente y reproducible.
 * @param {Game} game
 * @returns {Game}
 */
export function forkGame(game) {
  const json = game.toJSON();
  const fork = Game.fromJSON(json);
  // El RNG es parte del estado observable; se replica para que el azar
  // (Colaboración) coincida con el del motor real.
  const state = typeof game.rng?.getState === 'function' ? game.rng.getState() : null;
  if (state != null) fork.rng.setState(state);
  return fork;
}

/** Cubos propios en un área según el bando. */
export function cubesOf(board, side, area) {
  return side === SIDE.FRENCH ? board[area].french : board[area].spanish;
}

/** Cubos rivales en un área según el bando. */
export function rivalCubesOf(board, side, area) {
  return side === SIDE.FRENCH ? board[area].spanish : board[area].french;
}

/** ¿El área está en contienda? */
export function isContested(board, area) {
  return board[area].french > 0 && board[area].spanish > 0;
}

/**
 * Cubos que un grupo español puede mover saliendo de `from`.
 *
 * Es una regla de orden, no de motor: sin Molina, un grupo que sale de zona
 * contestada debe dejar la mitad (redondeo hacia arriba). Se expone aquí
 * porque el motor la valida al EJECUTAR, y el bot necesita no proponer
 * paquetes que se cancelarían.
 */
export function spanishMovableFrom(board, from, { joseBlas = null, turn = null } = {}) {
  const group = board[from].spanish;
  const contested = board[from].french > 0;
  if (!contested) return group;
  const canLeaveWhole = joseBlas?.area === from && (turn == null || turn <= (joseBlas.leaveUntilTurn ?? joseBlas.expiresAfterTurn));
  if (canLeaveWhole) return group;
  return group - Math.ceil(group / 2);
}

/**
 * Ruta española bloqueada por Artillería.
 * Delega en el helper del motor (`cards.js`) para no reimplementar la regla.
 */
export function blockedByArtillery(state, from, to) {
  return artilleryBlocksSpanishRoute(state, from, to);
}

/**
 * Asignación francesa trivial: cada orden recibe todo su grupo; una entrada
 * recibe 1 cubo. Es válida siempre que las órdenes sean ejecutables.
 */
export function defaultAllocations(game, orders = game.state.orders.french) {
  return orders.map((order, index) => ({
    order: index,
    cubes: order.enter ? 1 : Math.max(1, game.state.board[order.from].french),
  }));
}

/**
 * Simula un paquete de órdenes completo (ambos bandos) y devuelve el
 * resultado, sin tocar el juego real.
 *
 * Secuencia idéntica a la del motor: startOrders → addOrder/enter →
 * startMovement → asignación → executeMovement.
 *
 * @returns {{ ok: boolean, cancelled: string[], error?: Error, game?: Game }}
 */
export function simulatePackage(game, { french = [], spanish = [], allocations = null } = {}) {
  const fork = forkGame(game);
  if (fork.state.phase !== 'orders') {
    return { ok: false, cancelled: [], error: new Error(`Fase inesperada para simular órdenes: ${fork.state.phase}`) };
  }
  try {
    // Un paquete vacío es «pasar», que el motor acepta igual.
    if (spanish.length) fork.writeOrders(SIDE.SPANISH, spanish);
    if (french.length) fork.writeOrders(SIDE.FRENCH, french);
    fork.startMovement();
    if (french.length) {
      fork.commitFrenchAllocations(allocations ?? defaultAllocations(fork));
    }
    fork.executeMovement();
    const cancelled = fork.state.log
      .filter((entry) => /se CANCELA el paquete/.test(entry.msg))
      .map((entry) => entry.msg);
    return { ok: true, cancelled, game: fork };
  } catch (error) {
    return { ok: false, cancelled: [], error };
  }
}

/**
 * Aplica bajas de Resolución sobre una copia y devuelve el delta por bando.
 * Útil para puntuar cartas de Resolución sin tocar la partida.
 */
export function simulateResolution(game) {
  const fork = forkGame(game);
  try {
    if (fork.state.phase === 'movement') fork.startResolution();
    if (fork.state.phase !== 'resolution') {
      return { ok: false, error: new Error(`Fase inesperada para Resolución: ${fork.state.phase}`) };
    }
    const before = { ...fork.state.eliminated };
    fork.resolve({ deferAdvance: true });
    const after = fork.state.eliminated;
    return {
      ok: true,
      game: fork,
      removed: {
        french: after.french - before.french,
        spanish: after.spanish - before.spanish,
      },
    };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Suma de cubos propios / rivales. */
export function totals(board, side) {
  const own = side;
  const rival = side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH;
  let ownTotal = 0;
  let rivalTotal = 0;
  for (const area of AREA_IDS) {
    ownTotal += own === SIDE.FRENCH ? board[area].french : board[area].spanish;
    rivalTotal += rival === SIDE.FRENCH ? board[area].french : board[area].spanish;
  }
  return { own: ownTotal, rival: rivalTotal };
}

/** Puertas controladas por Francia. */
export function frenchGates(board) {
  return GATE_AREAS.filter((area) => board[area].french >= 1).length;
}