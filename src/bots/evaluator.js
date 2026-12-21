// ============================================================
// Evaluador: convierte una observación en un valor escalar.
//
// `score(observation) > 0` favorece al bando que observa; el signo es siempre
// relativo a `observation.side`. Los componentes están separados y comentados
// para que se pueda discutir y ajustar cada peso por separado.
//
// Cautela de reglamento: la fórmula de bajas del motor
// (`min(floor(fuerte/débil), cubos del débil)`) está marcada como HIPÓTESIS en
// DEVELOPMENT.md §3. El evaluador la usa como ESTIMACIÓN de riesgo, nunca como
// certeza, y los pesos se mantienen conservadores.
// ============================================================

import { SIDE, GATE_AREAS, MAX_TURN, AREA_IDS, ADJACENCY, CARDS } from '../engine/index.js';
import { frenchGates, totals } from './forecast.js';

/**
 * Pesos del evaluador. Cada uno está justificado por una condición real del
 * reglamento; cambiarlos es la vía para crear "personalidades" (Hito 4).
 */
export const DEFAULT_WEIGHTS = Object.freeze({
  // Victoria inmediata / segura: domina cualquier otra consideración.
  winNow: 1_000_000,
  winNextTurn: 50_000,

  // Condición francesa explícita (REGLAS §8): perder el bando francés.
  frenchLossPerCubeOver: 12_000,   // cada baja por encima de threshold−1
  gateUnoccupied: 900,             // puerta sin cubo francés, escalado por turno

  // Condición española: sobrevivir y hacer bajas francesas.
  spanishCubeEach: 45,
  frenchCubeEliminated: 260,
  spanishCubeEliminatedValue: 420,   // baja española: progreso directo a la victoria FR
  isolationPenalty: 150,             // cubos solos en zona española
  frenchReach: 90,                   // cubos franceses adyacentes a españoles
  contactPressure: 70,               // cubos franceses dentro de zona española
  spanishVictoryThreshold: 900,    // Ruiz activable

  // Control territorial.
  gateControl: 320,                // puerta con cubo francés (Francia +, España −)
  contestedAdvantage: 120,         // por diferencia de fuerza en contienda
  spanishPresence: 55,             // cada cubo español en el tablero

  // Tempo y recursos.
  frenchReserve: 26,               // reserva de puerta disponible
  tempoUrgency: 3.2,               // importancia creciente hacia el turno 10

  // Cartas.
  handCardValue: 40,
  expiringCardPenalty: 55,         // carta que caduca pronto si no se juega
});

const other = (side) => (side === SIDE.FRENCH ? SIDE.SPANISH : SIDE.FRENCH);

/** Valor heurístico de una carta en mano (no exhaustivo, orientativo). */
export function cardValue(cardId, observation) {
  const card = CARDS[cardId];
  if (!card) return 0;
  const turn = observation.turn;
  // Cartas con ventana: valen más cuanto más cerca del límite.
  if (card.maxTurn != null) {
    const remaining = card.maxTurn - turn;
    if (remaining < 0) return 0;
    return remaining <= 2 ? 3 : 2;
  }
  switch (card.effect) {
    case 'spanish_victory_combination': return 5;
    case 'artillery': return 4;
    case 'murat': return 3;
    case 'double_movement': return 3;
    case 'repeat_resolution': return 3;
    case 'resolution_strength_bonus': return 2;
    case 'recruit_red':
    case 'recruit_blue': return 3;
    case 'unlock_artillery_areas': return 3;
    case 'cancel_french_movement_order':
    case 'cancel_spanish_movement_order':
    case 'cancel_own_movement_order':
    case 'cancel_french_entry_to_20': return 2;
    case 'protect_group': return 3;
    default: return 1;
  }
}

/**
 * Fuerza estimada de cada bando en un área (cubos + bonificaciones conocidas).
 * Delega el conocimiento de cartas en el catálogo del motor.
 */
export function estimateStrength(observation, side, area) {
  const board = observation.board[area];
  const cubes = side === SIDE.FRENCH ? board.french : board.spanish;
  if (cubes <= 0) return 0;
  let bonus = 0;
  const inPlay = observation.inPlay?.[side] ?? [];
  for (const cardId of inPlay) {
    const card = CARDS[cardId];
    const b = card?.strengthBonus;
    if (b && b.areas.includes(area)) bonus += b.value;
  }
  return cubes + bonus;
}

