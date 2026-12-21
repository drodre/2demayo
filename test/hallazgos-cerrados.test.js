import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { Game } from '../src/engine/index.js';
import { createBotController } from '../src/web/bot-controller.js';
import { observe } from '../src/bots/observation.js';
import { MOVEMENT_STATE } from '../src/bots/observation.js';

const ready = (seed = 9, turn = 3) => {
  const session = new LocalSession({ seed });
  session.setupStartingCards('artilleria');
  session.acknowledgeStartingCards();
  session.game.state.turn = turn;
  return session;
};

/** Provoca un Movimiento rechazado: España contesta el origen francés. */
const rejectedMovement = (seed = 2) => {
  const session = new LocalSession({ seed });
  session.setupStartingCards('artilleria');
  session.acknowledgeStartingCards();
  session.addDraft(SIDE.FRENCH, 11, 14);
  session.confirm(SIDE.FRENCH);
  session.addDraft(SIDE.SPANISH, 12, 11);
  session.confirm(SIDE.SPANISH);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.confirmMovement(SIDE.FRENCH);
  assert.throws(() => session.confirmMovement(SIDE.SPANISH), /Movimiento rechazado/);
  assert.ok(session.movementRecovery, 'debe quedar un Movimiento recuperable');
  return session;
};

describe('B4.1 — Corrección bilateral con bots', () => {
  test('el bot acepta la corrección por sí solo y reabre Órdenes', () => {
    const session = rejectedMovement();
    const controller = createBotController(session, { seed: 2, french: 'smart', spanish: 'smart' });
    assert.equal(session.game.state.phase, PHASE.MOVEMENT);

    const changed = controller.acceptCorrection();
    assert.equal(changed, true);
    assert.equal(session.movementRecovery, null, 'la corrección se completó');
    assert.equal(session.game.state.phase, PHASE.ORDERS, 'vuelve a Órdenes');
  });

  test('con una persona y un bot, el bot acepta pero la sesión espera a la persona', () => {
    const session = rejectedMovement();
    const controller = createBotController(session, { seed: 2, french: 'smart', spanish: null });
    controller.acceptCorrection();
    // España es humana: la corrección NO se completa, pero el bot ya aceptó.
    assert.ok(session.movementRecovery, 'sigue pendiente de la persona');
    assert.equal(session.movementRecovery.requested.french, true, 'el bot francés aceptó');
    assert.equal(session.movementRecovery.requested.spanish, false, 'la persona aún no');
  });

  test('sin bots no se acepta nada', () => {
    const session = rejectedMovement();
    const controller = createBotController(session, { seed: 2 });
    assert.equal(controller.acceptCorrection(), false);
    assert.ok(session.movementRecovery);
  });

  test('un Movimiento rechazado no deja la partida bot vs bot bloqueada', () => {
    // Se fuerza el rechazo a mitad de una partida de dos bots y se comprueba
    // que el controlador sigue hasta el final.
    const session = rejectedMovement();
    const controller = createBotController(session, { seed: 2, french: 'smart', spanish: 'smart' });
    const result = controller.run();
    assert.notEqual(result.stopped, 'error', result.error?.message);
    assert.equal(session.game.state.phase, PHASE.GAME_OVER);
    assert.ok(
      result.actions.some((a) => /corrección bilateral/.test(a.description)),
      'debe registrar la corrección',
    );
  });
});

