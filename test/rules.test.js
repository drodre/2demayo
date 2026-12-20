// ============================================================
// Tests de reglas del motor "2 de Mayo".
// Cada test referencia la regla del rulebook que verifica
// (ver REGLAS-EXTRAIDAS.md). Ejecutar: npm test
// ============================================================

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  Game, SIDE, PHASE, MAX_TURN,
  neighbors, areAdjacent, isGate, AREA_IDS, ADJACENCY, BOARD_EDGE_PAIRS,
  BOARD_GAME_ONLY_EDGES, BOARD_LOCATIONS,
  order, enterOrder,
} from '../src/engine/index.js';

/** Partica estándar con Artillería jugada de inmediato por Francia. */
function newGame() {
  const g = new Game({ seed: 42 });
  g.setupStartingCards({ frenchCard: 'artilleria', playImmediately: true });
  return g;
}

/** Avanza a una fase concreta saltándose el flujo (para tests unitarios). */
function setPhase(g, phase) {
  g.state.phase = phase;
}

// ------------------------------------------------------------

describe('Puesta en escena [CONFIRMADO]', () => {
  test('despliegue inicial francés', () => {
    const g = newGame();
    assert.equal(g.state.board[1].french, 2);
    assert.equal(g.state.board[6].french, 2);
    assert.equal(g.state.board[10].french, 1);
    assert.equal(g.state.board[11].french, 2);
    assert.equal(g.state.board[19].french, 2);
    assert.equal(g.totalCubes(SIDE.FRENCH), 9);
  });

  test('despliegue inicial español', () => {
    const g = newGame();
    for (const area of [4, 8, 9, 10, 12, 15, 17, 20]) {
      assert.equal(g.state.board[area].spanish, 1, `área ${area}`);
    }
    assert.equal(g.totalCubes(SIDE.SPANISH), 8);
  });

  test('reservas: 5 cubos por puerta + reserved de reclutamiento', () => {
    const g = newGame();
    for (const gate of [1, 6, 16, 20]) {
      assert.equal(g.state.reserves.gates[gate], 5);
    }
    assert.equal(g.state.reserves.red, 2);
    assert.equal(g.state.reserves.blue, 1);
  });

  test('cartas iniciales: España José Blas a mano; Francia elige y la otra vuelve al mazo', () => {
    const g = newGame();
    assert.deepEqual(g.state.hands.spanish, ['jose_blas_molina']);
    assert.equal(g.state.decks.spanish.length, 10);
    assert.deepEqual(g.state.inPlay.french, ['artilleria']);
    assert.equal(g.state.decks.french.length, 11); // 11 - artillería + murat devuelta
    assert.equal(g.state.hands.french.length, 0);
  });

  test('el francés solo puede elegir Artillería o Murat', () => {
    const g = new Game({ seed: 1 });
    assert.throws(() => g.setupStartingCards({ frenchCard: 'turba' }));
  });

  test('iniciativa por defecto: española', () => {
    const g = newGame();
    assert.equal(g.state.initiative, SIDE.SPANISH);
  });
});

describe('Tablero', () => {
  test('adyacencias del área 4 [CONFIRMADO explícito en las reglas]', () => {
    assert.deepEqual(neighbors(4).sort(), [2, 3, 5, 8]);
  });

  test('adyacencias derivadas de los ejemplos', () => {
    assert.ok(areAdjacent(9, 14));
    assert.ok(areAdjacent(11, 12));
    assert.ok(areAdjacent(17, 15));
    assert.ok(!areAdjacent(4, 7)); // el rulebook dice explícitamente que NO
  });

  test('adyacencias completas según la referencia visual y el enlace 7↔9', () => {
    const expected = {
      1: [2],
      2: [3, 4, 8],
      3: [4],
      4: [5, 8],
      5: [6, 7, 8, 9, 14],
      6: [7],
      7: [9, 14],
      8: [9, 10],
      9: [10, 14, 15, 17],
      10: [17],
      11: [12, 13, 14],
      12: [13, 14, 15, 16],
      13: [16],
      14: [15],
      15: [16, 17, 18],
      16: [18, 19],
      17: [18, 20],
      18: [19, 20, 21],
      19: [21],
      20: [21],
      21: [],
    };
    const expectedPairs = Object.entries(expected).flatMap(([origin, destinations]) =>
      destinations.map((destination) => [Number(origin), destination]),
    );
    const actualPairs = AREA_IDS.flatMap((origin) =>
      neighbors(origin)
        .filter((destination) => destination > origin)
        .map((destination) => [origin, destination]),
    );
    assert.deepEqual(actualPairs, expectedPairs);
  });

  test('tablero físico: 21 áreas, enlaces simétricos sin duplicados ni autoenlaces', () => {
    assert.equal(AREA_IDS.length, 21);
    assert.equal(new Set(BOARD_EDGE_PAIRS.map(([a, b]) => `${a}-${b}`)).size, BOARD_EDGE_PAIRS.length);
    for (const area of AREA_IDS) {
      assert.equal(new Set(ADJACENCY[area]).size, ADJACENCY[area].length);
      assert.ok(!ADJACENCY[area].includes(area));
      for (const neighbor of ADJACENCY[area]) assert.ok(areAdjacent(neighbor, area));
    }
    assert.ok(areAdjacent(7, 9));
    assert.deepEqual(BOARD_GAME_ONLY_EDGES, [[7, 9]]);
  });

  test('ubicación visual: Puerta de Atocha separada de las puertas reglamentarias', () => {
    assert.deepEqual(BOARD_LOCATIONS[13].outsideLabels[0], {
      text: 'Puerta de Atocha',
      position: 'a la derecha del número 13',
      outsideEnclosure: true,
    });
    for (const gate of [1, 6, 16, 20]) assert.ok(isGate(gate));
    assert.ok(!isGate(13));
  });
});

