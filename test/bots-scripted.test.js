import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { Game, enterOrder } from '../src/engine/index.js';
import { scriptedPolicy } from '../src/bots/policies/scripted.js';
import { playGame, playTurn } from '../src/bots/autoplay.js';
import { simulatePackage, forkGame, defaultAllocations, spanishMovableFrom, frenchGates } from '../src/bots/forecast.js';
import { observe } from '../src/bots/observation.js';
import { applyDecision } from '../src/bots/driver.js';
import { assertFair } from '../src/bots/fairness.js';

const policies = (seed = 1) => ({
  [SIDE.FRENCH]: scriptedPolicy({ seed: seed + 100 }),
  [SIDE.SPANISH]: scriptedPolicy({ seed: seed + 200 }),
});

describe('Previsión (motor real, sin mutar la partida)', () => {
  test('forkGame devuelve un Game independiente con el mismo estado', () => {
    const game = new Game({ seed: 5 });
    game.setupStartingCards({ frenchCard: 'artilleria' });
    const fork = forkGame(game);
    assert.notEqual(fork, game);
    assert.deepEqual(fork.state.board, game.state.board);
    fork.state.board[1].french = 99;
    assert.equal(game.state.board[1].french, 2, 'mutar la copia no toca el original');
  });

  test('simulatePackage ejecuta el motor sobre una copia', () => {
    const game = new Game({ seed: 5 });
    game.setupStartingCards({ frenchCard: 'artilleria' });
    game.startOrders();
    const result = simulatePackage(game, {
      french: [{ from: 6, to: 7 }],
      spanish: [{ from: 9, to: 14 }],
    });
    assert.equal(result.ok, true);
    assert.equal(result.game.state.board[7].french, 2);
    assert.equal(result.game.state.board[14].spanish, 1);
    // La partida real no se ha movido.
    assert.equal(game.state.board[7].french, 0);
    assert.equal(game.state.board[14].spanish, 0);
    assert.equal(game.state.phase, PHASE.ORDERS);
  });

  test('simulatePackage detecta un paquete que el motor cancelaría', () => {
    const game = new Game({ seed: 5 });
    game.setupStartingCards({ frenchCard: 'artilleria' });
    game.state.turn = 2;
    game.startOrders();
    // España entra en 11 y contesta el origen francés: el paquete se cancela.
    const result = simulatePackage(game, {
      spanish: [{ from: 12, to: 11 }],
      french: [{ from: 11, to: 14 }],
    });
    assert.equal(result.ok, true);
    assert.ok(result.cancelled.some((msg) => /francés/.test(msg)));
  });

  test('defaultAllocations asigna el grupo completo y 1 cubo por entrada', () => {
    const game = new Game({ seed: 5 });
    game.setupStartingCards({ frenchCard: 'artilleria' });
    game.state.turn = 3;
    game.startOrders();
    game.addOrder(SIDE.FRENCH, { from: 11, to: 14 });
    game.addOrder(SIDE.FRENCH, enterOrder(1));
    assert.deepEqual(defaultAllocations(game), [{ order: 0, cubes: 2 }, { order: 1, cubes: 1 }]);
  });

  test('spanishMovableFrom respeta la regla de dejar la mitad', () => {
    const board = { 10: { french: 1, spanish: 1 }, 4: { french: 0, spanish: 3 } };
    assert.equal(spanishMovableFrom(board, 10), 0, 'salir de contienda con 1 cubo no deja la mitad');
    assert.equal(spanishMovableFrom(board, 4), 3, 'zona no contestada: grupo completo');
    const joseBlas = { area: 10, expiresAfterTurn: 2, leaveUntilTurn: 3 };
    assert.equal(spanishMovableFrom(board, 10, { joseBlas, turn: 3 }), 1, 'Molina permite salir completo');
    assert.equal(spanishMovableFrom(board, 10, { joseBlas, turn: 4 }), 0, 'Molina ya expiró');
  });

  test('frenchGates cuenta puertas controladas', () => {
    const board = Object.fromEntries([1, 6, 10, 16, 20].map((a) => [a, { french: 0, spanish: 0 }]));
    board[1].french = 2;
    board[20].french = 1;
    assert.equal(frenchGates(board), 2);
  });
});

