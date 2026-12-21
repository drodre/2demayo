// ============================================================
// Enumeración de acciones legales.
//
// No decide: propone. Cada candidato está filtrado con las restricciones que
// el bot puede conocer desde la observación, y el motor sigue siendo quien
// valida en última instancia. Esto mantiene el espacio de búsqueda pequeño
// (decenas o pocos cientos de candidatos) sin duplicar reglas de ejecución.
// ============================================================

import { SIDE, ADJACENCY, GATE_AREAS, FRENCH_FREE_ORIGIN_AREAS, RESERVES_ENTER_TURN } from '../engine/index.js';
import { blockedByArtillery, spanishMovableFrom, isContested } from './forecast.js';

/** Puntuación provisional de un destino para un bando. */
function targetAppeal(observation, side, from, to) {
  const board = observation.board;
  const rival = side === SIDE.FRENCH ? board[to].spanish : board[to].french;
  const own = side === SIDE.FRENCH ? board[to].french : board[to].spanish;
  let appeal = 0;

  if (rival > 0) {
    // Atacar/contestar: la única forma de avanzar las condiciones de victoria.
    const strengthHere = side === SIDE.FRENCH ? board[from].french : board[from].spanish;
    appeal += 10 + rival * 2 + (strengthHere > rival ? 6 : 0);
    if (side === SIDE.SPANISH) appeal += 8; // España necesita bajas francesas
  }
  if (own === 0 && rival === 0) {
    // Consolidar una zona vacía vale poco; moverse a vacío sin objetivo es la
    // principal fuente de "oscilación" entre zonas vacías propias.
    appeal += 1;
    if (side === SIDE.FRENCH) appeal -= 2;
  }
  // Mover a una zona ya propia (sin rival) no aporta nada.
  if (own > 0 && rival === 0) appeal -= 6;
  if (GATE_AREAS.includes(to)) appeal += side === SIDE.FRENCH ? 6 : 5;
  // Abandonar una zona contestada sin necesidad es malo.
  if (isContested(board, from) && rival === 0) {
    appeal -= side === SIDE.SPANISH ? 10 : 6;
  }
  return appeal;
}

/**
 * Órdenes candidatas para un bando. No incluye las condicionadas
 * (Murat/Caballería): el Hito 2 trabaja con órdenes ordinarias.
 */
export function candidateOrders(observation) {
  const side = observation.side;
  const board = observation.board;
  const out = [];

  if (side === SIDE.FRENCH) {
    const turn = observation.turn;
    // Entradas de reservas (cuentan como orden).
    if (turn >= RESERVES_ENTER_TURN) {
      for (const gate of GATE_AREAS) {
        const g = (observation.gates ?? []).find((x) => x.area === gate);
        if ((g?.frenchReserves ?? 0) <= 0) continue;
        if (board[gate].french > 0 && board[gate].spanish === 0) continue;
        out.push({ kind: 'enter', from: null, to: gate, appeal: targetAppeal(observation, side, gate, gate) + 4 });
      }
    }
    // Salidas: un grupo francés nunca abandona una zona contestada
    // (REGLAS §8, validado además por el motor al escribir la orden).
    for (const from of observation.areas) {
      if (board[from].french < 1) continue;
      if (board[from].spanish > 0) continue; // contestada: no puede salir
      for (const to of ADJACENCY[from]) {
        // Evitar mover a una zona propia consolidada (pierde tempo).
        if (board[to].french > 0 && board[to].spanish === 0 && !GATE_AREAS.includes(to)) continue;
        const appeal = targetAppeal(observation, side, from, to);
        if (appeal <= 0) continue;
        out.push({
          kind: 'move',
          from,
          to,
          appeal: appeal + (FRENCH_FREE_ORIGIN_AREAS.includes(from) ? 3 : 0),
        });
      }
    }
    return out.sort((a, b) => b.appeal - a.appeal);
  }

  // España: grupo completo, sin dividir, saliendo con la mitad si contienda.
  // Un grupo español solo puede tener UNA orden por turno, así que de cada
  // origen se conserva únicamente el mejor destino (no se enumeran todos).
  for (const from of observation.areas) {
    const group = board[from].spanish;
    if (group < 1) continue;
    const movable = spanishMovableFrom(board, from, {
      joseBlas: observation.joseBlas ?? null,
      turn: observation.turn,
    });
    if (movable < 1) continue;
    let best = null;
    for (const to of ADJACENCY[from]) {
      if (blockedByArtillery({ board, turn: observation.turn, inPlay: observation.inPlay }, from, to)) continue;
      const appeal = targetAppeal(observation, side, from, to);
      if (appeal <= 0) continue;
      if (!best || appeal > best.appeal) best = { kind: 'move', from, to, appeal };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.appeal - a.appeal);
}

/**
 * Paquetes candidatos: combinaciones de hasta `maxOrders` órdenes sin repetir
 * origen. Devuelve los `limit` mejores por suma de atractivo.
 *
 * Mantener el paquete pequeño es deliberado: el motor cancela el paquete
 * ENTERO si una orden resulta imposible, así que más órdenes no siempre es
 * mejor. La búsqueda decide con la simulación.
 */
export function candidatePackages(observation, { maxOrders = 2, limit = 14 } = {}) {
  const orders = candidateOrders(observation);
  if (orders.length === 0) return [[]];

  const packages = [[]];
  const build = (current, startIndex) => {
    if (current.length >= maxOrders) return;
    for (let i = startIndex; i < orders.length; i++) {
      const next = orders[i];
      // Un origen (o puerta) solo puede aparecer una vez.
      const key = (o) => (o.from == null ? `enter:${o.to}` : `from:${o.from}`);
      if (current.some((o) => key(o) === key(next))) continue;
      // Destino repetido: probablemente un error, se evita.
      if (current.some((o) => o.to === next.to)) continue;
      const combo = [...current, next];
      packages.push(combo);
      build(combo, i + 1);
    }
  };
  build([], 0);

  const score = (pkg) => pkg.reduce((sum, o) => sum + o.appeal, 0);
  // Se descarta el paquete vacío si hay órdenes disponibles con atractivo.
  const ranked = packages
    .filter((pkg) => pkg.length > 0 || orders.length === 0)
    .sort((a, b) => score(b) - score(a));
  return ranked.slice(0, limit);
}

/** Convierte un paquete candidato en órdenes del motor. */
export function packageToOrders(pkg) {
  return pkg.map((o) => (o.kind === 'enter'
    ? { from: null, to: o.to, cubes: null, enter: true }
    : { from: o.from, to: o.to, cubes: null }));
}