describe('Validación de órdenes (fase de Órdenes)', () => {
  test('rechaza órdenes a áreas no adyacentes', () => {
    const g = newGame();
    g.startOrders();
    assert.throws(() => g.writeOrders(SIDE.SPANISH, [order(4, 7)]));
  });

  test('rechaza órdenes desde áreas sin grupo propio', () => {
    const g = newGame();
    g.startOrders();
    assert.throws(() => g.writeOrders(SIDE.SPANISH, [order(1, 2)])); // sin españoles en 1
  });

  test('los grupos españoles NO se dividen sin La Turba [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[4].spanish = 3;
    g.startOrders();
    g.addOrder(SIDE.SPANISH, order(4, 5));
    assert.throws(() => g.addOrder(SIDE.SPANISH, order(4, 8))); // segunda orden desde 4
    assert.throws(() => g.addOrder(SIDE.SPANISH, order(4, 5, 1))); // nº de cubos sin Turba
  });

  test('con La turba se dispersa el español puede dividir indicando cubos [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[4].spanish = 3;
    g.state.hands.french = ['turba'];
    g.playCard(SIDE.FRENCH, 'turba'); // se juega en Preparación (inmediatamente)
    assert.equal(g.state.effects.turbaActive, true);
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5, 2), order(4, 8, 1)]);
    assert.equal(g.state.orders.spanish.length, 2);
  });

  test('La Turba acepta una salida parcial y cuenta el remanente como segundo grupo', () => {
    const g = newGame();
    g.state.board[4].spanish = 3;
    g.state.hands.french = ['turba'];
    g.playCard(SIDE.FRENCH, 'turba');
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5, 1)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[4].spanish, 2);
    assert.equal(g.state.board[5].spanish, 1);
  });

  test('La Turba rechaza dos salidas si dejan remanente: serían tres grupos', () => {
    const g = newGame();
    g.state.board[4].spanish = 4;
    g.state.hands.french = ['turba'];
    g.playCard(SIDE.FRENCH, 'turba');
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5, 1), order(4, 8, 1)]);
    assert.throws(() => g.startMovement(), /remanente.*segundo grupo/);
  });

  test('La Turba: la división no puede superar el grupo', () => {
    const g = newGame();
    g.state.board[4].spanish = 3;
    g.state.hands.french = ['turba'];
    g.playCard(SIDE.FRENCH, 'turba');
    g.startOrders();
    g.addOrder(SIDE.SPANISH, order(4, 5, 2));
    assert.throws(() => g.addOrder(SIDE.SPANISH, order(4, 8, 2))); // 2+2 > 3
  });

  test('La Turba permite una sola división y exactamente dos salidas', () => {
    const g = newGame();
    g.state.board[4].spanish = 3;
    g.state.board[8].spanish = 1;
    g.state.hands.french = ['turba'];
    g.playCard(SIDE.FRENCH, 'turba');
    g.startOrders();
    g.addOrder(SIDE.SPANISH, order(4, 5, 1));
    g.addOrder(SIDE.SPANISH, order(4, 8, 2));
    assert.throws(() => g.addOrder(SIDE.SPANISH, order(4, 3, 1)));
    assert.throws(() => g.addOrder(SIDE.SPANISH, order(8, 9, 1)));
  });

  test('Francia: límite de 2 órdenes [CONFIRMADO]', () => {
    const g = newGame();
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(6, 7), order(11, 12)]);
    assert.throws(() => g.addOrder(SIDE.FRENCH, order(19, 16))); // tercera orden contada
  });

  test('Francia: las órdenes que originan en 14/15/16 no cuentan para el límite [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[14].french = 5;
    g.state.board[15].french = 2;
    g.state.board[16].french = 2;
    g.startOrders();
    // Ejemplo del rulebook: órdenes desde 14/15/16 + 2 órdenes contadas cualesquiera
    g.writeOrders(SIDE.FRENCH, [
      order(14, 12), order(14, 15), order(14, 7), // origen libre (no cuenta)
      order(6, 5), order(11, 12),                 // 2 órdenes contadas
    ]);
    assert.throws(() => g.addOrder(SIDE.FRENCH, order(19, 16))); // tercera contada
  });

  test('un grupo francés no puede tener órdenes desde zona contestada [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[6].spanish = 1; // 6 queda contestada (2 franceses + 1 español)
    g.startOrders();
    assert.throws(() => g.writeOrders(SIDE.FRENCH, [order(6, 7)]));
  });

  test('las reservas francesas solo entran desde el turno 3 [CONFIRMADO]', () => {
    const g = newGame();
    g.startOrders();
    assert.throws(() => g.writeOrders(SIDE.FRENCH, [enterOrder(1)]));
    g.state.turn = 3;
    g.clearOrders(SIDE.FRENCH);
    g.writeOrders(SIDE.FRENCH, [enterOrder(1)]); // ahora sí
  });

  test('la entrada de reservas cuenta como orden de movimiento [CONFIRMADO]', () => {
    const g = newGame();
    g.state.turn = 3;
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [enterOrder(1), order(6, 7)]); // 2 contadas
    assert.throws(() => g.addOrder(SIDE.FRENCH, order(11, 12))); // tercera → error
  });
});

describe('Movimiento: salir de zonas contestadas', () => {
  test('el español debe dejar la mitad (redondeando arriba) [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[4] = { french: 1, spanish: 2 }; // zona contestada
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5)]); // quiere salir con los 2
    g.startMovement();
    g.executeMovement();
    // Se cancela el paquete español completo: no puede dejar ≤1 cubo
    assert.equal(g.state.board[4].spanish, 2);
    assert.equal(g.state.board[5].spanish, 0);
    assert.ok(g.getLog().some((l) => l.msg.includes('CANCELA el paquete español')));
  });

  test('un cubo español suelto en zona contestada NO puede salir [DERIVADO ej. turno 2]', () => {
    const g = newGame();
    g.state.board[4] = { french: 1, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[4].spanish, 1);
    assert.equal(g.state.board[5].spanish, 0);
  });

  test('José Blas Molina y Soriano permite salir completo de zona contestada [DERIVADO ej. turnos 1-2]', () => {
    const g = newGame();
    g.state.board[4] = { french: 1, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5)]);
    g.startMovement();
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 4 });
    g.executeMovement();
    assert.equal(g.state.board[4].spanish, 0);
    assert.equal(g.state.board[5].spanish, 1);
  });

  test('con 4 cubos en zona contestada, Turba no permite abandonar los 4 cubos', () => {
    const g = newGame();
    g.state.board[4] = { french: 3, spanish: 4 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5)]); // sale el grupo completo: 4 > floor(4/2)=2 → inválido
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[4].spanish, 4); // cancelado
    // Turba no elimina la obligación de conservar la mitad en la zona en liza.
    const g2 = newGame();
    g2.state.board[4] = { french: 3, spanish: 4 };
    g2.state.board[8].spanish = 0;
    g2.state.hands.french = ['turba'];
    g2.playCard(SIDE.FRENCH, 'turba');
    g2.startOrders();
    g2.writeOrders(SIDE.SPANISH, [order(4, 5, 2), order(4, 8, 2)]);
    g2.startMovement();
    g2.executeMovement();
    assert.equal(g2.state.board[4].spanish, 4);
    assert.equal(g2.state.board[5].spanish, 0);
    assert.equal(g2.state.board[8].spanish, 0);
  });

  test('un grupo francés NUNCA sale de zona contestada (bloqueado tras mover el español) [CONFIRMADO]', () => {
    const g = newGame();
    g.state.board[9] = { french: 2, spanish: 0 };
    g.state.board[8] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(8, 9)]);   // el español entra en 9
    g.writeOrders(SIDE.FRENCH, [order(9, 7)]);    // el francés quería salir de 9
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    g.executeMovement();
    // El español se mueve primero y deja 9 contestada → se cancela el paquete francés
    assert.equal(g.state.board[9].spanish, 1);
    assert.equal(g.state.board[9].french, 2);
    assert.equal(g.state.board[7].french, 0);
    assert.ok(g.getLog().some((l) => l.msg.includes('CANCELA el paquete francés')));
  });
});

