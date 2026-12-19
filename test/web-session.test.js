import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { physicalInstructions } from '../src/web/physical-instructions.js';

const ready = (seed = 9, frenchCard = 'artilleria') => {
  const session = new LocalSession({ seed });
  session.setupStartingCards(frenchCard);
  session.acknowledgeStartingCards();
  return session;
};

test('la sesión separa borradores y solo revela al confirmar ambos', () => {
  const session = ready();
  session.addDraft(SIDE.SPANISH, 9, 14);
  assert.deepEqual(session.privateModel(SIDE.SPANISH).ownDraft.map((o) => [o.from, o.to]), [[9, 14]]);
  assert.deepEqual(session.privateModel(SIDE.FRENCH).ownDraft, []);
  assert.equal(session.publicModel().movementRevealed, false);

  session.confirm(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
  assert.equal(session.privateModel(SIDE.FRENCH).revealedOrders, null);
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.FRENCH);
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  assert.deepEqual(session.privateModel(SIDE.SPANISH).revealedOrders.spanish[0].from, 9);
});

test('recorrido real: movimiento y resolución usan Game, no un mock', () => {
  const session = ready();
  session.addDraft(SIDE.SPANISH, 9, 14);
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.executeMovement();
  assert.equal(session.game.state.board[14].spanish, 1);
  assert.equal(session.game.state.board[7].french, 2);
  assert.equal(session.game.state.movementExecuted, true);
  session.acknowledgePhysicalMovement();
  assert.equal(session.game.state.phase, PHASE.RESOLUTION);
  assert.throws(() => session.resolve(), /tablero físico refleja la Resolución/);
  session.acknowledgePhysicalResolution();
  session.resolve();
  assert.equal(session.game.state.turn, 2);
  assert.equal(session.game.state.phase, PHASE.PREPARATION);
  session.beginOrders();
  assert.equal(session.game.state.phase, PHASE.ORDERS);
});

test('pasar no borra el paquete confirmado del rival', () => {
  const session = ready();
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.FRENCH);
  session.pass(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  assert.deepEqual(session.game.state.orders.french.map((o) => [o.from, o.to]), [[6, 7]]);
  assert.deepEqual(session.game.state.orders.spanish, []);
});

test('las instrucciones físicas conservan todas las entradas de la fase y turno', () => {
  const movement = Array.from({ length: 13 }, (_, index) => ({
    turn: 1,
    phase: PHASE.MOVEMENT,
    msg: `movimiento-${index + 1}`,
  }));
  const log = [
    { turn: 1, phase: PHASE.RESOLUTION, msg: 'otra fase' },
    ...movement,
    { turn: 2, phase: PHASE.MOVEMENT, msg: 'otro turno' },
  ];

  assert.deepEqual(
    physicalInstructions(log, 1, PHASE.MOVEMENT).map((entry) => entry.msg),
    movement.map((entry) => entry.msg),
  );
});

test('la UI tiene una sola ruta de confirmación y avance de Resolución', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.equal((app.match(/session\.resolve\(\)/g) ?? []).length, 1);
  assert.doesNotMatch(app, /\.onclick\s*=.*acknowledgePhysicalMovement/);
  assert.match(app, /ack-resolution/);
  assert.match(app, /Confirmar sincronización de la Resolución/);
});

test('la carta inicial requiere elección y confirmación física', () => {
  const session = new LocalSession({ seed: 9 });
  assert.equal(session.game.state.phase, PHASE.PREPARATION);
  assert.deepEqual(session.game.state.inPlay.french, []);
  session.setupStartingCards('murat');
  assert.deepEqual(session.game.state.inPlay.french, []);
  assert.equal(session.game.state.phase, PHASE.PREPARATION);
  session.acknowledgeStartingCards();
  assert.equal(session.game.state.phase, PHASE.ORDERS);
});
