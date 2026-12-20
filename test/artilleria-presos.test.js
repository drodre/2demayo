import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE, order } from '../src/engine/index.js';

describe('segunda tanda: Artillería y Presos', () => {
  test('Artillería da +2 y hace inmunes a los franceses de 10', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[10] = { french: 1, spanish: 4 };
    game.state.phase = PHASE.RESOLUTION;
    game.state.movementExecuted = true;

    assert.equal(game.strength(SIDE.FRENCH, 10), 3);
    assert.equal(game.strength(SIDE.SPANISH, 10), 4);
    game.resolve();
    assert.equal(game.state.board[10].french, 1);
    assert.equal(game.state.eliminated.french, 0);
  });

  test('control simultáneo bloquea 15/16 y 9↔17, sin bloquear órdenes francesas', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15].french = 1;
    game.state.board[16].french = 1;
    game.state.board[9].spanish = 1;
    game.state.board[17].spanish = 1;
    const spanishAt17Before = game.state.board[17].spanish;
    game.state.board[12].french = 1;
    game.state.board[12].spanish = 0;
    game.state.turn = 1;
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 17)]);
    game.writeOrders(SIDE.FRENCH, [order(12, 13)]);
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();

    assert.equal(game.state.board[9].spanish, 1);
    assert.equal(game.state.board[17].spanish, spanishAt17Before);
    assert.equal(game.state.board[12].french, 0);
    assert.equal(game.state.board[13].french, 1);
  });

  test('Presos exime solo la orden anunciada y puede omitir Resolución de su zona', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 15)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', {
      area: 15, groupArea: 9, omitResolution: true,
    });
    game.executeMovement();

    assert.equal(game.state.board[15].spanish, 1);
    assert.equal(game.state.effects.presosSelection.area, 15);
    game.resolve();
    assert.equal(game.state.effects.presosSelection, null);
  });

  test('Presos no permite entrar cuando el grupo crece por una orden previa', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[8] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 2 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(8, 9), order(9, 15)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 1, area: 15, omitResolution: true });
    game.executeMovement();

    assert.equal(game.state.board[8].spanish, 1);
    assert.equal(game.state.board[9].spanish, 2);
    assert.equal(game.state.board[15].spanish, 0);
    assert.equal(game.state.effects.presosSelection.omitResolution, false);
  });

  test('Presos valida el tamaño proyectado aunque pierda un swap', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 4, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[8] = { french: 0, spanish: 2 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(8, 9), order(9, 15)]);
    game.writeOrders(SIDE.FRENCH, [order(15, 9)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 1, area: 15, omitResolution: true });
    game.commitFrenchAllocations([{ order: 0, cubes: 4 }]);
    game.executeMovement();

    assert.equal(game.state.board[8].spanish, 2);
    assert.equal(game.state.board[9].spanish, 1);
    assert.equal(game.state.board[15].spanish, 0);
    assert.equal(game.state.effects.presosActive, false);
    assert.equal(game.state.effects.presosSelection.omitResolution, false);
    assert.equal(game.state.board[15].french, 0);
    assert.equal(game.state.board[9].french, 4);
  });

  test('Presos de la Cárcel Real: una cadena 1→1→1 proyecta 3, cancela aunque pierda el swap y no omite Resolución', () => {
    const game = new Game();
    game.state.board[5] = { french: 0, spanish: 1 };
    game.state.board[8] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.board[15] = { french: 4, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(5, 8), order(8, 9), order(9, 15)]);
    game.writeOrders(SIDE.FRENCH, [order(15, 9)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 2, area: 15, omitResolution: true });
    game.commitFrenchAllocations([{ order: 0, cubes: 4 }]);
    game.executeMovement();

    // A diferencia del caso directo 1→2, la cadena llega a 3: Presos no
    // puede activarse, el paquete español es atómico y el swap sí se resuelve.
    assert.equal(game.state.board[5].spanish, 1);
    assert.equal(game.state.board[8].spanish, 1);
    assert.equal(game.state.board[9].spanish, 1);
    assert.equal(game.state.board[15].spanish, 0);
    assert.equal(game.state.effects.presosActive, false);
    assert.equal(game.state.effects.presosSelection.omitResolution, false);
    assert.equal(game.state.board[15].french, 0);
    assert.equal(game.state.board[9].french, 4);
    assert.ok(game.getLog().some((l) => l.msg.includes('CANCELA el paquete español')));
  });

  test('Presos permite el tamaño proyectado 1→2 y activa su efecto al ejecutar', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[8] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(8, 9), order(9, 15)]);
    game.writeOrders(SIDE.FRENCH, [order(15, 9)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 1, area: 15, omitResolution: true });
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();

    assert.equal(game.state.board[8].spanish, 0);
    assert.equal(game.state.board[9].spanish, 0);
    assert.equal(game.state.board[15].spanish, 2);
    assert.equal(game.state.effects.presosActive, true);
    assert.equal(game.state.effects.presosSelection.omitResolution, true);
    assert.equal(game.state.board[15].french, 1);
  });

  test('Presos conserva la orden seleccionada al cancelar otra orden', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[8] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel', 'heroinas'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(8, 9), order(9, 15)]);
    game.startMovement();
    const firstOrderId = game.state.orders.spanish[0].orderId;
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 1, area: 15 });
    game.playCard(SIDE.SPANISH, 'heroinas', { orderId: firstOrderId });
    game.executeMovement();

    assert.equal(game.state.board[15].spanish, 1);
    assert.equal(game.state.effects.presosActive, true);
  });

  test('Presos restaurado por índice conserva la superviviente al cancelar una orden anterior', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[8] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(8, 9), order(9, 15)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', {
      order: 1, area: 15, omitResolution: true,
    });

    const snapshot = game.toJSON();
    snapshot.state.orders.spanish.forEach((movementOrder) => delete movementOrder.orderId);
    delete snapshot.state.effects.presosSelection.orderId;
    snapshot.state.hands.spanish.push('heroinas');

    const restored = Game.fromJSON(snapshot);
    restored.playCard(SIDE.SPANISH, 'heroinas', {
      orderId: restored.state.orders.spanish[0].orderId,
    });
    restored.executeMovement();

    assert.equal(restored.state.board[15].spanish, 1);
    assert.equal(restored.state.effects.presosActive, true);
    assert.equal(restored.state.effects.presosSelection.order, 0);
    assert.equal(restored.state.effects.presosSelection.omitResolution, true);
  });

  test('Presos se invalida si se cancela la orden seleccionada', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel', 'heroinas'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 15)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 0, area: 15 });
    game.playCard(SIDE.SPANISH, 'heroinas', {
      orderId: game.state.orders.spanish[0].orderId,
    });
    game.executeMovement();

    assert.equal(game.state.board[9].spanish, 1);
    assert.equal(game.state.board[15].spanish, 0);
    assert.equal(game.state.effects.presosSelection, null);
  });

  test('Presos no se anuncia ni consume con una agrupación ya mayor de 2', () => {
    const game = new Game();
    game.state.board[9].spanish = 3;
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 15)]);
    game.startMovement();

    assert.throws(
      () => game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 0, area: 15 }),
      /agrupación seleccionada.*máximo 2 efectivos/,
    );
    assert.deepEqual(game.state.hands.spanish, ['presos_carcel']);
  });

  test('Presos expira antes del turno 9 y no se consume con destino/grupo ambiguo', () => {
    const game = new Game();
    game.state.turn = 9;
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 15)]);
    game.startMovement();
    assert.throws(
      () => game.playCard(SIDE.SPANISH, 'presos_carcel', { area: 15, groupArea: 9 }),
      /solo es jugable hasta el turno 8/,
    );
    assert.deepEqual(game.state.hands.spanish, ['presos_carcel']);
  });

  test('Un swap bloqueado por Artillería no cuenta el encuentro: 9→17', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.board[17] = { french: 1, spanish: 0 };
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 17)]);
    game.writeOrders(SIDE.FRENCH, [order(17, 9)]);
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();

    assert.equal(game.state.board[9].spanish, 1);
    assert.equal(game.state.board[17].french, 0);
    assert.equal(game.state.board[9].french, 1);
    assert.ok(game.getLog().some((l) => l.msg.includes('bloquea esa ruta')));
  });

  test('Un swap bloqueado por Artillería no cuenta el encuentro: 17→9', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[17] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 1, spanish: 0 };
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(17, 9)]);
    game.writeOrders(SIDE.FRENCH, [order(9, 17)]);
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    game.executeMovement();

    assert.equal(game.state.board[17].spanish, 1);
    assert.equal(game.state.board[9].french, 0);
    assert.equal(game.state.board[17].french, 1);
  });

  test('Presos solo exime su orden concreta, no el enlace 9↔17', () => {
    const game = new Game();
    game.state.inPlay.french = ['artilleria'];
    game.state.board[15] = { french: 1, spanish: 0 };
    game.state.board[16] = { french: 1, spanish: 0 };
    game.state.board[12] = { french: 0, spanish: 1 };
    game.state.board[9] = { french: 0, spanish: 1 };
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(12, 15), order(9, 17)]);
    game.startMovement();
    game.playCard(SIDE.SPANISH, 'presos_carcel', { order: 0, area: 15 });
    game.executeMovement();

    // El paquete español completo se cancela por la orden 9↔17 bloqueada;
    // la exención no se propaga a esa orden ni la convierte en swap válido.
    assert.equal(game.state.board[12].spanish, 1);
    assert.equal(game.state.board[9].spanish, 1);
  });

  test('Presos no se consume con destino/grupo ambiguo ni después de ejecutar Movimiento', () => {
    const game = new Game();
    game.state.hands.spanish = ['presos_carcel'];
    game.startOrders();
    game.writeOrders(SIDE.SPANISH, [order(9, 15)]);
    game.startMovement();
    assert.throws(
      () => game.playCard(SIDE.SPANISH, 'presos_carcel', { area: 16, groupArea: 9 }),
      /requiere una única orden española del grupo y destino elegidos/,
    );
    assert.deepEqual(game.state.hands.spanish, ['presos_carcel']);
    game.executeMovement();
    assert.throws(
      () => game.playCard(SIDE.SPANISH, 'presos_carcel', { area: 15, groupArea: 9 }),
      /antes de ejecutar/,
    );
    assert.deepEqual(game.state.hands.spanish, ['presos_carcel']);
  });
});
