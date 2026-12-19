import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, SIDE, cavalryOrder, order } from '../src/engine/index.js';

function cavalryGame() {
  const game = new Game({ seed: 31 });
  game.state.turn = 3;
  game.state.hands.french.push('caballeria');
  return game;
}

function movement(game, orders) {
  game.startOrders();
  game.writeOrders(SIDE.FRENCH, orders);
  game.startMovement();
}

describe('Caballería', () => {
  test('ejecuta una ruta explícita de dos tramos y permite destino ocupado', () => {
    const game = cavalryGame();
    movement(game, [cavalryOrder(11, 14, 15)]);
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    const initialFrenchAtDestination = game.state.board[15].french;
    game.executeMovement();

    assert.equal(game.state.board[11].french, 0);
    assert.equal(game.state.board[14].french, 0);
    assert.equal(game.state.board[15].french, initialFrenchAtDestination + 2);
  });

  test('la orden C exige intermedia y ambas adyacencias, sin inferir ruta', () => {
    const game = cavalryGame();
    game.startOrders();
    assert.throws(() => game.writeOrders(SIDE.FRENCH, [order(11, 15, null, {
      cavalry: true, conditionedOn: 'caballeria',
    })]), /intermedia|dos adyacencias/);
    assert.deepEqual(game.state.orders.french, []);
  });

  test('C 11→14→12 no exige una arista directa 11→12', () => {
    const game = cavalryGame();
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12)]);
    assert.equal(game.state.orders.french.length, 1);
  });

  test('una C inhabilitada por la intermedia no convierte el enfrentamiento en swap', () => {
    const game = cavalryGame();
    game.state.board[12] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12)]);
    game.writeOrders(SIDE.SPANISH, [order(12, 11), order(9, 14)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    game.executeMovement();

    assert.equal(game.state.board[11].french, 2);
    assert.equal(game.state.board[11].spanish, 1);
    assert.equal(game.state.board[14].spanish, 1);
    assert.equal(game.state.board[12].spanish, 0);
  });

  test('C válida en swap atraviesa la intermedia libre y resuelve el choque', () => {
    const game = cavalryGame();
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12)]);
    game.writeOrders(SIDE.SPANISH, [order(12, 11)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    game.executeMovement();

    assert.equal(game.state.board[11].french, 0);
    assert.equal(game.state.board[12].french, 2);
    assert.equal(game.state.board[12].spanish, 1);
  });

  test('C reevalúa la intermedia con swaps españoles perdidos, sin cancelar su contraorden', () => {
    const game = cavalryGame();
    // Despliegue limpio y explícito: C 11→14→12, choque ordinario 15→14
    // contra 14→15, y una orden española independiente 1→2.
    for (const area of Object.keys(game.state.board)) game.state.board[area] = { french: 0, spanish: 0 };
    game.state.board[11].french = 2;
    game.state.board[15].french = 1;
    game.state.board[12].spanish = 1;
    game.state.board[14].spanish = 1;
    game.state.board[1].spanish = 1;
    game.state.initiative = SIDE.FRENCH;

    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12), order(15, 14)]);
    game.writeOrders(SIDE.SPANISH, [order(12, 11), order(14, 15), order(1, 2)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }, { order: 1, cubes: 1 }]);
    game.executeMovement();

    // 14→15 española pierde el swap y permanece en 14; por eso C no avanza.
    // Su contraorden 12→11 y la orden ordinaria independiente 1→2 sí tienen
    // efecto español. La atomicidad conserva la cancelación del paquete C.
    assert.equal(game.state.board[14].spanish, 1);
    assert.equal(game.state.board[15].spanish, 0);
    assert.equal(game.state.board[12].spanish, 0);
    assert.equal(game.state.board[11].spanish, 1);
    assert.equal(game.state.board[1].spanish, 0);
    assert.equal(game.state.board[2].spanish, 1);
    assert.equal(game.state.board[11].french, 2);
    assert.equal(game.state.board[12].french, 0);
    assert.equal(game.state.board[15].french, 1);
    assert.equal(game.state.board[14].french, 0);
  });

  test('una C no puede comprometer parcialmente el grupo al ganar un swap', () => {
    const game = cavalryGame();
    game.state.initiative = SIDE.FRENCH;
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12)]);
    game.writeOrders(SIDE.SPANISH, [order(12, 11)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    const before = game.toJSON();

    assert.throws(() => game.executeMovement(), /agrupación completa|sin dividirla/);
    assert.deepEqual(game.toJSON(), before);
  });

  test('una C no atraviesa una intermedia que España no desocupó al cancelar su paquete', () => {
    const game = cavalryGame();
    game.state.board[14].spanish = 1;
    // El fixture deja Francia en 9 antes de escribir: 9→10 sigue siendo una
    // orden española estáticamente válida (España puede salir de una zona
    // contestada), pero falla durante la simulación porque el grupo de 1 no
    // puede salir completo y fuerza la cancelación atómica del paquete.
    game.state.board[9].french = 1;
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [cavalryOrder(11, 14, 12)]);
    game.writeOrders(SIDE.SPANISH, [order(14, 15), order(9, 10), order(12, 11)]);
    game.startMovement();
    game.playCard(SIDE.FRENCH, 'caballeria');
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    game.executeMovement();

    assert.equal(game.state.board[11].french, 2);
    assert.equal(game.state.board[12].spanish, 1);
    assert.equal(game.state.board[14].spanish, 1);
  });

  test('el grupo efectivo no puede superar 3 ni dividirse', () => {
    const game = cavalryGame();
    game.state.board[11].french = 4;
    movement(game, [cavalryOrder(11, 14, 15)]);
    assert.throws(() => game.playCard(SIDE.FRENCH, 'caballeria'), /entre 1 y 3/);

    const split = cavalryGame();
    movement(split, [cavalryOrder(11, 14, 15), order(11, 12)]);
    assert.throws(() => split.playCard(SIDE.FRENCH, 'caballeria'), /una sola orden/);
  });

  test('Caballería no consume el cupo ordinario francés', () => {
    const game = cavalryGame();
    movement(game, [order(1, 2), order(6, 5), cavalryOrder(11, 14, 15)]);
    assert.equal(game.state.orders.french.length, 3);
  });

  test('sin carta, las órdenes C condicionadas se podan sin mover ni consumir reservas', () => {
    const game = new Game({ seed: 32 });
    game.state.turn = 3;
    movement(game, [cavalryOrder(11, 14, 15)]);
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    const gatesBefore = { ...game.state.reserves.gates };
    game.executeMovement();

    assert.equal(game.state.board[11].french, 2);
    assert.deepEqual(game.state.reserves.gates, gatesBefore);
    assert.equal(game.state.orders.french.length, 0);
  });

  test('selección, cancelación y restauración conservan la identidad de la orden', () => {
    const game = cavalryGame();
    movement(game, [cavalryOrder(11, 14, 15)]);
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.FRENCH, 'caballeria', { orderId });
    const restored = Game.fromJSON(game.toJSON());
    assert.equal(restored.state.effects.caballeriaPending.orderId, orderId);
    assert.equal(restored.state.orders.french[0].orderId, orderId);
  });
});