describe('Movimiento: choques cara a cara (swaps) [CONFIRMADO]', () => {
  test('gana el grupo que compromete más cubos; el perdedor se queda', () => {
    // Escenario literal del rulebook: 3 franceses en 2 → 3; 1 español en 3 → 2.
    const g = newGame();
    g.state.board[2] = { french: 3, spanish: 0 };
    g.state.board[3] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(2, 3)]);
    g.writeOrders(SIDE.SPANISH, [order(3, 2)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 2 }]); // el francés compromete 2 > 1
    g.executeMovement();
    assert.equal(g.state.board[2].french, 1); // quedan 1 francés en 2
    assert.equal(g.state.board[3].french, 2); // entran 2 franceses
    assert.equal(g.state.board[3].spanish, 1); // el español se queda en 3
    assert.equal(g.state.board[2].spanish, 0);
  });

  test('empate: lo gana quien tiene la iniciativa (español por defecto)', () => {
    const g = newGame();
    g.state.board[2] = { french: 3, spanish: 0 };
    g.state.board[3] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(2, 3)]);
    g.writeOrders(SIDE.SPANISH, [order(3, 2)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 1 }]); // 1 vs 1 → empate
    g.executeMovement();
    assert.equal(g.state.board[2].spanish, 1); // gana España (iniciativa) y se mueve
    assert.equal(g.state.board[3].spanish, 0);
    assert.equal(g.state.board[3].french, 0); // el grupo francés se queda en 2
    assert.equal(g.state.board[2].french, 3);
  });

  test('empate con iniciativa francesa: gana Francia', () => {
    const g = newGame();
    g.state.initiative = SIDE.FRENCH;
    g.state.board[2] = { french: 3, spanish: 0 };
    g.state.board[3] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(2, 3)]);
    g.writeOrders(SIDE.SPANISH, [order(3, 2)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    g.executeMovement();
    assert.equal(g.state.board[3].french, 1); // entran 1 francés... el resto se queda
    assert.equal(g.state.board[2].french, 2);
    assert.equal(g.state.board[2].spanish, 0); // el español se queda en 3
    assert.equal(g.state.board[3].spanish, 1);
  });
});

describe('Movimiento: reservas francesas', () => {
  test('entrar por una puerta consume reservas y coloca cubos', () => {
    const g = newGame();
    g.state.turn = 3;
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [enterOrder(1)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 5 }]);
    g.executeMovement();
    assert.equal(g.state.board[1].french, 7); // 2 iniciales + 5
    assert.equal(g.state.reserves.gates[1], 0);
  });

  test('no se pueden asignar más cubos de los reservados', () => {
    const g = newGame();
    g.state.turn = 3;
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [enterOrder(1)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 6 }]);
    assert.throws(() => g.executeMovement());
  });
});

describe('Movimiento: Artillería bloquea 15/16 [DERIVADO ej. turnos 3 y 6]', () => {
  test('con control francés simultáneo de 15 y 16, el español no puede entrar', () => {
    const g = newGame(); // Artillería en juego
    g.state.board[15] = { french: 1, spanish: 0 };
    g.state.board[16] = { french: 1, spanish: 0 };
    g.state.board[12] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(12, 15)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[15].spanish, 0); // cancelado
    assert.ok(g.getLog().some((l) => l.msg.includes('Artillería bloquea esa ruta')));
  });

  test('Presos de la Cárcel Real desbloquea la entrada [DERIVADO ej. turno 6]', () => {
    const g = newGame();
    g.state.board[15] = { french: 1, spanish: 0 };
    g.state.board[16] = { french: 1, spanish: 0 };
    g.state.board[12] = { french: 0, spanish: 1 };
    g.state.hands.spanish = ['presos_carcel'];
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(12, 15)]);
    g.startMovement();
    g.playCard(SIDE.SPANISH, 'presos_carcel', { order: 0, area: 15 });
    g.executeMovement();
    assert.equal(g.state.board[15].spanish, 1);
  });

  test('el bloqueo se cancela si el francés deja de controlar ambas áreas', () => {
    const g = newGame();
    g.state.board[15] = { french: 1, spanish: 0 };
    g.state.board[16] = { french: 0, spanish: 0 }; // ya no controla 16
    g.state.board[12] = { french: 0, spanish: 1 };
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(12, 15)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[15].spanish, 1); // entra sin problema
  });
});

describe('Movimiento: asignaciones francesas', () => {
  test('cada orden necesita ≥1 cubo y el total no puede superar el grupo', () => {
    const g = newGame();
    g.state.board[11] = { french: 1, spanish: 0 };
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(11, 12), order(11, 13)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 1 }, { order: 1, cubes: 1 }]);
    assert.throws(() => g.executeMovement()); // 1+1 > grupo de 1
  });

  test('todas las órdenes deben tener asignación', () => {
    const g = newGame();
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(6, 7), order(19, 16)]);
    g.startMovement();
    g.commitFrenchAllocations([{ order: 0, cubes: 2 }]); // falta la orden 1
    assert.throws(() => g.executeMovement());
  });
});

