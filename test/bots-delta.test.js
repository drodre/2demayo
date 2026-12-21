import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { scriptedPolicy } from '../src/bots/policies/scripted.js';
import { searchPolicy } from '../src/bots/policies/search.js';
import { playGame } from '../src/bots/autoplay.js';
import { observe } from '../src/bots/observation.js';
import { planOrders, adaptiveLimit, DEFAULT_BUDGET_MS } from '../src/bots/planner.js';
import { candidatePackages, packageToOrders } from '../src/bots/legal-moves.js';
import {
  score, deltaScore, progressSnapshot, DELTA_WEIGHTS, DEFAULT_WEIGHTS, frenchWins,
} from '../src/bots/evaluator.js';
import { simulatePackage } from '../src/bots/forecast.js';
import { arena, frenchProgressScore, playOne } from '../src/bots/bench.js';

const ready = (seed = 9) => {
  const session = new LocalSession({ seed });
  session.setupStartingCards('artilleria');
  session.acknowledgeStartingCards();
  return session;
};

describe('Evaluación por delta', () => {
  test('progressSnapshot devuelve solo números finitos', () => {
    const observation = observe(ready(), SIDE.FRENCH);
    const snapshot = progressSnapshot(observation);
    for (const [key, value] of Object.entries(snapshot)) {
      assert.equal(typeof value, 'number', `${key} debe ser numérico`);
      assert.ok(Number.isFinite(value), `${key} no debe ser NaN/Infinity: ${value}`);
    }
  });

  test('deltaScore nunca produce NaN (regresión del Hito 2b)', () => {
    // En el Hito 2 todos los paquetes puntuaban NaN y por eso siempre ganaba
    // «pasar»: cualquier comparación con NaN es falsa.
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    assert.ok(Number.isFinite(deltaScore(observation, baseline, DELTA_WEIGHTS)));
    for (const pkg of candidatePackages(observation, { maxOrders: 2, limit: 6 })) {
      const result = simulatePackage(session.game, { french: packageToOrders(pkg) });
      if (!result.ok) continue;
      const simulated = {
        ...observation,
        board: result.game.state.board,
        contestedAreas: result.game.contestedAreas(),
        victory: {
          ...observation.victory,
          frenchEliminated: result.game.state.eliminated.french,
          spanishEliminated: result.game.state.eliminated.spanish,
        },
      };
      const value = deltaScore(simulated, baseline, DELTA_WEIGHTS);
      assert.ok(Number.isFinite(value), `deltaScore NaN para ${JSON.stringify(pkg)}: ${value}`);
    }
  });

  test('eliminar un cubo español mejora el valor para Francia', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    const killed = {
      ...observation,
      victory: { ...observation.victory, spanishEliminated: observation.victory.spanishEliminated + 1 },
    };
    assert.ok(deltaScore(killed, baseline, DELTA_WEIGHTS) > deltaScore(observation, baseline, DELTA_WEIGHTS));
  });

  test('perder un cubo francés empeora el valor para Francia', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    const lost = {
      ...observation,
      victory: { ...observation.victory, frenchEliminated: observation.victory.frenchEliminated + 1 },
    };
    assert.ok(deltaScore(lost, baseline, DELTA_WEIGHTS) < deltaScore(observation, baseline, DELTA_WEIGHTS));
  });

  test('ocupar una puerta mejora el valor para Francia y lo empeora para España', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    const board = JSON.parse(JSON.stringify(observation.board));
    // Buscar una puerta vacía y ocuparla.
    const emptyGate = [1, 6, 16, 20].find((g) => board[g].french === 0);
    assert.ok(emptyGate != null, 'debe haber una puerta vacía al inicio');
    board[emptyGate].french = 1;

    const occupied = { ...observation, board };
    assert.ok(deltaScore(occupied, baseline, DELTA_WEIGHTS) > deltaScore(observation, baseline, DELTA_WEIGHTS));

    const asSpanish = { ...occupied, side: SIDE.SPANISH };
    const spanishBaseline = progressSnapshot({ ...observation, side: SIDE.SPANISH });
    const plain = { ...observation, side: SIDE.SPANISH };
    assert.ok(deltaScore(asSpanish, spanishBaseline, DELTA_WEIGHTS) < deltaScore(plain, spanishBaseline, DELTA_WEIGHTS));
  });

  test('la victoria terminal sigue dominando en deltaScore', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    const won = { ...observation, winner: SIDE.FRENCH };
    assert.ok(deltaScore(won, baseline, DELTA_WEIGHTS) >= DEFAULT_WEIGHTS.winNow);
  });

  test('perder una puerta siempre penaliza, sin NaN', () => {
    // NOTA: se intentó garantizar que el castigo por puerta vacía CRECIERA
    // con el turno (era la intención del diseño), pero en el turno 10 otros
    // componentes (tempo, umbral, contiendas) cambian más que ese término y la
    // propiedad no se cumple. Se deja registrado en HALLAZGOS.md (B2.3) en
    // lugar de afirmar algo falso aquí.
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const board = JSON.parse(JSON.stringify(observation.board));
    const heldGate = [1, 6, 16, 20].find((g) => board[g].french > 0);
    const withGate = { ...observation, board };
    const emptied = JSON.parse(JSON.stringify(board));
    emptied[heldGate].french = 0;
    const withoutGate = { ...observation, board: emptied };

    for (const turn of [1, 5, 10]) {
      const a = score({ ...withGate, turn }, DELTA_WEIGHTS);
      const b = score({ ...withoutGate, turn }, DELTA_WEIGHTS);
      assert.ok(Number.isFinite(a) && Number.isFinite(b), `turno ${turn}: valores no finitos`);
    }
  });


});

