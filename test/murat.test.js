import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE, order, enterOrder } from '../src/engine/index.js';

function muratGame(turn = 3) {
  const game = new Game({ seed: 7 });
  game.setupStartingCards({ frenchCard: 'murat' });
  game.state.turn = turn;
  return game;
}

function movement(game) {
  game.startOrders();
  game.startMovement();
}

describe('Mariscal Murat', () => {
  test('la selección inicial se conserva y el juego inmediato se rechaza sin mutar', () => {
    const game = new Game({ seed: 1 });
    const before = game.toJSON();
    assert.throws(() => game.setupStartingCards({ frenchCard: 'murat', playImmediately: true }), /no puede revelarse/);
    assert.deepEqual(game.toJSON(), before);

    game.setupStartingCards({ frenchCard: 'murat' });
    const handBefore = [...game.state.hands.french];
    assert.throws(() => game.playCard(SIDE.FRENCH, 'murat'), /desde el turno 3/);
    assert.deepEqual(game.state.hands.french, handBefore);
  });

  test('turno 2 no es válido y turno 3 sí permite jugarla antes de ejecutar', () => {
    const game = muratGame(2);
    movement(game);
    assert.throws(() => game.playCard(SIDE.FRENCH, 'murat'), /desde el turno 3/);
    assert.deepEqual(game.state.hands.french, ['murat']);

    game.state.phase = PHASE.PREPARATION;
    game.state.turn = 3;
    movement(game);
    game.playCard(SIDE.FRENCH, 'murat');
    assert.equal(game.state.effects.muratActive, true);
    assert.deepEqual(game.state.hands.french, []);
  });

  test('cuenta hasta 5 agrupaciones por origen, no destinos ni órdenes múltiples', () => {
    const game = muratGame();
    game.state.board[10].spanish = 0;
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7), { conditionedOn: 'murat' });
    game.addOrder(SIDE.FRENCH, order(11, 12), { conditionedOn: 'murat' });
    game.addOrder(SIDE.FRENCH, order(19, 21), { conditionedOn: 'murat' });
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'murat');
    game.commitFrenchAllocations([
      { order: 0, cubes: 1 }, { order: 1, cubes: 1 },
      { order: 2, cubes: 1 }, { order: 3, cubes: 1 }, { order: 4, cubes: 1 },
    ]);
    game.executeMovement();
    assert.equal(game.state.board[1].french, 0);
    assert.equal(game.state.board[2].french, 2);
    assert.equal(game.state.board[3].french, 0);
  });

  test('el sexto origen rechaza Murat atómicamente', () => {
    const game = muratGame();
    game.state.board[2].french = 1;
    game.state.board[10].spanish = 0;
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7));
    for (const [from, to] of [[2, 3], [10, 17], [11, 12], [19, 21]]) {
      game.addOrder(SIDE.FRENCH, order(from, to), { conditionedOn: 'murat' });
    }
    game.startMovement();
    const before = game.toJSON();
    assert.throws(() => game.playCard(SIDE.FRENCH, 'murat'), /máximo a 5/);
    assert.deepEqual(game.toJSON(), before);
  });

  test('las órdenes condicionadas no producen efecto ni consumen reservas si no juega la carta', () => {
    const game = muratGame();
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7), { conditionedOn: 'murat' });
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();
    assert.equal(game.state.board[1].french, 1);
    assert.equal(game.state.board[2].french, 1);
    assert.equal(game.state.board[6].french, 2);
    assert.equal(game.state.reserves.gates[6], 5);
    assert.equal(game.state.orders.french.some((o) => o.conditionedOn === 'murat'), false);
  });

  test('podar una condicionada conserva la asignación legacy de una ordinaria posterior', () => {
    const game = muratGame();
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7), { conditionedOn: 'murat' });
    game.addOrder(SIDE.FRENCH, order(11, 12));
    game.startMovement();
    // Formato antiguo: la asignación identifica la tercera orden por índice.
    game.state.allocations = [{ order: 0, cubes: 1 }, { order: 2, cubes: 2 }];

    game.executeMovement();

    assert.equal(game.state.board[11].french, 0);
    assert.equal(game.state.board[12].french, 2);
    assert.deepEqual(game.state.allocations.map(({ order, orderId, cubes }) => ({ order, orderId, cubes })), [
      { order: 0, orderId: game.state.orders.french[0].orderId, cubes: 1 },
      { order: 1, orderId: game.state.orders.french[1].orderId, cubes: 2 },
    ]);
  });

  test('una ejecución bloqueada por Desorden es snapshot-atómica y se recupera al resolver la elección', () => {
    const game = muratGame();
    game.startOrders();
    game.addOrder(SIDE.SPANISH, order(4, 3));
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7), { conditionedOn: 'murat' });
    game.startMovement();
    game.state.board[1].french = 2;
    const area1Before = game.state.board[1].french;
    game.state.allocations = [{ order: 0, cubes: 1 }, { order: 1, cubes: 1 }];
    game.state.hands.french.push('desorden');
    game.playCard(SIDE.FRENCH, 'desorden');

    const before = game.toJSON();
    assert.throws(() => game.executeMovement(), /elección de España/);
    assert.deepEqual(game.toJSON(), before);

    game.chooseDisorderOrder(SIDE.SPANISH, {
      orderId: game.state.orders.spanish[0].orderId,
    });
    game.executeMovement();
    assert.equal(game.state.board[1].french, area1Before - 1);
    assert.equal(game.state.board[2].french, 1);
    assert.equal(game.state.orders.french.length, 1);
  });

  test('una entrada francesa exitosa conserva reservas y efectos activos por referencia', () => {
    const game = muratGame();
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [enterOrder(1)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'murat');

    const reservesRef = game.state.reserves;
    const gatesRef = game.state.reserves.gates;
    const effectsRef = game.state.effects;
    const joseBlasRef = game.state.effects.joseBlas = { area: 20, expiresAfterTurn: 99 };
    const gatesBefore = gatesRef[1];
    const boardBefore = game.state.board[1].french;
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);

    game.executeMovement();

    assert.strictEqual(game.state.reserves, reservesRef);
    assert.strictEqual(game.state.reserves.gates, gatesRef);
    assert.strictEqual(game.state.effects, effectsRef);
    assert.strictEqual(game.state.effects.joseBlas, joseBlasRef);
    assert.equal(gatesRef[1], gatesBefore - 2);
    assert.equal(game.state.board[1].french, boardBefore + 2);
    assert.equal(game.state.effects.muratActive, true);

    game.resolve();
    assert.equal(game.state.effects.muratActive, false);
  });

  test('la poda de Murat es atómica si falla una asignación posterior y permite recuperarse', () => {
    const game = muratGame();
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2));
    game.addOrder(SIDE.FRENCH, order(6, 7), { conditionedOn: 'murat' });
    game.startMovement();
    // La asignación pertenece a la orden que se podará; la ordinaria queda sin asignar.
    game.state.allocations = [{ order: 1, cubes: 1 }];

    const stateRef = game.state;
    const boardRef = game.state.board;
    const ordersRef = game.state.orders;
    const logRef = game.state.log;
    const reservesRef = game.state.reserves;
    const gatesRef = game.state.reserves.gates;
    const effectsRef = game.state.effects;
    const before = game.toJSON();

    assert.throws(() => game.executeMovement(), /no tiene asignación de cubos/);
    assert.strictEqual(game.state, stateRef);
    assert.strictEqual(game.state.board, boardRef);
    assert.strictEqual(game.state.orders, ordersRef);
    assert.strictEqual(game.state.log, logRef);
    assert.strictEqual(game.state.reserves, reservesRef);
    assert.strictEqual(game.state.reserves.gates, gatesRef);
    assert.strictEqual(game.state.effects, effectsRef);
    assert.deepEqual(game.toJSON(), before);

    // La recuperación debe usar la misma instancia y aplicar una salida de
    // un cubo desde los dos franceses iniciales del área 1.
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();
    assert.equal(game.state.board[1].french, 1);
    assert.equal(game.state.board[2].french, 1);
    assert.equal(game.state.orders.french.length, 1);

    const afterSuccess = game.toJSON();
    assert.equal(game.executeMovement(), false);
    assert.deepEqual(game.toJSON(), afterSuccess);
  });

  test('Murat activo se restaura y el turno siguiente vuelve a la normalidad', () => {
    const game = muratGame();
    game.startOrders();
    game.addOrder(SIDE.FRENCH, order(1, 2), { conditionedOn: 'murat' });
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'murat');
    const restored = Game.fromJSON(game.toJSON());
    assert.equal(restored.state.effects.muratActive, true);
    assert.equal(restored.state.orders.french[0].conditionedOn, 'murat');
    restored.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    restored.executeMovement();
    restored.resolve();
    restored.startOrders();
    restored.addOrder(SIDE.FRENCH, order(6, 7));
    assert.equal(restored.state.orders.french[0].conditionedOn, undefined);
  });
});