describe('Resolución [CONFIRMADO]', () => {
  /** Prepara una partida en Resolución del turno 1 sin movimientos y con
   *  el tablero vacío (para que el despliegue inicial no interfiera). */
  function inResolution() {
    const g = newGame();
    for (const a of Object.keys(g.state.board)) {
      g.state.board[a] = { french: 0, spanish: 0 };
    }
    g.startOrders();
    g.startMovement();
    g.executeMovement();
    return g;
  }

  test('fuerzas iguales: sin bajas', () => {
    const g = inResolution();
    g.state.board[8] = { french: 2, spanish: 2 };
    g.resolve();
    assert.equal(g.state.board[8].french, 2);
    assert.equal(g.state.board[8].spanish, 2);
  });

  test('2 vs 1: el más débil pierde 1 cubo (ej. turno 2, área 9)', () => {
    const g = inResolution();
    g.state.board[9] = { french: 2, spanish: 1 };
    g.resolve();
    assert.equal(g.state.board[9].spanish, 0);
    assert.equal(g.state.board[9].french, 2);
    assert.equal(g.state.eliminated.spanish, 1);
  });

  test('3 vs 1: se elimina 1 cubo (limitado a los del grupo débil)', () => {
    const g = inResolution();
    g.state.board[17] = { french: 3, spanish: 1 };
    g.resolve();
    assert.equal(g.state.board[17].spanish, 0);
  });

  test('doble de fuerza (6 vs 3): se eliminan 2 cubos', () => {
    const g = inResolution();
    g.state.board[12] = { french: 6, spanish: 3 };
    g.resolve();
    assert.equal(g.state.board[12].spanish, 1); // 3 - 2
    assert.equal(g.state.eliminated.spanish, 2);
  });

  test('Artillería da +2 de fuerza en sus áreas de batería [HIPÓTESIS: área 10]', () => {
    const g = inResolution(); // Artillería en juego
    g.state.board[10] = { french: 1, spanish: 1 };
    g.resolve();
    // Sin bonus sería empate; con +2 francés (fuerza 3 vs 1) el español pierde 1.
    assert.equal(g.state.board[10].spanish, 0);
    assert.equal(g.state.board[10].french, 1);
  });

  test('Tropas de élite da +1 solo a la agrupación francesa elegida en Resolución', () => {
    const g = inResolution();
    g.state.board[8] = { french: 1, spanish: 1 };
    g.state.board[9] = { french: 1, spanish: 1 };
    g.state.hands.french = ['tropas_elite'];
    const blueBefore = g.state.reserves.blue;

    g.startResolution();
    g.playCard(SIDE.FRENCH, 'tropas_elite', { area: 8 });
    assert.equal(g.strength(SIDE.FRENCH, 8), 2);
    assert.equal(g.strength(SIDE.FRENCH, 9), 1);
    assert.equal(g.state.reserves.blue, blueBefore);
    const restored = Game.fromJSON(g.toJSON());
    restored.resolve();
    assert.equal(restored.state.board[8].spanish, 0);
    assert.equal(restored.state.board[9].spanish, 1);
    assert.equal(restored.state.effects.resolutionBonuses.french, null);
  });

  test('Movimiento pendiente bloquea Resolución y Tropas de élite conserva objetivos inválidos', () => {
    const g = newGame();
    g.state.board[8] = { french: 1, spanish: 1 };
    g.state.hands.french = ['tropas_elite'];

    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(4, 5)]);
    g.startMovement();
    const beforePrematureResolution = g.toJSON();

    assert.throws(() => g.startResolution(), /antes de ejecutar Movimiento/);
    assert.deepEqual(g.toJSON(), beforePrematureResolution);

    g.executeMovement();
    assert.equal(g.state.board[4].spanish, 0);
    assert.equal(g.state.board[5].spanish, 1);
    g.startResolution();

    assert.throws(() => g.playCard(SIDE.FRENCH, 'tropas_elite', { area: 5 }));
    assert.deepEqual(g.state.hands.french, ['tropas_elite']);
    g.playCard(SIDE.FRENCH, 'tropas_elite', { area: 8 });
    g.resolve();
    assert.equal(g.state.board[8].spanish, 0);
  });

  test('Capitán Luis Daoiz da +1 solo a zonas españolas 2, 3 y 4', () => {
    const g = inResolution();
    g.state.board[2] = { french: 1, spanish: 1 };
    g.state.board[5] = { french: 1, spanish: 1 };
    g.state.hands.spanish = ['daoiz'];

    g.startResolution();
    g.playCard(SIDE.SPANISH, 'daoiz', { area: 2 });
    assert.equal(g.strength(SIDE.SPANISH, 2), 2);
    assert.equal(g.strength(SIDE.SPANISH, 5), 1);
    g.resolve();

    assert.equal(g.state.board[2].french, 0);
    assert.equal(g.state.board[5].french, 1);
    assert.equal(g.state.effects.resolutionBonuses.spanish, null);
  });

  test('objetivo inválido no consume Daoiz ni deja bonus', () => {
    const g = inResolution();
    g.state.board[5] = { french: 1, spanish: 1 };
    g.state.hands.spanish = ['daoiz'];
    g.startResolution();

    assert.throws(() => g.playCard(SIDE.SPANISH, 'daoiz', { area: 5 }));
    assert.deepEqual(g.state.hands.spanish, ['daoiz']);
    assert.equal(g.state.effects.resolutionBonuses.spanish, null);
  });

  test('las cartas de bonus no se juegan fuera de Resolución', () => {
    const g = inResolution();
    g.state.board[2] = { french: 1, spanish: 1 };
    g.state.hands.spanish = ['daoiz'];
    assert.throws(() => g.playCard(SIDE.SPANISH, 'daoiz', { area: 2 }));
    assert.deepEqual(g.state.hands.spanish, ['daoiz']);
  });

  test('José Blas Molina evita las bajas de su grupo [DERIVADO ej. turno 1]', () => {
    const g = inResolution();
    g.state.board[10] = { french: 1, spanish: 1 };
    g.state.hands.spanish = ['jose_blas_molina'];
    // El español lo juega durante la Movimiento (ya estamos en resolución...
    // en la partida real se juega antes; simulamos el efecto directamente):
    g.state.effects.joseBlas = { area: 10, expiresAfterTurn: 2 };
    g.state.inPlay.spanish.push('jose_blas_molina');
    g.resolve();
    assert.equal(g.state.board[10].spanish, 1); // protegido
    assert.equal(g.state.board[10].french, 1);
  });

  test('José Blas Molina y Soriano, jugada en Resolución, protege T y conserva la salida de Movimiento de T+1', () => {
    const g = inResolution();
    g.startResolution(); // la fase queda en RESOLUTION; las cartas se juegan aquí
    g.state.board[10] = { french: 2, spanish: 1 };
    g.state.hands.spanish = ['jose_blas_molina'];
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    assert.equal(g.state.effects.joseBlas.expiresAfterTurn, g.state.turn); // jugada en Resolución → solo esta
    g.resolve();
    assert.equal(g.state.board[10].spanish, 1); // protegida: sin bajas
    assert.equal(g.state.board[10].french, 2);
    assert.deepEqual(g.state.effects.joseBlas, {
      area: 10, expiresAfterTurn: 1, leaveUntilTurn: 2,
    });
    assert.ok(g.state.inPlay.spanish.includes('jose_blas_molina'));
  });

  test('José Blas Molina y Soriano, jugada en Resolución, no protege la Resolución siguiente', () => {
    const g = inResolution();
    g.startResolution();
    g.state.board[10] = { french: 2, spanish: 1 };
    g.state.hands.spanish = ['jose_blas_molina'];
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    g.resolve();
    assert.equal(g.state.board[10].spanish, 1);
    // Turno 2 sin protección: el grupo muere.
    g.startOrders();
    g.startMovement();
    g.executeMovement();
    g.resolve();
    assert.equal(g.state.board[10].spanish, 0);
  });

  test('José Blas Molina y Soriano, jugada en Resolución, permite salir completamente en Movimiento de T+1', () => {
    const g = inResolution();
    g.startResolution();
    g.state.board[10] = { french: 2, spanish: 1 };
    g.state.board[17] = { french: 0, spanish: 0 };
    g.state.hands.spanish = ['jose_blas_molina'];
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    g.resolve();
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(10, 17)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[10].spanish, 0);
    assert.equal(g.state.board[17].spanish, 1);
  });

  test('José Blas Molina y Soriano no se juega cuando la Resolución del turno ya se aplicó', () => {
    const g = inResolution();
    g.state.board[10] = { french: 2, spanish: 1 };
    g.resolve({ deferAdvance: true });
    assert.equal(g.state.phase, PHASE.RESOLUTION);
    assert.equal(g.state.resolutionApplied, true);
    g.state.hands.spanish = ['jose_blas_molina'];
    assert.throws(() => g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 }));
    assert.deepEqual(g.state.hands.spanish, ['jose_blas_molina']); // no consume
  });

  test('iniciativa: quien más cubos rivales elimina (empate → español)', () => {
    const g = inResolution();
    g.state.eliminatedBy = { french: 2, spanish: 1 };
    g.resolve();
    assert.equal(g.state.initiative, SIDE.FRENCH);

    const g2 = inResolution();
    g2.state.eliminatedBy = { french: 1, spanish: 3 };
    g2.resolve();
    assert.equal(g2.state.initiative, SIDE.SPANISH);

    const g3 = inResolution();
    g3.state.eliminatedBy = { french: 2, spanish: 2 };
    g3.resolve();
    assert.equal(g3.state.initiative, SIDE.SPANISH); // empate → español
  });

  test('el turno avanza y se limpian las órdenes', () => {
    const g = inResolution();
    g.resolve();
    assert.equal(g.state.turn, 2);
    assert.equal(g.state.phase, PHASE.PREPARATION);
    assert.deepEqual(g.state.orders, { french: [], spanish: [] });
  });
});

