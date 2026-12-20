import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE, enterOrder, order } from '../src/engine/index.js';

function movementGame(turn = 1) {
  const game = new Game({ seed: 101 });
  game.state.turn = turn;
  game.startOrders();
  return game;
}

function reveal(game, spanish = [], french = []) {
  game.writeOrders(SIDE.SPANISH, spanish);
  game.writeOrders(SIDE.FRENCH, french);
  game.startMovement();
}

describe('cancelaciones autorizadas de órdenes', () => {
  test('Las Heroínas del 2 de Mayo cancela una orden española inequívoca y la carta se consume', () => {
    const game = movementGame();
    reveal(game, [order(4, 3), order(8, 5)]);
    const selected = game.state.orders.spanish[1].orderId;
    game.state.hands.spanish.push('heroinas');

    game.playCard(SIDE.SPANISH, 'heroinas', { orderId: selected });

    assert.deepEqual(game.state.orders.spanish.map((o) => o.to), [3]);
    assert.deepEqual(game.state.hands.spanish, []);
    assert.deepEqual(game.state.discards.spanish, ['heroinas']);
  });

  test('Interceptadas solo cancela agrupación francesa antes del turno 10', () => {
    const game = movementGame(9);
    reveal(game, [], [order(1, 2), order(6, 5)]);
    const selected = game.state.orders.french[0].orderId;
    game.state.hands.spanish.push('ordenes_interceptadas');

    game.playCard(SIDE.SPANISH, 'ordenes_interceptadas', { orderId: selected });
    assert.equal(game.state.orders.french.length, 1);

    const late = movementGame(10);
    reveal(late, [], [order(1, 2)]);
    late.state.hands.spanish.push('ordenes_interceptadas');
    assert.throws(() => late.playCard(SIDE.SPANISH, 'ordenes_interceptadas', {
      orderId: late.state.orders.french[0].orderId,
    }), /hasta el turno 9/);
    assert.deepEqual(late.state.hands.spanish, ['ordenes_interceptadas']);
  });

  test('Paz, paz... que todo esta compuesto: solo en turno 10 y Francia elige una agrupación española', () => {
    const game = movementGame(10);
    reveal(game, [order(4, 3), order(8, 5)]);
    const selected = game.state.orders.spanish[0].orderId;
    game.state.hands.french.push('paz_paz');

    game.playCard(SIDE.FRENCH, 'paz_paz', { orderId: selected });
    assert.deepEqual(game.state.orders.spanish.map((o) => o.to), [5]);

    const early = movementGame(9);
    reveal(early, [order(4, 3)]);
    early.state.hands.french.push('paz_paz');
    assert.throws(() => early.playCard(SIDE.FRENCH, 'paz_paz', {
      orderId: early.state.orders.spanish[0].orderId,
    }), /desde el turno 10/);
  });

  test('Desorden deja la decisión en España y bloquea la ejecución por silencio', () => {
    const game = movementGame();
    reveal(game, [order(4, 3), order(8, 5)]);
    game.state.hands.french.push('desorden');

    game.playCard(SIDE.FRENCH, 'desorden');
    assert.equal(game.state.effects.cancellationPending.actor, SIDE.SPANISH);
    assert.throws(() => game.executeMovement(), /elección de España/);
    assert.throws(() => game.chooseDisorderOrder(SIDE.FRENCH, {
      orderId: game.state.orders.spanish[0].orderId,
    }), /corresponde a España/);

    const selected = game.state.orders.spanish[1].orderId;
    game.chooseDisorderOrder(SIDE.SPANISH, { orderId: selected });
    assert.equal(game.state.effects.cancellationPending, null);
    assert.equal(game.state.orders.spanish.length, 1);
  });

  test('Las entradas externas no son agrupaciones elegibles y las inválidas no consumen', () => {
    const game = movementGame(3);
    reveal(game, [], [enterOrder(1)]);
    game.state.hands.spanish.push('ordenes_interceptadas');
    assert.throws(() => game.playCard(SIDE.SPANISH, 'ordenes_interceptadas', {
      orderId: game.state.orders.french[0].orderId,
    }), /agrupación elegible/);
    assert.deepEqual(game.state.hands.spanish, ['ordenes_interceptadas']);
  });

  test('Desorden sin órdenes elegibles no crea una elección pendiente', () => {
    const game = movementGame();
    reveal(game, [], []);
    game.state.hands.french.push('desorden');
    game.playCard(SIDE.FRENCH, 'desorden');
    assert.equal(game.state.effects.cancellationPending, null);
    assert.equal(game.state.phase, PHASE.MOVEMENT);
  });

  test('turno 10: Desorden pendiente bloquea Paz y se conserva al restaurar', () => {
    const game = movementGame(10);
    reveal(game, [order(4, 3)]);
    game.state.hands.french.push('desorden');
    game.playCard(SIDE.FRENCH, 'desorden');

    const restored = Game.fromJSON(game.toJSON());
    restored.state.hands.french.push('paz_paz');
    assert.throws(
      () => restored.playCard(SIDE.FRENCH, 'paz_paz', {
        orderId: restored.state.orders.spanish[0].orderId,
      }),
      /mientras Desorden espera/,
    );
    assert.deepEqual(restored.state.orders.spanish.map((o) => o.to), [3]);
    assert.deepEqual(restored.state.hands.french, ['paz_paz']);

    restored.chooseDisorderOrder(SIDE.SPANISH, {
      orderId: restored.state.orders.spanish[0].orderId,
    });
    restored.executeMovement();
    assert.equal(restored.state.orders.spanish.length, 0);
  });

  test('asignación francesa legacy conserva la orden superviviente tras cancelar la primera', () => {
    const game = movementGame(9);
    reveal(game, [], [order(1, 2), order(6, 5)]);
    game.state.hands.spanish.push('ordenes_interceptadas');
    game.state.allocations = [{ order: 0, cubes: 1 }, { order: 1, cubes: 2 }];

    game.playCard(SIDE.SPANISH, 'ordenes_interceptadas', {
      orderId: game.state.orders.french[0].orderId,
    });
    game.executeMovement();

    assert.equal(game.state.board[6].french, 0);
    assert.equal(game.state.board[5].french, 2);
  });

  test('Las "Manolas" de la Puerta de Toledo cancela exactamente una entrada externa a 20 y no consume su reserva', () => {
    const game = movementGame(3);
    reveal(game, [], [enterOrder(20), enterOrder(1)]);
    game.state.hands.spanish.push('manolas');
    const cancelled = game.state.orders.french[0].orderId;
    const surviving = game.state.orders.french[1].orderId;
    const reservesBefore = { ...game.state.reserves.gates };

    game.commitFrenchAllocations([{ order: 0, cubes: 3 }, { order: 1, cubes: 2 }]);
    game.playCard(SIDE.SPANISH, 'manolas', { orderId: cancelled, spanishArea: 20 });
    game.executeMovement();

    assert.deepEqual(game.state.orders.french.map((o) => o.orderId), [surviving]);
    assert.equal(game.state.board[20].french, 0);
    assert.equal(game.state.reserves.gates[20], reservesBefore[20]);
    assert.equal(game.state.board[1].french, 4);
    assert.equal(game.state.reserves.gates[1], reservesBefore[1] - 2);
  });

  test('Las "Manolas" de la Puerta de Toledo no amplía elegibilidad: interior, otra puerta y orden ya cancelada son inválidos sin consumo', () => {
    const cases = [
      [order(1, 2), 20],
      [enterOrder(1), 20],
    ];
    for (const [frenchOrder, spanishArea] of cases) {
      const game = movementGame(3);
      reveal(game, [], [frenchOrder]);
      game.state.hands.spanish.push('manolas');
      assert.throws(() => game.playCard(SIDE.SPANISH, 'manolas', {
        orderId: game.state.orders.french[0].orderId,
        spanishArea,
      }), /entrada externa a la zona 20/);
      assert.deepEqual(game.state.hands.spanish, ['manolas']);
    }

    const game = movementGame(3);
    reveal(game, [], [enterOrder(20)]);
    game.state.hands.spanish.push('manolas');
    const orderId = game.state.orders.french[0].orderId;
    game.playCard(SIDE.SPANISH, 'manolas', { orderId, spanishArea: 20 });
    game.state.hands.spanish.push('manolas');
    assert.throws(() => game.playCard(SIDE.SPANISH, 'manolas', { orderId, spanishArea: 20 }), /no es una entrada/);
    assert.deepEqual(game.state.hands.spanish, ['manolas']);
  });

  test('Las "Manolas" de la Puerta de Toledo exige seleccionar presencia española, sin imponer que esté en 20', () => {
    const game = movementGame(3);
    reveal(game, [], [enterOrder(20)]);
    game.state.hands.spanish.push('manolas');
    assert.throws(() => game.playCard(SIDE.SPANISH, 'manolas', {
      orderId: game.state.orders.french[0].orderId,
    }), /unidad\/agrupación española/);
    assert.deepEqual(game.state.hands.spanish, ['manolas']);

    game.playCard(SIDE.SPANISH, 'manolas', {
      orderId: game.state.orders.french[0].orderId,
      spanishArea: 4,
    });
    assert.equal(game.state.orders.french.length, 0);
  });
});
