import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { scriptedPolicy } from '../src/bots/policies/scripted.js';
import { searchPolicy } from '../src/bots/policies/search.js';
import { playGame } from '../src/bots/autoplay.js';
import { observe } from '../src/bots/observation.js';
import { candidateOrders, candidatePackages, packageToOrders } from '../src/bots/legal-moves.js';
import { planOrders } from '../src/bots/planner.js';
import {
  score, estimateCasualties, estimateStrength, frenchWins, frenchReach,
  cardValue, DEFAULT_WEIGHTS,
} from '../src/bots/evaluator.js';
import { simulatePackage } from '../src/bots/forecast.js';
import { applyDecision } from '../src/bots/driver.js';

const ready = (seed = 9) => {
  const session = new LocalSession({ seed });
  session.setupStartingCards('artilleria');
  session.acknowledgeStartingCards();
  return session;
};

describe('Evaluador', () => {
  test('el signo es relativo al bando que observa', () => {
    const session = ready();
    const french = observe(session, SIDE.FRENCH);
    const spanish = observe(session, SIDE.SPANISH);
    // La misma posición puntuada por cada bando debe tener signos opuestos en
    // sus componentes de control (no en el valor absoluto).
    assert.equal(typeof score(french), 'number');
    assert.equal(typeof score(spanish), 'number');
    assert.notEqual(score(french), score(spanish));
  });

  test('la victoria terminal domina cualquier otro componente', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const won = { ...observation, winner: SIDE.FRENCH };
    const lost = { ...observation, winner: SIDE.SPANISH };
    assert.ok(score(won) >= DEFAULT_WEIGHTS.winNow);
    assert.ok(score(lost) <= -DEFAULT_WEIGHTS.winNow);
  });

  test('frenchWins exige las tres condiciones a la vez', () => {
    const session = ready();
    const base = observe(session, SIDE.FRENCH);
    const board = JSON.parse(JSON.stringify(base.board));
    for (const area of Object.keys(board)) board[area].spanish = 0;
    for (const gate of [1, 6, 16, 20]) board[gate].french = 2;

    const allOk = { ...base, board, victory: { ...base.victory, frenchEliminated: 0, threshold: 4 } };
    assert.equal(frenchWins(allOk), true);

    const tooManyLosses = { ...allOk, victory: { ...allOk.victory, frenchEliminated: 4 } };
    assert.equal(frenchWins(tooManyLosses), false, 'con 4 bajas Francia ya no cumple');

    const gateEmpty = { ...allOk, board: { ...board, 16: { french: 0, spanish: 0 } } };
    assert.equal(frenchWins(gateEmpty), false, 'falta una puerta');
  });

  test('estimateCasualties sigue la fórmula del motor y respeta Artillería', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    // Tablero limpio y sin cartas en juego: se prueba la fórmula aislada.
    const base = JSON.parse(JSON.stringify(observation.board));
    const noCards = { ...observation, inPlay: { french: [], spanish: [] } };
    const at = (area, french, spanish) => ({
      ...noCards,
      board: { ...base, [area]: { french, spanish } },
    });

    // 1 vs 1: fuerzas iguales, sin bajas.
    assert.deepEqual(estimateCasualties(at(5, 1, 1), 5), { spanish: 0, french: 0 });
    // 2 vs 1: floor(2/1)=2, limitado a los cubos del débil (1).
    assert.deepEqual(estimateCasualties(at(5, 2, 1), 5), { spanish: 1, french: 0 });
    // 3 vs 1: floor(3/1)=3, limitado a los cubos del débil (1).
    assert.deepEqual(estimateCasualties(at(5, 3, 1), 5), { spanish: 1, french: 0 });
    // Fuerzas iguales: nunca hay bajas.
    assert.deepEqual(estimateCasualties(at(5, 3, 3), 5), { spanish: 0, french: 0 });
    // Si el débil tiene más cubos, la baja puede crecer.
    assert.deepEqual(estimateCasualties(at(5, 1, 2), 5), { spanish: 0, french: 1 });

    // Artillería: +2 de fuerza en 10 e inmunidad de los CUBOS FRANCESES.
    // Con Francia fuerte (3+2 vs 1) el español sí sufre 1 baja; lo que nunca
    // ocurre es que Francia pierda cubos en 10.
    const withArtillery = { ...observation, inPlay: { ...observation.inPlay, french: ['artilleria'] } };
    assert.deepEqual(
      estimateCasualties({ ...withArtillery, board: { ...base, 10: { french: 3, spanish: 1 } } }, 10),
      { spanish: 1, french: 0 },
    );
    // La inmunidad protege a los CUBOS FRANCESES, no a los españoles:
    // con 1 francés +2 y 2 españoles, España sigue siendo la débil.
    assert.deepEqual(
      estimateCasualties({ ...withArtillery, board: { ...base, 10: { french: 1, spanish: 2 } } }, 10),
      { spanish: 1, french: 0 },
    );
    // Sin Artillería, la misma posición elimina cubos franceses.
    assert.deepEqual(
      estimateCasualties({ ...noCards, board: { ...base, 10: { french: 1, spanish: 2 } } }, 10),
      { spanish: 0, french: 1 },
    );
  });


  test('estimateStrength suma los bonus de cartas en juego', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const withArtillery = { ...observation, inPlay: { ...observation.inPlay, french: ['artilleria'] } };
    assert.equal(estimateStrength(withArtillery, SIDE.FRENCH, 10), 1 + 2);
    assert.equal(estimateStrength(withArtillery, SIDE.FRENCH, 11), 2);
  });

  test('frenchReach cuenta cubos adyacentes a españoles', () => {
    const board = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i + 1, { french: 0, spanish: 0 }]));
    board[1] = { french: 2, spanish: 0 };   // adyacente a 2
    board[2] = { french: 0, spanish: 1 };   // objetivo
    board[19] = { french: 2, spanish: 0 };  // 16/18/21: sin españoles
    assert.equal(frenchReach({ board }), 2);
  });

  test('cardValue valora más las cartas a punto de caducar', () => {
    const session = ready();
    const observation = observe(session, SIDE.SPANISH);
    const early = { ...observation, turn: 2 };
    const late = { ...observation, turn: 6 };
    assert.ok(cardValue('soldados_cuarteles', late) >= cardValue('soldados_cuarteles', early));
  });

  test('pasar no es gratis si hay una victoria francesa disponible', () => {
    const session = ready();
    const base = observe(session, SIDE.FRENCH);
    const board = JSON.parse(JSON.stringify(base.board));
    for (const area of Object.keys(board)) board[area].spanish = 0;
    for (const gate of [1, 6, 16, 20]) board[gate].french = 1;
    const winning = { ...base, board, victory: { ...base.victory, frenchEliminated: 0, threshold: 4 } };
    assert.ok(score(winning) >= DEFAULT_WEIGHTS.winNextTurn);
  });
});