describe('Preparación: robadura y denial [CONFIRMADO]', () => {
  test('con 3+ cartas menos se puede negar la robadura rival', () => {
    const g = newGame();
    g.state.hands.spanish = ['daoiz', 'velarde', 'manolas']; // España 3, Francia 0
    assert.ok(g.canDenyDraw(SIDE.FRENCH));
    g.denyDraw(SIDE.FRENCH);
    assert.throws(() => g.draw(SIDE.SPANISH)); // a España se le denegó
    assert.throws(() => g.draw(SIDE.FRENCH), /denegado|denegado|denegación|denegado|ha denegado/); // Francia eligió denegar, no robar
    assert.equal(g.state.preparationDrawn.french, false);
    assert.equal(g.state.denial.spanish, true);
  });

  test('robar y denegar son elecciones excluyentes y los intentos fallidos no mutan', () => {
    const g = newGame();
    g.state.hands.spanish = ['daoiz', 'velarde', 'manolas'];
    g.state.decks.french = ['murat'];
    g.draw(SIDE.FRENCH);
    const afterDraw = JSON.stringify(g.state);
    assert.throws(() => g.denyDraw(SIDE.FRENCH), /ya ha elegido robar/);
    assert.equal(JSON.stringify(g.state), afterDraw);

    const h = newGame();
    h.state.hands.spanish = ['daoiz', 'velarde', 'manolas'];
    h.denyDraw(SIDE.FRENCH);
    const afterDeny = JSON.stringify(h.state);
    assert.throws(() => h.draw(SIDE.FRENCH), /ha denegado/);
    assert.equal(JSON.stringify(h.state), afterDeny);
  });

  test('con menos de 3 cartas de diferencia no se puede negar', () => {
    const g = newGame();
    g.state.hands.spanish = ['daoiz', 'velarde']; // diferencia 2
    assert.ok(!g.canDenyDraw(SIDE.FRENCH));
    assert.throws(() => g.denyDraw(SIDE.FRENCH));
  });

  test('cada jugador solo puede robar una vez por Preparación y ambos vuelven a poder en el turno siguiente', () => {
    const g = newGame();
    g.state.decks.french = ['murat'];
    g.state.decks.spanish = ['manolas'];
    g.draw(SIDE.FRENCH);
    g.draw(SIDE.SPANISH);
    assert.throws(() => g.draw(SIDE.FRENCH), /ya ha robado/);
    assert.throws(() => g.draw(SIDE.SPANISH), /ya ha robado/);

    g.startOrders();
    g.startMovement();
    g.executeMovement();
    g.startResolution();
    g.resolve();
    assert.equal(g.state.turn, 2);
    assert.deepEqual(g.state.preparationDrawn, { french: false, spanish: false });
    assert.deepEqual(g.state.denial, { french: false, spanish: false });
    g.state.decks.french = ['murat'];
    g.state.decks.spanish = ['manolas'];
    assert.doesNotThrow(() => g.draw(SIDE.FRENCH));
    assert.doesNotThrow(() => g.draw(SIDE.SPANISH));
  });

  test('robar pasa la carta de la parte final del mazo', () => {
    const g = newGame();
    g.state.decks.spanish = ['heroinas', 'manolas'];
    const drawn = g.draw(SIDE.SPANISH);
    assert.equal(drawn, 'manolas');
    assert.deepEqual(g.state.hands.spanish, ['jose_blas_molina', 'manolas']);
  });
});