/**
 * Bajas que aplicaría la Resolución del motor en un área contienda.
 * Es una ESTIMACIÓN: replica la fórmula documentada como hipótesis para poder
 * valorar una acción sin ejecutar la fase completa.
 */
export function estimateCasualties(observation, area) {
  const s = estimateStrength(observation, SIDE.SPANISH, area);
  const f = estimateStrength(observation, SIDE.FRENCH, area);
  if (s <= 0 || f <= 0 || s === f) return { spanish: 0, french: 0 };
  const spanishWeaker = s < f;
  const weaker = spanishWeaker ? s : f;
  const stronger = spanishWeaker ? f : s;
  const weakerCubes = spanishWeaker ? observation.board[area].spanish : observation.board[area].french;
  let removed = Math.min(Math.floor(stronger / weaker), weakerCubes);
  // Artillería protege los cubos franceses del área 10.
  if (!spanishWeaker && area === 10 && (observation.inPlay?.french ?? []).includes('artilleria')) removed = 0;
  return spanishWeaker ? { spanish: removed, french: 0 } : { spanish: 0, french: removed };
}

/**
 * Cubos franceses que están a un paso de un área con españoles.
 * Es el potencial de ataque francés: sin él, Francia no puede cumplir su
 * condición (eliminar todos los cubos españoles).
 */
export function frenchReach(observation) {
  const board = observation.board;
  const targets = AREA_IDS.filter((a) => board[a].spanish > 0);
  if (targets.length === 0) return 0;
  let reach = 0;
  for (const area of AREA_IDS) {
    const cubes = board[area].french;
    if (cubes === 0) continue;
    // Adyacente a un español: puede atacar este turno.
    if (targets.some((t) => ADJACENCY[area].includes(t))) reach += cubes;
    // Ya dentro de una zona con españoles: no puede salir, pero presiona.
    else if (board[area].spanish > 0) reach += cubes * 0.5;
  }
  return reach;
}

/** ¿Francia cumple ya su condición de victoria? */
export function frenchWins(observation) {
  const board = observation.board;
  const spanishLeft = AREA_IDS.reduce((sum, a) => sum + board[a].spanish, 0);
  const gates = GATE_AREAS.every((g) => board[g].french >= 1);
  const threshold = observation.victory?.threshold ?? 4;
  const losses = observation.victory?.frenchEliminated ?? 0;
  return spanishLeft === 0 && gates && losses < threshold;
}

/**
 * Puntúa la posición para `observation.side`.
 * Mayor es mejor para ese bando.
 */
