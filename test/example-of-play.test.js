// ============================================================
// Test de integración: reproduce el "EXAMPLE OF PLAY" del rulebook
// (turnos 1 y 2, que son internamente consistentes).
//
// Jugadores del ejemplo: Phil (español) e Isma vs Karsten (francés).
//
// ⚠️ Nota: los turnos 5+ del ejemplo tienen una inconsistencia aritmética
// (el francés mueve 6 cubos desde el área 15 cuando solo tenía 5), por lo
// que aquí solo se verifican los turnos 1-2. Ver DEVELOPMENT.md.
// ============================================================

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, SIDE, order } from '../src/engine/index.js';

describe('Example of Play — Turno 1', () => {
  function turn1() {
    const g = new Game({ seed: 42 });
    // Karsten elige Artillería y la juega de inmediato (visible toda la partida).
    g.setupStartingCards({ frenchCard: 'artilleria', playImmediately: true });
    assert.deepEqual(g.state.inPlay.french, ['artilleria']);
    assert.deepEqual(g.state.hands.spanish, ['jose_blas_molina']);

    // Fase de Órdenes
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(9, 14), order(15, 14), order(12, 14), order(17, 15)]);
    g.writeOrders(SIDE.FRENCH, [order(6, 7), order(19, 16)]);

    // Fase de Movimiento: Phil juega José Blas sobre su cubo del área 10.
    g.startMovement();
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    g.commitFrenchAllocations([
      { order: 0, cubes: 2 }, // 6→7 con 2 cubos
      { order: 1, cubes: 2 }, // 19→16 con 2 cubos
    ]);
    g.executeMovement();
    return g;
  }

  test('posiciones tras el movimiento español y francés', () => {
    const g = turn1();
    // España: 9, 12, 15 convergen en 14; 17 va a 15
    assert.equal(g.state.board[14].spanish, 3);
    assert.equal(g.state.board[15].spanish, 1);
    assert.equal(g.state.board[9].spanish, 0);
    assert.equal(g.state.board[12].spanish, 0);
    assert.equal(g.state.board[17].spanish, 0);
    // Francia: 6→7 y 19→16
    assert.equal(g.state.board[7].french, 2);
    assert.equal(g.state.board[16].french, 2);
    assert.equal(g.state.board[6].french, 0);
    assert.equal(g.state.board[19].french, 0);
    // El área 10 sigue contestada (cubo francés inicial + español protegido)
    assert.equal(g.state.board[10].french, 1);
    assert.equal(g.state.board[10].spanish, 1);
  });

  test('resolución: única zona contestada es la 10 y José Blas evita la baja', () => {
    const g = turn1();
    assert.deepEqual(g.contestedAreas(), [10]);
    // La fuerza francesa en el área 10 es 3 (1 cubo + Artillería) [nota del rulebook]
    assert.equal(g.strength(SIDE.FRENCH, 10), 3);
    g.resolve();
    // "there is no casualty assigned to the Spanish group"
    assert.equal(g.state.board[10].spanish, 1);
    assert.equal(g.state.board[10].french, 1);
    assert.equal(g.state.eliminated.spanish, 0);
    assert.equal(g.state.eliminated.french, 0);
    assert.ok(g.getLog().some((l) => l.msg.includes('José Blas Molina y Soriano protege')));
    // Avanzamos al turno 2 con iniciativa española (empate 0-0)
    assert.equal(g.state.turn, 2);
    assert.equal(g.state.initiative, SIDE.SPANISH);
  });
});