describe('H0.1 — Ejecución observable desde el modelo público', () => {
  test('publicModel expone movementExecuted y resolutionApplied', () => {
    const session = ready(9, 1);
    const pub = session.publicModel();
    assert.equal(typeof pub.movementExecuted, 'boolean');
    assert.equal(typeof pub.resolutionApplied, 'boolean');
    assert.equal(pub.movementExecuted, false);
  });

  test('la observación distingue «Movimiento abierto» de «ya ejecutado»', () => {
    const session = new LocalSession({ seed: 9 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    session.addDraft(SIDE.FRENCH, 6, 7);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);

    // Antes de ejecutar: la ventana sigue abierta (antes era indistinguible).
    assert.equal(observe(session, SIDE.FRENCH).movement.executed, false);

    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.confirmMovement(SIDE.FRENCH);
    session.confirmMovement(SIDE.SPANISH);

    // Después: la observación lo sabe sin leer game.state.
    const after = observe(session, SIDE.FRENCH);
    assert.equal(after.movement.executed, true);
    assert.equal(after.movement.state, MOVEMENT_STATE.EXECUTED);
  });

  test('resolutionApplied sigue a la sincronización física', () => {
    const session = new LocalSession({ seed: 9 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    session.addDraft(SIDE.FRENCH, 6, 7);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.confirmMovement(SIDE.FRENCH);
    session.confirmMovement(SIDE.SPANISH);
    session.acknowledgePhysicalMovement();

    assert.equal(session.publicModel().resolutionApplied, false);
    session.confirmResolution(SIDE.FRENCH);
    session.confirmResolution(SIDE.SPANISH);
    assert.equal(session.publicModel().resolutionApplied, true);
  });
});

describe('H1.2 — Asignaciones obsoletas', () => {
  test('un reclutamiento que cambia un origen asignado las descarta', () => {
    const session = ready();
    session.addDraft(SIDE.FRENCH, 11, 14);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    assert.equal(session.game.state.allocations.length, 1);

    session.game.state.hands.french.push('ordenes_napoleon');
    session.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 11 });

    assert.deepEqual(session.game.state.allocations, [], 'deben descartarse');
    assert.match(session.game.state.log.at(-1).msg, /Asignaciones francesas descartadas/);
  });

  test('reclutar en un área NO asignada conserva las asignaciones', () => {
    const session = ready();
    session.addDraft(SIDE.FRENCH, 11, 14);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);

    session.game.state.hands.french.push('ordenes_napoleon');
    session.playCard(SIDE.FRENCH, 'ordenes_napoleon', { area: 19 });

    assert.equal(session.game.state.allocations.length, 1, 'la asignación sigue siendo válida');
  });

  test('una cancelación que remapea por orderId no las descarta', () => {
    // Regresión: invalidar siempre rompía el flujo de cancelaciones, que
    // remapea las asignaciones por `orderId`.
    const session = ready();
    session.addDraft(SIDE.FRENCH, 6, 7);
    session.addDraft(SIDE.FRENCH, 19, 21);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }, { order: 1, cubes: 2 }]);

    const [first] = session.game.state.orders.french;
    session.game.state.hands.spanish.push('ordenes_interceptadas');
    session.playCard(SIDE.SPANISH, 'ordenes_interceptadas', { orderId: first.orderId });

    assert.ok(session.game.state.allocations.length >= 1, 'la superviviente conserva su asignación');
  });

  test('en Resolución no se tocan las asignaciones', () => {
    const session = new LocalSession({ seed: 9 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    session.addDraft(SIDE.FRENCH, 6, 7);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.confirmMovement(SIDE.FRENCH);
    session.confirmMovement(SIDE.SPANISH);
    session.acknowledgePhysicalMovement();
    const before = JSON.stringify(session.game.state.allocations);
    session.game.state.hands.french.push('tropas_elite');
    session.game.state.board[7].spanish = 1; // contienda para que sea legal
    if (session.game.state.hands.french.includes('tropas_elite')) {
      session.playCard(SIDE.FRENCH, 'tropas_elite', { area: 7 });
    }
    assert.equal(JSON.stringify(session.game.state.allocations), before);
  });
});

describe('E2.3 — Cartas de Resolución en zona sin contienda', () => {
  const intoResolution = () => {
    const game = new Game({ seed: 1 });
    game.setupStartingCards({ frenchCard: 'artilleria' });
    game.startOrders();
    game.startMovement();
    game.commitFrenchAllocations([]);
    game.executeMovement();
    game.startResolution();
    return game;
  };

  test('tropas_elite rechaza una zona sin contienda', () => {
    const game = intoResolution();
    game.state.hands.french.push('tropas_elite');
    game.state.board[7] = { french: 2, spanish: 0 };
    assert.throws(() => game.playCard(SIDE.FRENCH, 'tropas_elite', { area: 7 }), /debe estar en contienda/);
  });

  test('tropas_elite sigue valiendo en una zona en contienda', () => {
    const game = intoResolution();
    game.state.hands.french.push('tropas_elite');
    game.state.board[7] = { french: 2, spanish: 1 };
    assert.doesNotThrow(() => game.playCard(SIDE.FRENCH, 'tropas_elite', { area: 7 }));
    assert.equal(game.state.effects.resolutionBonuses.french.area, 7);
  });

  test('una carta rechazada por falta de contienda no se consume', () => {
    const game = intoResolution();
    game.state.hands.french.push('tropas_elite');
    game.state.board[7] = { french: 2, spanish: 0 };
    assert.throws(() => game.playCard(SIDE.FRENCH, 'tropas_elite', { area: 7 }));
    assert.ok(game.state.hands.french.includes('tropas_elite'), 'sigue en la mano');
  });

  test('fuego_cerrado mantiene el mismo criterio', () => {
    const game = intoResolution();
    game.state.hands.french.push('fuego_cerrado');
    game.state.board[7] = { french: 2, spanish: 0 };
    assert.throws(() => game.playCard(SIDE.FRENCH, 'fuego_cerrado', { area: 7 }), /contienda/);
  });
});

describe('UI de la corrección bilateral', () => {
  test('el botón hace aceptar al bot tras la petición de la persona', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    const block = src.slice(src.indexOf("document.querySelector('#request-correction')"));
    assert.match(block, /bots\.acceptCorrection\(\)/, 'debe delegar en el controlador');
  });

  test('se informa de quién aceptó ya la corrección', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    assert.match(src, /function botAcceptedHint/, 'debe haber un aviso de estado');
  });
});