describe('Enumeración de acciones legales', () => {
  test('Francia nunca propone salir de una zona contestada', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    // El 10 inicial tiene 1 francés y 1 español: está contestado.
    assert.ok(observation.board[10].french > 0 && observation.board[10].spanish > 0);
    const fromContested = candidateOrders(observation).filter((o) => o.from === 10);
    assert.deepEqual(fromContested, []);
  });

  test('España nunca propone dividir un grupo ni repetir origen', () => {
    const session = ready();
    const observation = observe(session, SIDE.SPANISH);
    const origins = candidateOrders(observation).filter((o) => o.kind === 'move').map((o) => o.from);
    assert.equal(new Set(origins).size, origins.length, 'un origen, una orden');
  });

  test('España no puede salir de una zona contestada con un solo cubo', () => {
    const session = ready();
    const observation = observe(session, SIDE.SPANISH);
    // El 10 tiene 1 cubo español y 1 francés: debe quedarse la mitad.
    const from10 = candidateOrders(observation).filter((o) => o.from === 10);
    assert.deepEqual(from10, []);
  });

  test('las entradas de reservas solo aparecen desde el turno 3', () => {
    const session = ready();
    const turn1 = observe(session, SIDE.FRENCH);
    assert.equal(candidateOrders(turn1).filter((o) => o.kind === 'enter').length, 0);

    session.game.state.turn = 3;
    const turn3 = observe(session, SIDE.FRENCH);
    assert.ok(candidateOrders(turn3).filter((o) => o.kind === 'enter').length > 0);
  });

  test('candidatePackages no repite origen ni destino y respeta el máximo', () => {
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const session = ready();
      const observation = observe(session, side);
      for (const pkg of candidatePackages(observation, { maxOrders: 2, limit: 20 })) {
        assert.ok(pkg.length <= 2);
        const origins = pkg.filter((o) => o.from != null).map((o) => o.from);
        assert.equal(new Set(origins).size, origins.length, 'orígenes únicos');
        const targets = pkg.map((o) => o.to);
        assert.equal(new Set(targets).size, targets.length, 'destinos únicos');
      }
    }
  });

  test('packageToOrders produce órdenes que el motor acepta', () => {
    const session = ready();
    const observation = observe(session, SIDE.FRENCH);
    const [pkg] = candidatePackages(observation, { maxOrders: 2, limit: 3 });
    const orders = packageToOrders(pkg);
    for (const order of orders) {
      // Escribir el paquete completo debe ser válido para el motor.
      const { error } = applyDecision(session, SIDE.FRENCH, orders.map((o) => ({
        type: 'addDraft', from: o.from, to: o.to, cubes: o.cubes,
      })));
      assert.equal(error, undefined, error?.message);
      break;
    }
  });
});