describe('Example of Play — Turno 2', () => {
  function turn2() {
    const g = new Game({ seed: 42 });
    g.setupStartingCards({ frenchCard: 'artilleria', playImmediately: true });

    // ---- TURNO 1 (según el ejemplo) ----
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(9, 14), order(15, 14), order(12, 14), order(17, 15)]);
    g.writeOrders(SIDE.FRENCH, [order(6, 7), order(19, 16)]);
    g.startMovement();
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    g.commitFrenchAllocations([{ order: 0, cubes: 2 }, { order: 1, cubes: 2 }]);
    g.executeMovement();
    g.resolve();

    // ---- TURNO 2, Preparación ----
    // Phil roba "Las Manolas"; Karsten roba "Colaboración" y la juega de
    // inmediato, haciendo que España descarte su única carta.
    // (Truco de test: metemos las cartas arriba del mazo para que sean deterministas.)
    g.state.decks.spanish.push('manolas');
    const spainDraw = g.draw(SIDE.SPANISH);
    assert.equal(spainDraw, 'manolas');

    g.state.decks.french.push('colaboracion');
    const franceDraw = g.draw(SIDE.FRENCH);
    assert.equal(franceDraw, 'colaboracion');
    g.playCard(SIDE.FRENCH, 'colaboracion', { discardCardId: 'manolas' });
    assert.deepEqual(g.state.hands.spanish, [], 'España debe haber descartado su única carta');

    // ---- TURNO 2, Órdenes ----
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(10, 17), order(8, 9), order(14, 12)]);
    // Francia: 16-15 (origen libre, no cuenta) + 11-12 y 7-9 (las 2 órdenes permitidas)
    g.writeOrders(SIDE.FRENCH, [order(16, 15), order(11, 12), order(7, 9)]);

    // ---- TURNO 2, Movimiento ----
    g.startMovement();
    // Karsten ve el movimiento español y decide llevar 1 solo cubo a 12.
    g.commitFrenchAllocations([
      { order: 0, cubes: 2 }, // 16→15
      { order: 1, cubes: 1 }, // 11→12 (¡a la segura, contra 3 españoles!)
      { order: 2, cubes: 2 }, // 7→9
    ]);
    g.executeMovement();
    return g;
  }

  test('movimientos ejecutados', () => {
    const g = turn2();
    // España: 10→17 (¡solo posible con José Blas!), 8→9, 14→12 (3 cubos)
    assert.equal(g.state.board[17].spanish, 1);
    assert.equal(g.state.board[10].spanish, 0);
    assert.equal(g.state.board[9].spanish, 1);
    assert.equal(g.state.board[12].spanish, 3);
    assert.equal(g.state.board[14].spanish, 0);
    assert.equal(g.state.board[8].spanish, 0);
    // Francia: 16→15 (2), 11→12 (1), 7→9 (2)
    assert.equal(g.state.board[15].french, 2);
    assert.equal(g.state.board[12].french, 1);
    assert.equal(g.state.board[9].french, 2);
    assert.equal(g.state.board[11].french, 1);
    assert.equal(g.state.board[16].french, 0);
    assert.equal(g.state.board[7].french, 0);
  });

  test('resolución: el español pierde sus cubos en 9 y 15; el francés pierde el de 12', () => {
    const g = turn2();
    // Tres zonas contestadas: 9, 15 y 12
    assert.deepEqual(g.contestedAreas().sort((a, b) => a - b), [9, 12, 15]);
    g.resolve();
    // Área 9: español 1 vs francés 2 → muere el español
    assert.equal(g.state.board[9].spanish, 0);
    assert.equal(g.state.board[9].french, 2);
    // Área 15: español 1 vs francés 2 → muere el español
    assert.equal(g.state.board[15].spanish, 0);
    assert.equal(g.state.board[15].french, 2);
    // Área 12: español 3 vs francés 1 → muere el francés
    assert.equal(g.state.board[12].french, 0);
    assert.equal(g.state.board[12].spanish, 3);
    // Bajas totales del turno 2
    assert.equal(g.state.eliminated.spanish, 2);
    assert.equal(g.state.eliminated.french, 1);
    // Iniciativa: Francia ha eliminado más (2 vs 1)
    assert.equal(g.state.initiative, SIDE.FRENCH);
    // José Blas expira tras la Movimiento del turno siguiente al de jugarse
    assert.equal(g.state.effects.joseBlas, null);
    assert.ok(!g.state.inPlay.spanish.includes('jose_blas_molina'));
    // Avanzamos al turno 3
    assert.equal(g.state.turn, 3);
  });
});
