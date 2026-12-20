import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARDS, FRENCH_DECK, SPANISH_DECK,
  artilleryBlocksSpanish, strengthBonusFor,
} from '../src/engine/index.js';

describe('catálogo físico de cartas', () => {
  test('contiene 22 cartas, 11 por bando, en el orden de los mazos', () => {
    assert.equal(Object.keys(CARDS).length, 22);
    assert.equal(SPANISH_DECK.length, 11);
    assert.equal(FRENCH_DECK.length, 11);
    assert.deepEqual(SPANISH_DECK, [
      'jose_blas_molina', 'daoiz', 'velarde', 'jacinto_ruiz', 'alcalde_mostoles',
      'presos_carcel', 'soldados_cuarteles', 'manolas', 'tiesto_legrand',
      'ordenes_interceptadas', 'heroinas',
    ]);
    assert.deepEqual(FRENCH_DECK, [
      'murat', 'ordenes_napoleon', 'artilleria', 'caballeria', 'colaboracion',
      'tropas_elite', 'fuego_cerrado', 'turba', 'fusilamientos', 'desorden', 'paz_paz',
    ]);
  });

  test('cada carta tiene metadatos impresos completos y estado de comparación', () => {
    for (const [id, card] of Object.entries(CARDS)) {
      assert.equal(card.id, id);
      assert.ok(['spanish', 'french'].includes(card.side));
      assert.ok(['implemented', 'partial', 'pending'].includes(card.catalogStatus));
      assert.ok(card.printed);
      for (const field of ['title', 'phase', 'restrictions', 'effect', 'es', 'bilingualDifference', 'source']) {
        assert.ok(Object.hasOwn(card.printed, field), `${id}: falta printed.${field}`);
      }
      assert.deepEqual(card.printed.source, ['bando_español.pdf', 'bando_frances.pdf', 'assets PNG revisados']);
      assert.ok(card.printed.es.length > 0, `${id}: texto ES vacío`);
    }
  });

  test('las cartas españolas conservan sus títulos canónicos', () => {
    const expected = {
      jose_blas_molina: 'José Blas Molina y Soriano',
      daoiz: 'Capitán Luis Daoiz',
      velarde: 'Capitán Pedro Velarde',
      jacinto_ruiz: 'Teniente Jacinto Ruiz',
      alcalde_mostoles: 'El Alcalde de Móstoles',
      presos_carcel: 'Presos de la Cárcel Real',
      soldados_cuarteles: 'Los soldados se escapan de los cuarteles',
      manolas: 'Las "Manolas" de la Puerta de Toledo',
      tiesto_legrand: 'Un tiesto mata al hijo del General Legrand',
      heroinas: 'Las Heroínas del 2 de Mayo',
      ordenes_interceptadas: 'Órdenes interceptadas',
    };
    for (const [id, title] of Object.entries(expected)) {
      assert.equal(CARDS[id].name, title, `${id}: name`);
      assert.equal(CARDS[id].printed.title, title, `${id}: printed.title`);
    }
  });

  test('las cartas francesas conservan sus títulos canónicos', () => {
    const expected = {
      murat: 'Mariscal Murat',
      turba: 'La turba se dispersa',
      colaboracion: 'Colaboración con los franceses',
      paz_paz: 'Paz, paz... que todo esta compuesto',
    };
    for (const [id, title] of Object.entries(expected)) {
      assert.equal(CARDS[id].name, title, `${id}: name`);
      assert.equal(CARDS[id].printed.title, title, `${id}: printed.title`);
    }
  });

  test('las cinco fichas confirmadas quedan implementadas en el catálogo fuente', () => {
    for (const id of ['jose_blas_molina', 'presos_carcel', 'artilleria', 'colaboracion', 'turba']) {
      assert.equal(CARDS[id].catalogStatus, 'implemented', id);
    }
  });

  test('los helpers runtime mantienen la compatibilidad de Artillería', () => {
    const state = {
      inPlay: { french: ['artilleria'] },
      board: { 15: { french: 1 }, 16: { french: 1 } },
    };
    assert.equal(artilleryBlocksSpanish(state, 15), true);
    assert.equal(artilleryBlocksSpanish(state, 9), false);
    assert.equal(strengthBonusFor('french', 10, ['artilleria']), 2);
    assert.equal(strengthBonusFor('french', 12, ['artilleria']), 0);
  });
});