export function score(observation, weights = DEFAULT_WEIGHTS) {
  const side = observation.side;
  const w = weights;
  const sign = side === SIDE.FRENCH ? 1 : -1;
  const board = observation.board;
  const turn = observation.turn;
  const turnsLeft = Math.max(0, MAX_TURN - turn + 1);
  const progress = (MAX_TURN - turn + 1) / MAX_TURN; // 1 → 0.1

  // --- 1. Victoria inmediata -------------------------------------------
  if (observation.winner === SIDE.FRENCH) return side === SIDE.FRENCH ? w.winNow : -w.winNow;
  if (observation.winner === SIDE.SPANISH) return side === SIDE.SPANISH ? w.winNow : -w.winNow;
  if (frenchWins(observation)) return side === SIDE.FRENCH ? w.winNextTurn : -w.winNextTurn;

  const v = observation.victory ?? {};
  const threshold = v.threshold ?? 4;
  const frenchEliminated = v.frenchEliminated ?? 0;
  const spanishEliminated = v.spanishEliminated ?? 0;

  let value = 0;

  // --- 2. Condición francesa: pérdidas por encima del umbral ----------
  const lossesOver = frenchEliminated >= threshold ? frenchEliminated - threshold + 1 : 0;
  value -= sign * lossesOver * w.frenchLossPerCubeOver;

  // --- 3. Puertas ------------------------------------------------------
  // Ocupar las cuatro puertas solo se EXIGE al final (condición del turno 10).
  // A mitad de partida, abandonar una puerta para combatir es legítimo: por eso
  // el castigo por puerta vacía crece de forma cuadrática con la cercanía al
  // turno 10 y es despreciable al principio. Sin esto, cualquier salida que
  // dejara una puerta libre parecía catastrófica y el bot se quedaba inmóvil.
  const gatesHeld = frenchGates(board);
  value += sign * gatesHeld * w.gateControl * (0.35 + 0.65 * progress);
  const gatesEmpty = GATE_AREAS.length - gatesHeld;
  value -= sign * gatesEmpty * w.gateUnoccupied * progress ** 2.5;

  // --- 4. Control de contiendas ---------------------------------------
  for (const area of observation.contestedAreas ?? []) {
    const est = estimateCasualties(observation, area);
    const frenchFavourable = est.french > est.spanish;
    const spanishFavourable = est.spanish > est.french;
    if (frenchFavourable) value += sign * w.contestedAdvantage * est.french;
    if (spanishFavourable) value -= sign * w.contestedAdvantage * est.spanish;
  }

  // --- 5. Supervivencia española y bajas ------------------------------
  // La condición francesa es «cero cubos españoles»: eliminar españoles es
  // progreso REAL hacia la victoria, no un efecto secundario.
  const { own, rival } = totals(board, SIDE.SPANISH);
  const spanishLeft = own;
  const frenchLeft = rival;
  value += sign * spanishLeft * w.spanishCubeEach;
  value -= sign * frenchLeft * w.spanishCubeEach; // cubos franceses vivos
  value += sign * frenchEliminated * w.frenchCubeEliminated;
  value -= sign * spanishEliminated * w.spanishCubeEliminatedValue;

  // --- 6. Umbral español (Ruiz) ---------------------------------------
  if (observation.victory?.spanishVictoryAvailable) {
    value += side === SIDE.SPANISH ? w.spanishVictoryThreshold : -w.spanishVictoryThreshold;
  } else if (frenchEliminated >= threshold - 1) {
    // A una baja del umbral: muy peligroso para Francia.
    value -= sign * w.spanishVictoryThreshold * 0.5;
  }

  // --- 6a. Reposicionamiento: acercarse a españoles tiene valor --------
  // Sin esto, mover a cualquier zona propia parece una pérdida neta y el bot
  // «pasa», dejando a Francia inmóvil (fallo observado en el Hito 2).
  const reach = frenchReach(observation);
  value += sign * reach * w.frenchReach;

  // --- 6b. Concentración: dispersarse no ayuda a ninguna condición ------
  // Un cubo francés rodeado de españoles es un cubo perdido y no suma a la
  // condición de las cuatro puertas.
  let isolated = 0;
  for (const area of AREA_IDS) {
    const n = board[area].french;
    if (n === 0) continue;
    if (board[area].spanish > 0 && n <= 1) isolated += 1;
  }
  value -= sign * isolated * w.isolationPenalty;

  // --- 6c. Presión sobre los españoles restantes ------------------------
  // El evaluador puntúa el ESTADO, no el cambio: si mover no mejora el
  // estado, el bot «pasa». Para que acercarse valga algo aunque la Resolución
  // aún no haya ocurrido, se premia tener cubos en contacto con españoles.
  const pressure = AREA_IDS.reduce((sum, a) => sum
    + (board[a].spanish > 0 ? board[a].french : 0), 0);
  value += sign * pressure * w.contactPressure;

  // --- 7. Tempo: Francia debe acelerar ---------------------------------
  const frenchPressure = GATE_AREAS.reduce((sum, g) => sum + (board[g].french >= 1 ? 0 : 1), 0);
  const urgency = w.tempoUrgency * (turn / MAX_TURN) * frenchPressure;
  value -= side === SIDE.FRENCH ? -urgency : urgency;

  // --- 8. Reservas de puerta ------------------------------------------
  const reserves = (observation.gates ?? []).reduce((sum, g) => sum + (g.frenchReserves ?? 0), 0);
  value += sign * reserves * w.frenchReserve;

  // --- 9. Cartas en mano ----------------------------------------------
  let handValue = 0;
  for (const cardId of observation.hand ?? []) {
    const cv = cardValue(cardId, observation);
    handValue += cv * w.handCardValue;
    const card = CARDS[cardId];
    if (card?.maxTurn != null && card.maxTurn - turn <= 1) {
      handValue -= w.expiringCardPenalty; // se va a perder
    }
  }
  value += sign * handValue;

  // Penaliza ligeramente la inactividad cuando queda poco tiempo.
  if (turnsLeft <= 3 && spanishEliminated === 0 && side === SIDE.FRENCH) {
    value -= 400;
  }

  return value;
}