describe('Planificador', () => {
  test('considera varios paquetes y devuelve órdenes ejecutables', () => {
    const session = ready();
    const plan = planOrders(session, { side: SIDE.FRENCH });
    assert.ok(plan.considered > 1, `debe explorar más de una opción (${plan.considered})`);
    assert.ok(Array.isArray(plan.orders));
  });

  test('nunca propone un paquete que el motor cancelaría', () => {
    const session = ready();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const plan = planOrders(session, { side });
      if (plan.orders.length === 0) continue;
      assert.equal(plan.cancelled, false, `paquete cancelado para ${side}`);
    }
  });

  test('la simulación no muta la partida real', () => {
    const session = ready();
    const before = JSON.stringify(session.game.state.board);
    const beforePhase = session.game.state.phase;
    planOrders(session, { side: SIDE.FRENCH });
    assert.equal(JSON.stringify(session.game.state.board), before);
    assert.equal(session.game.state.phase, beforePhase);
  });

  test('el plan es determinista para la misma posición', () => {
    const a = planOrders(ready(3), { side: SIDE.FRENCH });
    const b = planOrders(ready(3), { side: SIDE.FRENCH });
    assert.deepEqual(a.orders, b.orders);
  });

  test('un paquete con dos órdenes desde el mismo origen español es imposible', () => {
    const session = ready();
    const plan = planOrders(session, { side: SIDE.SPANISH, maxOrders: 2 });
    const origins = plan.orders.filter((o) => o.from != null).map((o) => o.from);
    assert.equal(new Set(origins).size, origins.length);
  });
});

describe('Política search', () => {
  test('delega en scripted fuera de la fase de Órdenes', () => {
    const session = new LocalSession({ seed: 2 });
    const search = searchPolicy();
    const observation = observe(session, SIDE.FRENCH);
    const decision = search.decide(observation, { session });
    const list = Array.isArray(decision) ? decision : [decision];
    assert.deepEqual(list.map((a) => a.type), ['startCard']);
  });

  test('sin contexto de sesión delega en scripted en lugar de fallar', () => {
    const session = ready();
    const search = searchPolicy();
    const observation = observe(session, SIDE.FRENCH);
    assert.doesNotThrow(() => search.decide(observation));
  });

  test('partidas completas sin errores y deterministas', () => {
    const run = (seed) => {
      const session = new LocalSession({ seed });
      const result = playGame(session, {
        [SIDE.FRENCH]: searchPolicy({ seed: seed + 100 }),
        [SIDE.SPANISH]: searchPolicy({ seed: seed + 200 }),
      }, { maxSteps: 5000 });
      return { winner: result.winner, steps: result.steps, board: JSON.stringify(session.game.state.board) };
    };
    const a = run(4);
    const b = run(4);
    assert.deepEqual(a, b, 'determinista por semilla');
    assert.ok(['french', 'spanish'].includes(a.winner));
  });

  test('search no rompe las invariantes del motor en varias semillas', () => {
    const areas = Array.from({ length: 21 }, (_, i) => i + 1);
    for (let seed = 1; seed <= 6; seed++) {
      const session = new LocalSession({ seed });
      playGame(session, {
        [SIDE.FRENCH]: searchPolicy({ seed: seed + 100 }),
        [SIDE.SPANISH]: scriptedPolicy({ seed: seed + 200 }),
      }, { maxSteps: 5000 });
      const state = session.game.state;
      assert.equal(state.phase, PHASE.GAME_OVER, `semilla ${seed}`);
      for (const area of areas) {
        assert.ok(state.board[area].french >= 0 && state.board[area].spanish >= 0);
      }
    }
  });
});