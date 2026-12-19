import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, PHASE, SIDE } from '../src/engine/index.js';

function resolutionGame(area = 5) {
  const game = new Game();
  game.state.phase = PHASE.RESOLUTION;
  game.state.movementExecuted = true;
  game.state.hands.french = ['fuego_cerrado'];
  game.state.board[area] = { french: 2, spanish: 3 };
  return game;
}

describe('Fuego Cerrado', () => {
  test('repite solo la zona elegida y causa bajas con los supervivientes', () => {
    const game = resolutionGame(5);
    game.state.board[6] = { french: 2, spanish: 3 };
    const before = {
      eliminatedFrench: game.state.eliminated.french,
      area5French: game.state.board[5].french,
      area6French: game.state.board[6].french,
    };
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });

    game.resolve();

    assert.equal(game.state.eliminated.french - before.eliminatedFrench, 3);
    assert.equal(before.area5French - game.state.board[5].french, 2);
    assert.equal(before.area6French - game.state.board[6].french, 1);
    assert.equal(game.state.board[5].french, 0);
    assert.equal(game.state.board[6].french, 1);
    assert.equal(game.getLog().filter((entry) => entry.msg.startsWith('Resolución área 5:')).length, 2);
    assert.equal(game.getLog().filter((entry) => entry.msg.startsWith('Resolución área 6:')).length, 1);
  });

  test('no repite si la primera Resolución elimina un bando', () => {
    const game = resolutionGame(5);
    game.state.board[5] = { french: 1, spanish: 3 };
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });

    game.resolve();

    assert.equal(game.state.board[5].french, 0);
    assert.equal(game.getLog().filter((entry) => entry.msg.startsWith('Resolución área 5:')).length, 1);
  });

  test('rechaza bando, fase, zona no contestada y Presos sin mutar', () => {
    const game = resolutionGame(5);
    const before = game.toJSON();
    assert.throws(() => game.playCard(SIDE.SPANISH, 'fuego_cerrado', { area: 5 }));
    assert.deepEqual(game.toJSON(), before);

    assert.throws(() => game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 4 }));
    assert.deepEqual(game.toJSON(), before);

    game.state.effects.presosSelection = { area: 5, omitResolution: true };
    const beforePresos = game.toJSON();
    assert.throws(() => game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 }));
    assert.deepEqual(game.toJSON(), beforePresos);
  });

  test('rechaza la fase inválida real sin consumir ni mutar el estado', () => {
    const game = resolutionGame(5);
    game.state.phase = PHASE.PREPARATION;
    const before = game.toJSON();

    assert.throws(() => game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 }));
    assert.deepEqual(game.toJSON(), before);
  });

  test('Ruiz termina en la primera pasada y no se ejecuta la segunda', () => {
    const game = resolutionGame(5);
    game.state.eliminated.french = 2;
    game.state.effects.spanishVictory = { cards: ['jacinto_ruiz'] };
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });

    game.resolve();

    assert.equal(game.state.phase, PHASE.GAME_OVER);
    assert.equal(game.state.eliminated.french, 3);
    assert.equal(game.getLog().filter((entry) => entry.msg.startsWith('Resolución área 5:')).length, 1);
    assert.equal(game.getLog().filter((entry) => entry.msg === '=== Victoria inmediata de España: 3 unidades francesas eliminadas ===').length, 1);
  });

  test('Ruiz también puede terminar al causar la baja de la segunda pasada', () => {
    const game = resolutionGame(5);
    game.state.eliminated.french = 1;
    game.state.effects.spanishVictory = { cards: ['jacinto_ruiz'] };
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });

    game.resolve();

    assert.equal(game.state.phase, PHASE.GAME_OVER);
    assert.equal(game.state.eliminated.french, 3);
    assert.equal(game.getLog().filter((entry) => entry.msg.startsWith('Resolución área 5:')).length, 2);
    assert.equal(game.getLog().filter((entry) => entry.msg === '=== Victoria inmediata de España: 3 unidades francesas eliminadas ===').length, 1);
  });

  test('incluir la segunda pasada puede cambiar la iniciativa', () => {
    const repeated = resolutionGame(5);
    repeated.state.board[6] = { french: 3, spanish: 2 };
    repeated.state.eliminatedBy = { french: 2, spanish: 1 };
    repeated.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });
    repeated.resolve();

    const single = resolutionGame(5);
    single.state.board[6] = { french: 3, spanish: 2 };
    single.state.eliminatedBy = { french: 2, spanish: 1 };
    single.resolve();

    assert.equal(single.state.initiative, SIDE.FRENCH);
    assert.equal(repeated.state.initiative, SIDE.SPANISH);
  });

  test('la elección de Fuego Cerrado se conserva al restaurar la partida', () => {
    const game = resolutionGame(5);
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 5 });
    const restored = Game.fromJSON(game.toJSON());

    restored.resolve();

    assert.equal(restored.state.eliminated.french, 2);
    assert.equal(restored.state.effects.fuegoCerrado, null);
  });

  test('Artillería y bonus de Resolución se aplican de nuevo sin duplicar consumos', () => {
    const game = resolutionGame(10);
    game.state.inPlay.french = ['artilleria'];
    game.state.effects.resolutionBonuses.french = { area: 10, value: 1, cardId: 'tropas_elite' };
    game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 10 });

    game.resolve();

    assert.equal(game.state.board[10].french, 2);
    assert.equal(game.state.eliminated.french, 0);
    assert.equal(game.state.effects.resolutionBonuses.french, null);
  });
});
