// ============================================================
// Banco de medidas reproducible para comparar políticas de bot.
//
// Es el criterio de éxito del Hito 2b: sin esto, "mejorar el evaluador" es
// opinión. Mide victorias, bajas y comportamiento observable en N partidas
// con semillas fijas, para Francia ocupando cada política.
//
// Uso desde tests o desde un script:
//   const report = await arena({ french: searchPolicy, spanish: scriptedPolicy })
// ============================================================

import { SIDE, MAX_TURN } from '../engine/index.js';
import { LocalSession } from '../web/game-session.js';
import { playGame } from './autoplay.js';

const AREAS = Array.from({ length: 21 }, (_, i) => i + 1);
const GATES = [1, 6, 16, 20];

/** Una partida. Devuelve métricas objetivas del estado final. */
export function playOne(seed, { french, spanish, maxSteps = 5000 }) {
  const session = new LocalSession({ seed });
  const result = playGame(session, {
    [SIDE.FRENCH]: french(seed),
    [SIDE.SPANISH]: spanish(seed),
  }, { maxSteps });
  const state = session.game.state;
  const sum = (side) => AREAS.reduce((total, a) => total + state.board[a][side], 0);
  return {
    seed,
    winner: result.winner,
    steps: result.steps,
    turns: state.turn,
    spanishEliminated: state.eliminated.spanish,
    frenchEliminated: state.eliminated.french,
    spanishLeft: sum('spanish'),
    frenchLeft: sum('french'),
    gatesHeld: GATES.filter((g) => state.board[g].french >= 1).length,
    threshold: state.victoryThreshold,
  };
}

/**
 * Juega `games` partidas con semillas 1..games y agrega.
 * @returns {object} medias y recuentos por ganador
 */
export function arena({ french, spanish, games = 20, maxSteps = 5000 }) {
  const rows = [];
  const errors = [];
  for (let seed = 1; seed <= games; seed++) {
    try {
      rows.push(playOne(seed, { french, spanish, maxSteps }));
    } catch (error) {
      errors.push({ seed, message: error.message });
    }
  }
  const n = rows.length || 1;
  const mean = (key) => rows.reduce((sum, r) => sum + r[key], 0) / n;
  const tally = { french: 0, spanish: 0, other: 0 };
  for (const row of rows) {
    if (row.winner === SIDE.FRENCH) tally.french += 1;
    else if (row.winner === SIDE.SPANISH) tally.spanish += 1;
    else tally.other += 1;
  }
  return {
    games: rows.length,
    errors,
    wins: tally,
    spanishEliminated: mean('spanishEliminated'),
    frenchEliminated: mean('frenchEliminated'),
    spanishLeft: mean('spanishLeft'),
    frenchLeft: mean('frenchLeft'),
    gatesHeld: mean('gatesHeld'),
    turns: mean('turns'),
    steps: mean('steps'),
    rows,
  };
}

/**
 * Puntuación escalar para comparar políticas de Francia.
 *
 * La victoria manda; si no hay victorias (que es el caso hoy), se ordena por
 * el progreso REAL hacia la condición francesa: eliminar españoles y ocupar
 * puertas, penalizando perder cubos franceses.
 */
export function frenchProgressScore(report) {
  return (
    report.wins.french * 1_000
    + report.spanishEliminated * 10
    - report.spanishLeft * 8
    + report.gatesHeld * 6
    - report.frenchEliminated * 4
  );
}

export { MAX_TURN };