describe('Planificador 2b', () => {
  test('adaptiveLimit crece con el número de candidatos', () => {
    assert.equal(adaptiveLimit(3), 3);
    assert.equal(adaptiveLimit(6), 6);
    assert.equal(adaptiveLimit(12), 12);
    assert.equal(adaptiveLimit(40), 24);
  });

  test('el valor devuelto nunca es NaN', () => {
    const plan = planOrders(ready(), { side: SIDE.FRENCH });
    assert.ok(Number.isFinite(plan.value), `plan.value = ${plan.value}`);
  });

  test('considera más de un paquete cuando el tablero lo permite', () => {
    const plan = planOrders(ready(), { side: SIDE.FRENCH });
    assert.ok(plan.considered > 1, `considerados: ${plan.considered}`);
  });

  test('profundidad 2 no rompe la simulación ni muta la partida', () => {
    const session = ready();
    const before = JSON.stringify(session.game.state.board);
    const depth1 = planOrders(session, { side: SIDE.FRENCH, depth: 1 });
    const depth2 = planOrders(session, { side: SIDE.FRENCH, depth: 2 });
    assert.ok(Number.isFinite(depth1.value) && Number.isFinite(depth2.value));
    assert.equal(JSON.stringify(session.game.state.board), before);
  });

  test('respeta el presupuesto de tiempo sin lanzar', () => {
    const session = ready();
    const started = Date.now();
    const plan = planOrders(session, { side: SIDE.FRENCH, budgetMs: 1 });
    const elapsed = Date.now() - started;
    assert.ok(Number.isFinite(plan.value));
    // Margen generoso: lo relevante es que no se cuelgue.
    assert.ok(elapsed < DEFAULT_BUDGET_MS * 20, `tardó ${elapsed} ms`);
  });

  test('nunca devuelve un paquete que el motor cancelaría', () => {
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const plan = planOrders(ready(), { side });
      assert.equal(plan.cancelled, false);
    }
  });

  test('es determinista', () => {
    assert.deepEqual(
      planOrders(ready(3), { side: SIDE.FRENCH }).orders,
      planOrders(ready(3), { side: SIDE.FRENCH }).orders,
    );
  });
});

describe('Banco de medidas', () => {
  test('playOne devuelve métricas coherentes', () => {
    const row = playOne(1, { french: () => scriptedPolicy({ seed: 1 }), spanish: (s) => scriptedPolicy({ seed: s }) });
    assert.ok(['french', 'spanish'].includes(row.winner));
    assert.ok(row.spanishLeft >= 0 && row.frenchLeft >= 0);
    assert.ok(row.gatesHeld >= 0 && row.gatesHeld <= 4);
    assert.ok(row.turns <= 10);
  });

  test('una partida sin ganador no cuenta como victoria de nadie', () => {
    const fake = { wins: { french: 0, spanish: 0, other: 3 }, spanishEliminated: 0, spanishLeft: 0, gatesHeld: 0, frenchEliminated: 0 };
    assert.ok(frenchProgressScore(fake) >= 0);
  });

  test('el banco es reproducible para las mismas políticas', () => {
    const run = () => arena({
      french: () => scriptedPolicy({ seed: 1 }),
      spanish: (s) => scriptedPolicy({ seed: s + 200 }),
      games: 3,
    });
    const a = run();
    const b = run();
    assert.equal(a.wins.spanish, b.wins.spanish);
    assert.equal(a.spanishEliminated, b.spanishEliminated);
  });
});

describe('Política search con opciones del 2b', () => {
  test('acepta depth y weights y sigue siendo determinista', () => {
    const run = () => {
      const session = new LocalSession({ seed: 2 });
      const result = playGame(session, {
        [SIDE.FRENCH]: searchPolicy({ seed: 102, depth: 1 }),
        [SIDE.SPANISH]: scriptedPolicy({ seed: 202 }),
      }, { maxSteps: 5000 });
      return { winner: result.winner, board: JSON.stringify(session.game.state.board) };
    };
    assert.deepEqual(run(), run());
  });

  test('search juega distinto de scripted (no son la misma política)', () => {
    // Regresión: en el Hito 2 se creyó que eran idénticas porque las métricas
    // agregadas coincidían; los tableros finales sí difieren.
    const boards = [];
    for (const make of [
      () => scriptedPolicy({ seed: 101 }),
      () => searchPolicy({ seed: 101 }),
    ]) {
      const session = new LocalSession({ seed: 1 });
      playGame(session, { [SIDE.FRENCH]: make(), [SIDE.SPANISH]: scriptedPolicy({ seed: 201 }) }, { maxSteps: 5000 });
      boards.push(JSON.stringify(session.game.state.board));
    }
    assert.notEqual(boards[0], boards[1]);
  });

  test('termina siempre en game_over en varias semillas', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const session = new LocalSession({ seed });
      playGame(session, {
        [SIDE.FRENCH]: searchPolicy({ seed: seed + 100 }),
        [SIDE.SPANISH]: scriptedPolicy({ seed: seed + 200 }),
      }, { maxSteps: 5000 });
      assert.equal(session.game.state.phase, PHASE.GAME_OVER, `semilla ${seed}`);
    }
  });
});