describe('Cartas españolas de reclutamiento', () => {
  test('Capitán Pedro Velarde coloca exactamente 1 solo en 2/3/4 ocupada y consume carta + reserva roja', () => {
    const g = newGame();
    g.state.hands.spanish = ['velarde'];
    const before = g.state.reserves.red;
    g.playCard(SIDE.SPANISH, 'velarde', { area: 4 });
    assert.equal(g.state.board[4].spanish, 2);
    assert.equal(g.state.reserves.red, before - 1);
    assert.deepEqual(g.state.hands.spanish, []);
    assert.deepEqual(g.state.discards.spanish, ['velarde']);
    for (const area of [2, 3]) assert.equal(g.state.board[area].spanish, 0);
  });

  test('Capitán Pedro Velarde exige fase, zona y ocupación; no consume carta si el objetivo es inválido', () => {
    const g = newGame();
    g.state.hands.spanish = ['velarde'];
    const snapshot = g.toJSON();
    assert.throws(() => g.playCard(SIDE.SPANISH, 'velarde', { area: 5 }));
    assert.deepEqual(g.toJSON(), snapshot);
    assert.throws(() => g.playCard(SIDE.SPANISH, 'velarde', { area: 2 }));
    assert.deepEqual(g.toJSON(), snapshot);
    g.startOrders();
    assert.throws(() => g.playCard(SIDE.SPANISH, 'velarde', { area: 4 }));
    assert.deepEqual(g.state.hands.spanish, ['velarde']);
  });

  test('Los soldados se escapan de los cuarteles coloca exactamente 1 en una zona elegida incluso si está vacía', () => {
    const g = newGame();
    g.state.hands.spanish = ['soldados_cuarteles'];
    g.playCard(SIDE.SPANISH, 'soldados_cuarteles', { area: 21 });
    assert.equal(g.state.board[21].spanish, 1);
    assert.equal(g.state.reserves.red, 1);
    assert.deepEqual(g.state.discards.spanish, ['soldados_cuarteles']);
  });

  test('Los soldados se escapan de los cuarteles requiere destino explícito, Preparación y turno 6 como último turno', () => {
    const g = newGame();
    g.state.hands.spanish = ['soldados_cuarteles'];
    assert.throws(() => g.playCard(SIDE.SPANISH, 'soldados_cuarteles'));
    assert.deepEqual(g.state.hands.spanish, ['soldados_cuarteles']);
    g.state.turn = 6;
    assert.doesNotThrow(() => g.playCard(SIDE.SPANISH, 'soldados_cuarteles', { area: 21 }));

    const late = newGame();
    late.state.hands.spanish = ['soldados_cuarteles'];
    late.state.turn = 7;
    assert.throws(() => late.playCard(SIDE.SPANISH, 'soldados_cuarteles', { area: 21 }));
    assert.deepEqual(late.state.hands.spanish, ['soldados_cuarteles']);
  });

  test('reclutamiento sin reserva roja no consume carta ni muta el tablero', () => {
    for (const cardId of ['velarde', 'soldados_cuarteles']) {
      const g = newGame();
      g.state.hands.spanish = [cardId];
      g.state.reserves.red = 0;
      const snapshot = g.toJSON();
      assert.throws(() => g.playCard(SIDE.SPANISH, cardId, { area: cardId === 'velarde' ? 4 : 21 }));
      assert.deepEqual(g.toJSON(), snapshot);
    }
  });

  test('jugar reclutamiento no altera el flujo normal de Preparación a Órdenes', () => {
    const g = newGame();
    g.state.hands.spanish = ['velarde'];
    g.playCard(SIDE.SPANISH, 'velarde', { area: 4 });
    g.startOrders();
    assert.equal(g.state.phase, PHASE.ORDERS);
    assert.deepEqual(g.state.hands.spanish, []);
  });
});

describe('Órdenes de Napoleón: reclutamiento francés en Movimiento', () => {
  test('recluta exactamente 1 en una zona vacía u ocupada, usando la reserva azul', () => {
    const empty = newGame();
    empty.state.hands.french = ['ordenes_napoleon'];
    empty.startOrders();
    empty.writeOrders(SIDE.FRENCH, [order(6, 7), order(11, 12)]);
    empty.startMovement();
    const ordersBefore = JSON.stringify(empty.state.orders);
    empty.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 21 });
    assert.equal(empty.state.board[21].french, 1);
    assert.equal(empty.state.reserves.blue, 0);
    assert.deepEqual(empty.state.hands.french, []);
    assert.deepEqual(empty.state.discards.french, ['ordenes_napoleon']);
    assert.equal(JSON.stringify(empty.state.orders), ordersBefore);
    for (const gate of [1, 6, 16, 20]) assert.equal(empty.state.reserves.gates[gate], 5);

    const occupied = newGame();
    occupied.state.hands.french = ['ordenes_napoleon'];
    occupied.startOrders();
    occupied.startMovement();
    occupied.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 4 });
    assert.equal(occupied.state.board[4].french, 1);
  });

  test('exige fase, bando, zona y reserva; los fallos no consumen ni mutan', () => {
    const g = newGame();
    g.state.hands.french = ['ordenes_napoleon'];
    const snapshot = g.toJSON();
    assert.throws(() => g.playCard(SIDE.FRENCH, 'ordenes_napoleon'));
    assert.deepEqual(g.toJSON(), snapshot);
    assert.throws(() => g.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 0 }));
    assert.deepEqual(g.toJSON(), snapshot);
    assert.throws(() => g.playCard(SIDE.SPANISH, 'ordenes_napoleon', { area: 21 }));
    assert.deepEqual(g.toJSON(), snapshot);

    g.startOrders();
    g.startMovement();
    g.state.reserves.blue = 0;
    const exhausted = g.toJSON();
    assert.throws(() => g.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 21 }));
    assert.deepEqual(g.toJSON(), exhausted);
  });

  test('se anuncia antes de ejecutar Movimiento y después deja de ser jugable', () => {
    const g = newGame();
    g.state.hands.french = ['ordenes_napoleon'];
    g.startOrders();
    g.startMovement();
    g.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 21 });
    g.executeMovement();
    assert.equal(g.state.board[21].french, 1);
    g.state.hands.french = ['ordenes_napoleon'];
    const afterMovement = g.toJSON();
    assert.throws(() => g.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 20 }));
    assert.deepEqual(g.toJSON(), afterMovement);
    assert.equal(g.state.reserves.gates[20], 5);
  });
});