describe('Política scripted', () => {
  test('es determinista: la misma entrada produce la misma decisión', () => {
    const session = new LocalSession({ seed: 2 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = scriptedPolicy({ seed: 9 });
    const before = JSON.stringify(policy.decide(observe(session, SIDE.FRENCH)));
    for (let i = 0; i < 5; i++) {
      assert.equal(JSON.stringify(policy.decide(observe(session, SIDE.FRENCH))), before);
    }
  });

  test('solo decide en su propio bando y con observaciones legales', () => {
    const session = new LocalSession({ seed: 2 });
    const policy = scriptedPolicy();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const observation = observe(session, side);
      assert.equal(assertFair(observation), true);
      policy.decide(observation); // no debe lanzar
    }
  });

  test('Francia elige carta inicial solo en el turno 1 sin elección previa', () => {
    const session = new LocalSession({ seed: 2 });
    const policy = scriptedPolicy();
    assert.equal(policy.decide(observe(session, SIDE.SPANISH)), null, 'España no elige');
    const decision = policy.decide(observe(session, SIDE.FRENCH));
    const list = Array.isArray(decision) ? decision : [decision];
    assert.deepEqual(list.map((a) => a.type), ['startCard']);
  });

  test('un borrador ya escrito no se pisa con «pasar»', () => {
    const session = new LocalSession({ seed: 2 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = scriptedPolicy();
    // Primera propuesta: órdenes. Segunda: confirmar (nunca «pasar»).
    const first = policy.decide(observe(session, SIDE.FRENCH));
    assert.ok(Array.isArray(first) && first.every((a) => a.type === 'addDraft'));
    applyDecision(session, SIDE.FRENCH, first);
    const second = policy.decide(observe(session, SIDE.FRENCH));
    assert.equal(second.type, 'confirm');
  });

  test('Francia no propone más de dos órdenes de cupo', () => {
    const session = new LocalSession({ seed: 2 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = scriptedPolicy();
    let guard = 0;
    while (guard++ < 10) {
      const decision = policy.decide(observe(session, SIDE.FRENCH));
      if (!decision || decision.type !== 'addDraft') break;
      const list = Array.isArray(decision) ? decision : [decision];
      applyDecision(session, SIDE.FRENCH, list);
    }
    const draft = session.privateModel(SIDE.FRENCH).ownDraft;
    const counted = draft.filter((o) => o.enter || ![14, 15, 16].includes(o.from));
    assert.ok(counted.length <= 2, `cupo francés respetado (${counted.length})`);
  });

  test('España no propone órdenes desde el mismo origen dos veces', () => {
    const session = new LocalSession({ seed: 2 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = scriptedPolicy();
    for (let i = 0; i < 6; i++) {
      const decision = policy.decide(observe(session, SIDE.SPANISH));
      if (!decision || decision.type !== 'addDraft') break;
      applyDecision(session, SIDE.SPANISH, Array.isArray(decision) ? decision : [decision]);
    }
    const origins = session.privateModel(SIDE.SPANISH).ownDraft.map((o) => o.from);
    assert.equal(new Set(origins).size, origins.length, 'orígenes únicos');
  });

  test('veto elimina una orden del siguiente paquete propuesto', () => {
    const session = new LocalSession({ seed: 2 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = scriptedPolicy();
    const first = policy.decide(observe(session, SIDE.FRENCH));
    assert.ok(Array.isArray(first) && first.length > 0);
    for (const order of first) policy.veto(1, order);
    const second = policy.decide(observe(session, SIDE.FRENCH));
    const types = JSON.stringify(second);
    assert.ok(!(types.includes('addDraft') && first.some((o) => types.includes(`"to":${o.to}`) && types.includes(`"from":${o.from}`))),
      'las órdenes vetadas no se re-proponen');
  });
});

describe('Autoplay de partidas completas', () => {
  test('una partida completa termina en game_over sin errores', () => {
    const session = new LocalSession({ seed: 1 });
    const result = playGame(session, policies(1), { maxSteps: 3000 });
    assert.equal(session.game.state.phase, PHASE.GAME_OVER);
    assert.ok(['french', 'spanish'].includes(result.winner), `ganador válido: ${result.winner}`);
    assert.ok(result.turns <= 10);
  });

  test('la misma semilla produce exactamente la misma partida', () => {
    const run = () => {
      const session = new LocalSession({ seed: 11 });
      const result = playGame(session, policies(11), { maxSteps: 3000 });
      return { winner: result.winner, steps: result.steps, turns: result.turns, board: JSON.stringify(session.game.state.board) };
    };
    assert.deepEqual(run(), run());
  });

  test('semillas distintas producen partidas distintas', () => {
    const boardOf = (seed) => {
      const session = new LocalSession({ seed });
      playGame(session, policies(seed), { maxSteps: 3000 });
      return JSON.stringify(session.game.state.board);
    };
    assert.notEqual(boardOf(1), boardOf(2));
  });

  test('invariantes: sin cubos negativos, sin reservas negativas, todas terminan', () => {
    const areas = Array.from({ length: 21 }, (_, i) => i + 1);
    for (let seed = 1; seed <= 12; seed++) {
      const session = new LocalSession({ seed });
      playGame(session, policies(seed), { maxSteps: 3000 });
      const state = session.game.state;
      assert.equal(state.phase, PHASE.GAME_OVER, `semilla ${seed} debe terminar`);
      for (const area of areas) {
        const cell = state.board[area];
        assert.ok(cell.french >= 0 && cell.spanish >= 0, `cubos negativos en ${area} (semilla ${seed})`);
      }
      for (const gate of [1, 6, 16, 20]) {
        assert.ok(state.reserves.gates[gate] >= 0, `reserva negativa en ${gate} (semilla ${seed})`);
      }
      assert.ok(state.reserves.red >= 0 && state.reserves.blue >= 0);
    }
  });

  test('ningún paquete propio se cancela por descuido tras una corrección', () => {
    // El veto y la reconstrucción del paquete deben evitar la repetición del
    // mismo rechazo: una partida no puede entrar en bucle.
    const session = new LocalSession({ seed: 1 });
    const result = playGame(session, policies(1), { maxSteps: 3000 });
    assert.ok(result.steps < 1000, `la partida no debe encallar (${result.steps} pasos)`);
  });

  test('playTurn avanza la fase de Preparación a Órdenes', () => {
    const session = new LocalSession({ seed: 4 });
    const pol = policies(4);
    const result = playTurn(session, pol);
    assert.ok(result.steps > 0);
    assert.equal(session.game.state.phase, PHASE.ORDERS);
  });
});