/** Compara dos posiciones para el bando de la observación. */
export function better(a, b, weights) {
  return score(a, weights) - score(b, weights);
}

export { other as otherSide };
// ============================================================
// Evaluación por DELTA (Hito 2b)
//
// `score()` puntúa un estado absoluto. El problema medido en el Hito 2: casi
// ninguna orden cambia una condición de victoria en el estado inmediato (los
// efectos llegan en la Resolución), así que «pasar» ganaba por defecto.
//
// `deltaScore()` puntúa la VARIACIÓN respecto a la posición de partida del
// turno. Mover que prepara el turno siguiente vale más que no mover, aunque el
// estado absoluto apenas cambie.
// ============================================================

/** Instantánea de los contadores que definen el progreso. */
export function progressSnapshot(observation) {
  const board = observation.board;
  const v = observation.victory ?? {};
  const sum = (key) => AREA_IDS.reduce((total, a) => total + board[a][key], 0);
  return {
    spanishCubes: sum('spanish'),
    frenchCubes: sum('french'),
    spanishEliminated: v.spanishEliminated ?? 0,
    frenchEliminated: v.frenchEliminated ?? 0,
    gates: frenchGates(board),
    // Contacto: cubos franceses capaces de alcanzar un objetivo español.
    reach: frenchReach(observation),
    // Objetivos españoles restantes y su dispersión.
    spanishAreas: AREA_IDS.filter((a) => board[a].spanish > 0).length,
  };
}

/**
 * Puntúa un estado simulado como VARIACIÓN respecto a `baseline`.
 *
 * Se separan dos partes:
 *  - `absolute`: lo que ya valía el estado (victorias, umbral, riesgo).
 *  - `progress`: la mejora hacia la condición del bando, medida en deltas.
 *
 * @param {object} observation estado a evaluar (del bando que decide)
 * @param {object} baseline `progressSnapshot` del inicio del turno
 * @param {object} [weights]
 */
export function deltaScore(observation, baseline, weights = DEFAULT_WEIGHTS) {
  const w = weights;
  const side = observation.side;
  const sign = side === SIDE.FRENCH ? 1 : -1;

  // La victoria terminal sigue mandando sobre cualquier delta.
  if (observation.winner === SIDE.FRENCH) return side === SIDE.FRENCH ? w.winNow : -w.winNow;
  if (observation.winner === SIDE.SPANISH) return side === SIDE.SPANISH ? w.winNow : -w.winNow;
  if (frenchWins(observation)) return side === SIDE.FRENCH ? w.winNextTurn : -w.winNextTurn;

  const now = progressSnapshot(observation);
  const value = score(observation, weights);

  // --- Progreso francés: eliminar españoles y ocupar puertas -----------
  const spanishKilled = now.spanishEliminated - baseline.spanishEliminated;
  const frenchLost = now.frenchEliminated - baseline.frenchEliminated;
  const gatesGained = now.gates - baseline.gates;
  const reachGained = now.reach - baseline.reach;
  const contact = now.spanishAreas - baseline.spanishAreas;

  const progress = (
    spanishKilled * w.deltaSpanishKilled
    + gatesGained * w.deltaGate
    + reachGained * w.deltaReach
    - frenchLost * w.deltaFrenchLost
    // Acorralar (menos zonas españolas) es bueno para Francia.
    - contact * w.deltaSpanishArea
  );

  return value + sign * progress;
}

/** Pesos nuevos del delta. Documentados para poder discutirlos uno a uno. */
export const DELTA_WEIGHTS = Object.freeze({
  ...DEFAULT_WEIGHTS,
  deltaSpanishKilled: 900,   // baja española producida en este turno
  deltaGate: 450,            // puerta ocupada este turno
  deltaReach: 120,           // cubos que se acercan a un objetivo
  deltaFrenchLost: 300,      // cada cubo francés perdido este turno
  deltaSpanishArea: 220,     // reducir las zonas donde quedan españoles
});
