import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE, order, enterOrder } from '../src/engine/index.js';
import { areAdjacent } from '../src/engine/board.js';

function movementGame({ french = 0, spanish = 0, from = 12, to = 13 } = {}) {
  const game = new Game({ seed: 7 });
  game.state.board[from] = { french, spanish: 0 };
  game.state.board[to] = { french: 0, spanish };
  game.state.hands.spanish = ['tiesto_legrand'];
  game.startOrders();
  return { game, from, to };
}

describe('Un tiesto mata al hijo del General Legrand', () => {
  test('solo España lo juega tras revelar y una inválida no consume', () => {
    const game = new Game();
    game.state.hands.spanish = ['tiesto_legrand'];
    assert.throws(
      () => game.playCard(SIDE.SPANISH, 'tiesto_legrand'),
      /solo se juega en: movement/,
    );
    assert.deepEqual(game.state.hands.spanish, ['tiesto_legrand']);

    // La elegibilidad se prueba en Movimiento: origen francés, no contestado.
    game.state.board[12] = { french: 1, spanish: 0 };
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    assert.throws(() => game.playCard(SIDE.SPANISH, 'tiesto_legrand'), /no hay una agrupación francesa elegible/);
    assert.deepEqual(game.state.hands.spanish, ['tiesto_legrand']);
  });

  test('ignora entradas externas y no permite elegir a España', () => {
    const { game } = movementGame();
    game.state.turn = 3;
    game.writeOrders(SIDE.FRENCH, [enterOrder(1)]);
    game.startMovement();
    assert.throws(() => game.playCard(SIDE.SPANISH, 'tiesto_legrand', { orderId: 'french-1' }));
    assert.deepEqual(game.state.hands.spanish, ['tiesto_legrand']);
  });

  test('Francia elige por orderId, queda pendiente y guardar/restaurar conserva la elección', () => {
    const { game } = movementGame({ french: 2 });
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');
    assert.throws(() => game.executeMovement(), /elección de Francia/);
    assert.throws(() => game.chooseTiestoLegrandGroup(SIDE.SPANISH, { orderId }));
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId });

    const restored = Game.fromJSON(game.toJSON());
    assert.equal(restored.state.effects.tiestoPending.selectedOrderId, orderId);
    assert.throws(() => restored.resolve(), /Asignaciones francesas inválidas/);
    assert.equal(restored.state.phase, PHASE.MOVEMENT);
    assert.equal(restored.state.movementExecuted, false);
  });

  test('deja efectivamente 1 unidad, sin baja ni reserva, y no es retroactiva', () => {
    const { game } = movementGame({ french: 3 });
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    const before = { reserves: structuredClone(game.state.reserves), eliminated: structuredClone(game.state.eliminated) };
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId });
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    game.executeMovement();

    assert.equal(game.state.board[12].french, 1);
    assert.equal(game.state.board[13].french, 2);
    assert.deepEqual(game.state.reserves, before.reserves);
    assert.deepEqual(game.state.eliminated, before.eliminated);
  });

  test('una unidad y dos órdenes que no pueden dejar una no son elegibles', () => {
    const { game: one } = movementGame({ french: 1 });
    one.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    one.startMovement();
    assert.throws(() => one.playCard(SIDE.SPANISH, 'tiesto_legrand'));
    assert.deepEqual(one.state.hands.spanish, ['tiesto_legrand']);

    const { game: split } = movementGame({ french: 2 });
    split.writeOrders(SIDE.FRENCH, [order(12, 13), order(12, 14)]);
    split.startMovement();
    assert.throws(() => split.playCard(SIDE.SPANISH, 'tiesto_legrand'));
    assert.deepEqual(split.state.hands.spanish, ['tiesto_legrand']);
  });

  test('rechaza asignación insuficiente antes de mutar y permite corregirla', () => {
    const { game } = movementGame({ french: 3 });
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');

    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    assert.throws(
      () => game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId }),
      /exactamente grupo−1/,
    );
    assert.equal(game.state.effects.tiestoPending.selectedOrderId, null);
    assert.deepEqual(game.state.allocations, [{ order: 0, orderId, cubes: 1 }]);
    assert.equal(game.state.board[12].french, 3);
    assert.equal(game.state.movementExecuted, false);

    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId });
    game.executeMovement();
    assert.equal(game.state.board[12].french, 1);
    assert.equal(game.state.board[13].french, 2);
    assert.equal(game.state.movementExecuted, true);
  });

  test('rechazo de Tiesto tras perder un swap es atómico y no permite reintento', () => {
    const { game } = movementGame({ french: 3, spanish: 2, from: 12, to: 13 });
    // Las dos zonas parten limpias para sus respectivos bandos y son adyacentes.
    assert.deepEqual(game.state.board[12], { french: 3, spanish: 0 });
    assert.deepEqual(game.state.board[13], { french: 0, spanish: 2 });
    assert.equal(areAdjacent(12, 13), true);
    game.state.initiative = SIDE.SPANISH;
    game.writeOrders(SIDE.SPANISH, [order(13, 12)]);
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId });

    // La asignación es estructuralmente válida. El error solo aparece al
    // adjudicar el choque: 2 franceses contra 2 españoles → gana España por
    // iniciativa y la agrupación francesa no puede dejar 1 en el origen.
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    const beforeExecuteRejection = game.toJSON();
    assert.throws(
      () => game.executeMovement(),
      /Asignaciones francesas inválidas: Un tiesto: la agrupación del área 12 no puede dejar exactamente 1 unidad en el origen/,
    );
    assert.deepEqual(game.toJSON(), beforeExecuteRejection);

    const beforeResolveRejection = game.toJSON();
    assert.throws(
      () => game.resolve(),
      /Asignaciones francesas inválidas: Un tiesto: la agrupación del área 12 no puede dejar exactamente 1 unidad en el origen/,
    );
    assert.deepEqual(game.toJSON(), beforeResolveRejection);
  });

  test('contraste: Tiesto permite el swap que gana Francia', () => {
    const { game } = movementGame({ french: 3, spanish: 1, from: 12, to: 13 });
    assert.deepEqual(game.state.board[12], { french: 3, spanish: 0 });
    assert.deepEqual(game.state.board[13], { french: 0, spanish: 1 });
    game.writeOrders(SIDE.SPANISH, [order(13, 12)]);
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId });
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);

    game.executeMovement();
    assert.equal(game.state.movementExecuted, true);
    assert.deepEqual(game.state.board[12], { french: 1, spanish: 0 });
    assert.deepEqual(game.state.board[13], { french: 2, spanish: 1 });
  });

  test('suma asignaciones de varias órdenes de la agrupación seleccionada', () => {
    const { game } = movementGame({ french: 3 });
    game.writeOrders(SIDE.FRENCH, [order(12, 13), order(12, 14)]);
    game.startMovement();
    const [first, second] = game.state.orders.french.map(({ orderId }) => orderId);
    game.playCard(SIDE.SPANISH, 'tiesto_legrand');
    game.chooseTiestoLegrandGroup(SIDE.FRENCH, { orderId: first });
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }, { order: 1, cubes: 1 }]);
    game.executeMovement();
    assert.equal(game.state.board[12].french, 1);
    assert.equal(game.state.board[13].french, 1);
    assert.equal(game.state.board[14].french, 1);
    assert.equal(game.state.movementExecuted, true);
    assert.equal(game.state.orders.french[1].orderId, second);
  });
});