describe('Cartas: Colaboración con los franceses [CONFIRMADO ej. turno 2]', () => {
  test('obliga al español a descartar', () => {
    const g = newGame();
    g.state.hands.french = ['colaboracion'];
    g.state.hands.spanish = ['manolas'];
    g.playCard(SIDE.FRENCH, 'colaboracion', { discardCardId: 'manolas' });
    assert.deepEqual(g.state.hands.spanish, []);
    assert.deepEqual(g.state.discards.spanish, ['manolas']);
  });

  test('sin objetivo explícito descarta una carta al azar (determinista por semilla)', () => {
    const g = newGame();
    g.state.hands.french = ['colaboracion'];
    g.state.hands.spanish = ['manolas', 'daoiz', 'velarde'];
    g.playCard(SIDE.FRENCH, 'colaboracion');
    assert.equal(g.state.hands.spanish.length, 2);
    assert.equal(g.state.discards.spanish.length, 1);
    const descartada = g.state.discards.spanish[0];
    assert.ok(['manolas', 'daoiz', 'velarde'].includes(descartada));
    assert.ok(!g.state.hands.spanish.includes(descartada));
    // Misma semilla → mismo resultado (partidas reproducibles).
    const g2 = newGame();
    g2.state.hands.french = ['colaboracion'];
    g2.state.hands.spanish = ['manolas', 'daoiz', 'velarde'];
    g2.playCard(SIDE.FRENCH, 'colaboracion');
    assert.equal(g2.state.discards.spanish[0], descartada);
  });

  test('guardar/cargar conserva el RNG ya avanzado para Colaboración', () => {
    const uninterrupted = newGame();
    const interrupted = newGame();
    uninterrupted.rng();
    interrupted.rng(); // regresión explícita: la posición ya no es la semilla inicial
    for (const game of [uninterrupted, interrupted]) {
      game.state.hands.french = ['colaboracion'];
      game.state.hands.spanish = ['manolas', 'daoiz', 'velarde'];
    }
    const restored = Game.fromJSON(interrupted.toJSON());
    uninterrupted.playCard(SIDE.FRENCH, 'colaboracion');
    restored.playCard(SIDE.FRENCH, 'colaboracion');
    assert.deepEqual(restored.state.discards.spanish, uninterrupted.state.discards.spanish);
    assert.equal(restored.toJSON().rngState, uninterrupted.toJSON().rngState);

    const legacy = interrupted.toJSON();
    delete legacy.rngState;
    assert.doesNotThrow(() => Game.fromJSON(legacy));
  });

  test('discardCardId no puede forzar la carta elegida', () => {
    const g = newGame();
    g.state.hands.french = ['colaboracion'];
    g.state.hands.spanish = ['manolas'];
    g.playCard(SIDE.FRENCH, 'colaboracion', { discardCardId: 'daoiz' });
    assert.deepEqual(g.state.hands.french, []);
    assert.deepEqual(g.state.hands.spanish, []);
    assert.deepEqual(g.state.discards.spanish, ['manolas']);
  });

  test('Colaboración anuncia la falta de cartas sin mutación extra', () => {
    const g = newGame();
    g.state.hands.french = ['colaboracion'];
    g.state.hands.spanish = [];
    g.playCard(SIDE.FRENCH, 'colaboracion');
    assert.deepEqual(g.state.hands.french, []);
    assert.ok(g.getPublicLog().some((entry) => /mano española está vacía/.test(entry.msg)));
  });

  test('Colaboración debe jugarse antes de salir de Preparación', () => {
    const g = newGame();
    g.state.hands.french = ['colaboracion'];
    assert.throws(() => g.startOrders());
    g.playCard(SIDE.FRENCH, 'colaboracion');
    g.startOrders();
    assert.equal(g.state.phase, PHASE.ORDERS);
  });

  test('una carta inmediata bloquea robo y decisiones posteriores hasta jugarla', () => {
    const g = newGame();
    g.state.decks.french = ['murat', 'turba'];
    assert.equal(g.draw(SIDE.FRENCH), 'turba');
    assert.throws(() => g.draw(SIDE.SPANISH), /inmediatamente/);
    assert.throws(() => g.denyDraw(SIDE.SPANISH), /inmediatamente/);
    g.playCard(SIDE.FRENCH, 'turba');
    assert.doesNotThrow(() => g.draw(SIDE.SPANISH));
  });

  test('cartas con límite de turno (soldados: hasta el turno 6) [DERIVADO ej. turno 7]', () => {
    const g = newGame();
    g.state.hands.spanish = ['soldados_cuarteles'];
    g.state.turn = 7;
    assert.throws(() => g.playCard(SIDE.SPANISH, 'soldados_cuarteles'));
  });
});

describe('Carta: José Blas Molina y Soriano — límite impreso de 2 unidades y juego en Resolución', () => {
  test('rechaza agrupaciones de más de 2 unidades sin consumirla', () => {
    const g = newGame();
    g.state.board[4] = { french: 0, spanish: 3 };
    g.startOrders();
    g.startMovement();
    g.state.hands.spanish = ['jose_blas_molina'];
    assert.throws(() => g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 4 }));
    assert.deepEqual(g.state.hands.spanish, ['jose_blas_molina']);
    assert.equal(g.state.effects.joseBlas, null);
  });

  test('acepta agrupaciones de hasta 2 unidades jugada en Movimiento', () => {
    const g = newGame();
    g.state.board[4] = { french: 0, spanish: 2 };
    g.startOrders();
    g.startMovement();
    g.state.hands.spanish = ['jose_blas_molina'];
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 4 });
    assert.deepEqual(g.state.effects.joseBlas, {
      area: 4, expiresAfterTurn: 1, leaveUntilTurn: 2,
    });
  });

  test('jugada en Movimiento protege solo la Resolución de T y permite salir en el Movimiento de T+1', () => {
    const g = newGame();
    g.state.board[10] = { french: 2, spanish: 1 };
    g.startOrders();
    g.startMovement();
    g.state.hands.spanish = ['jose_blas_molina'];
    g.playCard(SIDE.SPANISH, 'jose_blas_molina', { area: 10 });
    g.executeMovement();
    g.resolve(); // Resolución de T=1: protegida
    assert.equal(g.state.board[10].spanish, 1);
    assert.equal(g.state.board[10].french, 2);
    assert.ok(g.state.effects.joseBlas); // sigue activa para T+1
    // Turno 2: la carta permite salir completamente durante Movimiento,
    // pero no protege la Resolución de este turno.
    g.startOrders();
    g.writeOrders(SIDE.SPANISH, [order(10, 17)]);
    g.startMovement();
    g.executeMovement();
    assert.equal(g.state.board[10].spanish, 0);
    g.resolve();
    assert.equal(g.state.effects.joseBlas, null); // expira tras el Movimiento siguiente
    assert.ok(!g.state.inPlay.spanish.includes('jose_blas_molina'));
  });
});

