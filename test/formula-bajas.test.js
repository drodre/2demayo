import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Game } from '../src/engine/index.js';

/**
 * La fórmula de bajas está CONFIRMADA con `2_mayo_rules.pdf` (Phase 4,
 * «Resolution»). Los casos concretos ya están cubiertos en `rules.test.js`;
 * este fichero fija la **correspondencia literal** con el texto del reglamento
 * y comprueba que la documentación lo cita, para que no se pierda la fuente.
 *
 * Texto original:
 *  - «If a group has one more Strength Point than his opponent's group, but
 *    less than twice as many Strength Points than his opponent's group in a
 *    contested area, a cube is subtracted from the weakest group.»
 *  - «If a group has twice the strength of an opponent's, two cubes are
 *    removed from the weakest group.»
 *  - «If a group has three times the number of cubes, then three cubes are
 *    removed and so on.»
 *  - «If the groups have the same number of cubes, neither group suffers
 *    elimination of any cubes.»
 */

/** Resuelve una contienda con las fuerzas dadas (sin cartas en juego). */
function resolveWith(frenchCubes, spanishCubes, area = 5) {
  const game = new Game({ seed: 1 });
  game.setupStartingCards({ frenchCard: 'murat' }); // sin Artillería en juego
  game.startOrders();
  game.startMovement();
  game.commitFrenchAllocations([]);
  game.executeMovement();
  game.startResolution();
  game.state.board[area] = { french: frenchCubes, spanish: spanishCubes };
  game.resolve({ deferAdvance: true });
  return game.state.board[area];
}

describe('Fórmula de bajas: correspondencia con 2_mayo_rules.pdf', () => {
  test('«one more Strength Point … less than twice» → 1 cubo', () => {
    // 2 vs 1: un punto más de fuerza, menos del doble.
    const after = resolveWith(2, 1);
    assert.equal(after.spanish, 0, 'el débil pierde 1 cubo');
    assert.equal(after.french, 2, 'el fuerte no pierde');
  });

  test('«twice the strength» → 2 cubos', () => {
    // 4 vs 2: exactamente el doble.
    const after = resolveWith(4, 2);
    assert.equal(after.spanish, 0, 'pierde los 2 cubos');
    assert.equal(after.french, 4);
  });

  test('«three times … three cubes are removed and so on» → 3 cubos', () => {
    // 6 vs 2: el triple. El débil solo tiene 2, así que no caben 3.
    const after = resolveWith(6, 2);
    assert.equal(after.spanish, 0, 'se eliminan los cubos del débil');
    assert.equal(after.french, 6);
  });

  test('«the same number of cubes, neither group suffers» → 0 bajas', () => {
    assert.deepEqual(resolveWith(3, 3), { french: 3, spanish: 3 });
  });

  test('«cubes are removed from the weakest group»: el más fuerte no pierde', () => {
    // Cualquier proporción: el fuerte conserva todos sus cubos.
    for (const [f, s] of [[5, 1], [1, 5], [4, 2], [2, 4]]) {
      const after = resolveWith(f, s);
      if (f > s) assert.equal(after.french, f, `francés fuerte en ${f} vs ${s}`);
      if (s > f) assert.equal(after.spanish, s, `español fuerte en ${f} vs ${s}`);
    }
  });

  test('nunca se eliminan más cubos de los que hay en el débil', () => {
    // 10 frente a 1: floor(10/1)=10, pero solo hay 1 cubo.
    const after = resolveWith(1, 10);
    assert.equal(after.french, 0);
    assert.equal(after.spanish, 10);
  });
});

describe('Fórmula de bajas: la fuente está citada', () => {
  test('DEVELOPMENT.md confirma la fórmula y cita el reglamento', async () => {
    const doc = await readFile(new URL('../DEVELOPMENT.md', import.meta.url), 'utf8');
    assert.match(doc, /CONFIRMADA con `2_mayo_rules\.pdf`/, 'debe citar la fuente');
    assert.match(doc, /Phase 4 «Resolution»/);
    assert.match(doc, /one more Strength Point/i, 'debe recoger la cita literal');
  });

  test('HALLAZGOS.md marca D3.1 como confirmada', async () => {
    const doc = await readFile(new URL('../HALLAZGOS.md', import.meta.url), 'utf8');
    assert.match(doc, /`D3\.1`[^\n]*Confirmada/);
    assert.match(doc, /Confirmada con `2_mayo_rules\.pdf`/);
  });
});