import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE, enterOrder } from '../src/engine/index.js';

describe('Movimiento y restauración compatibles', () => {
  test('una entrada francesa real solo se ejecuta una vez', () => {
    const game = new Game({ seed: 7 });
    game.state.turn = 3;
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [enterOrder(1)]);
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);

    const initialFrench = game.state.board[1].french;
    const initialGateReserve = game.state.reserves.gates[1];
    assert.equal(initialFrench, 2);
    assert.equal(game.executeMovement(), true);
    assert.equal(game.state.board[1].french, initialFrench + 2);
    assert.equal(game.state.reserves.gates[1], initialGateReserve - 2);
    assert.equal(game.state.reserves.gates[1], 3);
    const afterFirstExecution = JSON.parse(JSON.stringify(game.state));

    assert.equal(game.executeMovement(), false);
    assert.deepEqual(game.state, afterFirstExecution);
  });

  test('resolve() ejecuta las órdenes pendientes antes de resolver', () => {
    const game = new Game({ seed: 8 });
    game.state.turn = 3;
    game.startOrders();
    game.writeOrders(SIDE.FRENCH, [enterOrder(6)]);
    game.startMovement();
    game.commitFrenchAllocations([{ order: 0, cubes: 1 }]);

    game.resolve();

    assert.equal(game.state.board[6].french, 3);
    assert.equal(game.state.turn, 4);
    assert.equal(game.state.phase, PHASE.PREPARATION);
  });

  test('conserva una Resolución actual válida y sus bonus', () => {
    const game = new Game({ seed: 9 });
    game.startOrders();
    game.startMovement();
    game.executeMovement();
    game.startResolution();
    game.state.effects.resolutionBonuses = {
      french: { area: 10, value: 1, cardId: 'tropas_elite' },
      spanish: null,
    };

    const restored = Game.fromJSON(game.toJSON());

    assert.equal(restored.state.movementExecuted, true);
    assert.deepEqual(restored.state.effects.resolutionBonuses, {
      french: { area: 10, value: 1, cardId: 'tropas_elite' },
      spanish: null,
    });
  });

  test('restaura una Resolución antigua no ambigua', () => {
    const game = new Game({ seed: 10 });
    game.state.phase = PHASE.RESOLUTION;
    game.state.orders = { french: [], spanish: [] };
    game.state.allocations = [];
    delete game.state.movementExecuted;

    const restored = Game.fromJSON(game.toJSON());

    assert.equal(restored.state.movementExecuted, true);
  });

  test('rechaza un Movimiento antiguo con órdenes o asignaciones potencialmente pendientes', () => {
    const game = new Game({ seed: 11 });
    game.state.phase = PHASE.MOVEMENT;
    game.state.orders = { french: [enterOrder(1)], spanish: [] };
    game.state.allocations = [{ order: 0, cubes: 2 }];
    delete game.state.movementExecuted;

    assert.throws(
      () => Game.fromJSON(game.toJSON()),
      /Partida antigua ambigua.*carga rechazada/,
    );
  });

  test('rechaza una Resolución antigua con órdenes potencialmente pendientes', () => {
    const game = new Game({ seed: 12 });
    game.state.phase = PHASE.RESOLUTION;
    game.state.orders = { french: [enterOrder(1)], spanish: [] };
    delete game.state.movementExecuted;

    assert.throws(
      () => Game.fromJSON(game.toJSON()),
      /Partida antigua ambigua.*carga rechazada/,
    );
  });
});