describe('Victoria al final del turno 10 [CONFIRMADO]', () => {
  function atTurn10(setup) {
    const g = newGame();
    g.startOrders();
    g.startMovement();
    g.executeMovement();
    g.state.turn = MAX_TURN;
    // Vaciar el tablero y configurar la escena de victoria
    for (const a of Object.keys(g.state.board)) {
      g.state.board[a] = { french: 0, spanish: 0 };
    }
    setup(g);
    g.resolve();
    return g;
  }

  test('Francia gana: españoles eliminados + puertas ocupadas + <4 bajas', () => {
    const g = atTurn10((g) => {
      for (const gate of [1, 6, 16, 20]) g.state.board[gate].french = 1;
      g.state.eliminated.french = 3;
    });
    assert.equal(g.state.winner, SIDE.FRENCH);
    assert.equal(g.state.phase, PHASE.GAME_OVER);
  });

  test('Francia pierde si ha perdido 4 o más cubos', () => {
    const g = atTurn10((g) => {
      for (const gate of [1, 6, 16, 20]) g.state.board[gate].french = 1;
      g.state.eliminated.french = 4;
    });
    assert.equal(g.state.winner, SIDE.SPANISH);
  });

  test('Francia pierde si no ocupa todas las puertas', () => {
    const g = atTurn10((g) => {
      for (const gate of [1, 6, 16]) g.state.board[gate].french = 1; // falta la 20
      g.state.eliminated.french = 0;
    });
    assert.equal(g.state.winner, SIDE.SPANISH);
  });

  test('Ruiz + Alcalde activa la victoria de 3 bajas de forma atómica', () => {
    const g = newGame();
    g.state.hands.spanish = ['jacinto_ruiz', 'alcalde_mostoles'];
    g.state.eliminated.french = 3;
    g.activateSpanishVictory(['jacinto_ruiz', 'alcalde_mostoles']);
    assert.equal(g.state.winner, SIDE.SPANISH);
    assert.equal(g.state.phase, PHASE.GAME_OVER);
    assert.deepEqual(g.state.hands.spanish, []);
    assert.equal(g.state.victoryThreshold, 4);
  });

  test('Ruiz no puede activarse mientras quede una carta inmediata pendiente', () => {
    const g = newGame();
    g.state.hands.spanish = ['jacinto_ruiz', 'alcalde_mostoles'];
    g.state.hands.french = ['turba'];
    const before = g.toJSON();
    assert.throws(() => g.activateSpanishVictory(['jacinto_ruiz', 'alcalde_mostoles']), /inmediatamente/);
    assert.deepEqual(g.toJSON(), before);
  });

  test('Ruiz solo no funciona, Alcalde no se consume solo y Fusilamientos se revela al robar', () => {
    const g = newGame();
    g.state.hands.spanish = ['jacinto_ruiz', 'alcalde_mostoles'];
    assert.throws(() => g.activateSpanishVictory(['jacinto_ruiz']));
    assert.deepEqual(g.state.hands.spanish, ['jacinto_ruiz', 'alcalde_mostoles']);
    assert.throws(() => g.activateSpanishVictory(['alcalde_mostoles']));
    assert.deepEqual(g.state.hands.spanish, ['jacinto_ruiz', 'alcalde_mostoles']);

    g.state.decks.french.push('fusilamientos');
    assert.equal(g.draw(SIDE.FRENCH), 'fusilamientos');
    assert.deepEqual(g.state.hands.french, []);
    assert.deepEqual(g.state.inPlay.french, ['artilleria', 'fusilamientos']);
    g.activateSpanishVictory(['jacinto_ruiz']);
    assert.equal(g.state.effects.spanishVictory.cards.at(-1), 'fusilamientos');
  });

  test('Ruiz activado termina al contabilizar la tercera baja, sin avanzar el turno', () => {
    const g = newGame();
    g.state.hands.spanish = ['jacinto_ruiz', 'alcalde_mostoles'];
    g.activateSpanishVictory(['jacinto_ruiz', 'alcalde_mostoles']);
    g.state.phase = PHASE.RESOLUTION;
    g.state.board[2] = { french: 1, spanish: 3 };
    g.state.eliminated.french = 2;
    g.resolve();
    assert.equal(g.state.eliminated.french, 3);
    assert.equal(g.state.winner, SIDE.SPANISH);
    assert.equal(g.state.phase, PHASE.GAME_OVER);
    assert.equal(g.state.turn, 1);
  });

  test('Fusilamientos visible y habilitación sobreviven a guardar/cargar', () => {
    const g = newGame();
    g.state.decks.french.push('fusilamientos');
    g.draw(SIDE.FRENCH);
    const restored = Game.fromJSON(g.toJSON());
    assert.ok(restored.state.inPlay.french.includes('fusilamientos'));
    restored.state.hands.spanish = ['jacinto_ruiz'];
    restored.activateSpanishVictory(['jacinto_ruiz']);
    assert.ok(restored.state.effects.spanishVictory);
  });
});

describe('Serialización', () => {
  test('rollback no deja eventos ni consume la posición RNG', () => {
    const g = newGame();
    g.startOrders();
    g.writeOrders(SIDE.FRENCH, [order(1, 2)]);
    g.startMovement();
    g.rng();
    const beforeLog = g.state.log.length;
    const beforeRng = g.rng.getState();
    assert.throws(() => g.executeMovement(), /asignación/);
    assert.equal(g.state.log.length, beforeLog);
    assert.equal(g.rng.getState(), beforeRng);
  });

  test('toJSON/fromJSON preserva el estado', () => {
    const g = newGame();
    g.startOrders();
    const data = g.toJSON();
    const g2 = Game.fromJSON(data);
    assert.deepEqual(g2.state.board, g.state.board);
    assert.equal(g2.state.turn, g.state.turn);
  });
});
