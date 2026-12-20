import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { physicalInstructions } from '../src/web/physical-instructions.js';
import { bindRuizButtons } from '../src/web/ui-bindings.js';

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

test('un pase rechazado conserva borradores; España corrige y Francia vuelve a pasar', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.board[4].spanish = 3;
  session.game.state.hands.french = ['turba'];
  session.playCard(SIDE.FRENCH, 'turba');
  session.acknowledgePreparation(SIDE.SPANISH);
  session.acknowledgePreparation(SIDE.FRENCH);

  session.addDraft(SIDE.SPANISH, 4, 5, 1);
  session.addDraft(SIDE.SPANISH, 4, 8, 1);
  session.confirm(SIDE.SPANISH); // El paquete erróneo puede ser el primero.
  session.addDraft(SIDE.FRENCH, 6, 7);
  assert.throws(() => session.pass(SIDE.FRENCH), /turba se dispersa/i);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
  assert.deepEqual(session.privateModel(SIDE.SPANISH).ownDraft.map((o) => o.cubes), [1, 1]);
  assert.deepEqual(session.privateModel(SIDE.FRENCH).ownDraft.map((o) => [o.from, o.to]), [[6, 7]]);
  assert.equal(session.privateModel(SIDE.SPANISH).ownConfirmed, false);
  assert.equal(session.privateModel(SIDE.FRENCH).ownConfirmed, false);
  assert.deepEqual(session.game.state.orders, { french: [], spanish: [] });

  session.removeDraft(SIDE.SPANISH, 1);
  session.addDraft(SIDE.SPANISH, 4, 8, 2);
  session.confirm(SIDE.SPANISH);
  session.pass(SIDE.FRENCH); // Pasar sí vacía el borrador propio: Francia ordena pasar.
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  assert.deepEqual(session.game.state.orders.spanish.map((o) => o.cubes), [1, 2]);
  assert.deepEqual(session.game.state.orders.french, []);
});

test('una preparación confirmada cierra robar y denegar mientras el rival sigue pendiente', async () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.hands.french = ['daoiz', 'velarde', 'manolas'];
  session.game.state.hands.spanish = ['murat'];
  session.acknowledgePreparation(SIDE.FRENCH);

  const before = JSON.stringify(session.game.state);
  const french = session.privateModel(SIDE.FRENCH);
  assert.equal(session.privateModel(SIDE.SPANISH).preparationAcknowledged, false);
  assert.equal(french.canDenyDraw, false);
  assert.throws(() => session.denyDraw(SIDE.FRENCH), /confirmada/);
  assert.throws(() => session.draw(SIDE.FRENCH), /confirmada/);
  assert.equal(JSON.stringify(session.game.state), before);
  assert.equal(session.privateModel(SIDE.FRENCH).canDenyDraw, false);

  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /Tu decisión está cerrada/);
});

test('la sesión web ofrece y aplica la denegación reglamentaria del robo', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.hands.spanish = ['daoiz', 'velarde', 'manolas'];
  assert.equal(session.privateModel(SIDE.FRENCH).canDenyDraw, true);
  session.denyDraw(SIDE.FRENCH);
  assert.equal(session.game.state.denial.spanish, true);
  assert.throws(() => session.draw(SIDE.SPANISH), /denegada/);
});

test('la denegación web rechaza una diferencia insuficiente y llega a la UI', async () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.hands.spanish = ['daoiz', 'velarde'];
  assert.equal(session.privateModel(SIDE.FRENCH).canDenyDraw, false);
  assert.throws(() => session.denyDraw(SIDE.FRENCH), /3\+ cartas/);
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /deny-draw/);
  assert.match(app, /Denegar robo rival/);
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

test('la mesa pública anuncia Colaboración sin revelar la carta descartada', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.hands.french = ['colaboracion'];
  session.game.state.hands.spanish = ['manolas', 'daoiz'];
  session.playCard(SIDE.FRENCH, 'colaboracion', { discardCardId: 'daoiz' });
  const publicModel = session.publicModel();
  assert.ok(publicModel.log.some((entry) => /descarta una carta al azar/.test(entry.msg)));
  assert.ok(publicModel.log.every((entry) => !/Manolas|Daoiz/.test(entry.msg)));
});

test('la sesión web guía robo, carta inmediata y avance de Preparación', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.decks.french = ['turba'];
  session.draw(SIDE.FRENCH);
  assert.throws(() => session.draw(SIDE.SPANISH), /inmediatamente/);
  assert.throws(() => session.acknowledgePreparation(SIDE.FRENCH), /inmediatamente/);
  session.playCard(SIDE.FRENCH, 'turba');
  session.acknowledgePreparation(SIDE.FRENCH);
  session.acknowledgePreparation(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
});

test('confirmar Preparación desde el rival no revela la carta inmediata ni muta el feed', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.hands.french = ['turba'];
  const beforeState = JSON.stringify(session.game.state);
  const beforeFeed = JSON.stringify(session.publicModel().log);

  assert.throws(
    () => session.acknowledgePreparation(SIDE.SPANISH),
    (error) => {
      assert.match(error.message, /carta inmediata pendiente/i);
      assert.doesNotMatch(error.message, /turba|turba se dispersa/i);
      return true;
    },
  );
  assert.equal(JSON.stringify(session.game.state), beforeState);
  assert.equal(JSON.stringify(session.publicModel().log), beforeFeed);
  assert.equal(session.privateModel(SIDE.FRENCH).hand.includes('turba'), true);
  assert.equal(session.publicModel().phase, PHASE.PREPARATION);

  session.playCard(SIDE.FRENCH, 'turba');
  session.acknowledgePreparation(SIDE.FRENCH);
  session.acknowledgePreparation(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
});

test('la sesión web propaga los cubos de Turba desde la carta hasta ejecutar la división', () => {
  const session = ready();
  session.game.state.turn = 2;
  session.game.state.phase = PHASE.PREPARATION;
  session.game.state.board[4].spanish = 3;
  session.game.state.hands.french = ['turba'];
  session.playCard(SIDE.FRENCH, 'turba');
  session.acknowledgePreparation(SIDE.SPANISH);
  session.acknowledgePreparation(SIDE.FRENCH);

  session.addDraft(SIDE.SPANISH, 4, 5, 1);
  session.addDraft(SIDE.SPANISH, 4, 8, 2);
  assert.deepEqual(session.privateModel(SIDE.SPANISH).ownDraft.map((o) => o.cubes), [1, 2]);
  session.confirm(SIDE.SPANISH);
  session.pass(SIDE.FRENCH);
  assert.deepEqual(session.game.state.orders.spanish.map((o) => o.cubes), [1, 2]);
  session.executeMovement();
  assert.equal(session.game.state.board[4].spanish, 0);
  assert.equal(session.game.state.board[5].spanish, 1);
  assert.equal(session.game.state.board[8].spanish, 3);
});

test('la UI muestra el control de cubos y evita el robo repetido', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /id="cubes"/);
  assert.match(app, /preparationDrawn/);
  assert.match(app, /aria-live="polite"/);
  assert.match(app, /pub\.log\.map/);
});

test('la preparación inicial se registra sin filtrar cartas privadas', () => {
  const session = new LocalSession({ seed: 9 });
  const initial = session.publicModel();
  assert.ok(initial.log.some((entry) => /fase de Preparación/.test(entry.msg)));
  session.setupStartingCards('murat');
  const publicLog = session.publicModel().log.map((entry) => entry.msg).join(' ');
  assert.doesNotMatch(publicLog, /Murat|José Blas/);
  assert.equal(session.privateModel(SIDE.SPANISH).startingCardChoice, null);
  assert.equal(session.privateModel(SIDE.FRENCH).startingCardChoice, 'murat');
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

test('la UI usa el título formal de Murat en la elección y la confirmación iniciales', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /Elegir \$\{cardName\('murat'\)\}/);
  assert.match(app, /cardName\(state\.inPlay\.french\.includes\('artilleria'\) \? 'artilleria' : 'murat'\)/);
  assert.doesNotMatch(app, /Elegir Murat|['"]Murat \(en la mano\)/);
});

test('la sesión abre una ventana de cartas de Movimiento y exige confirmación de ambos', () => {
  const session = ready();
  session.game.state.turn = 3;
  session.game.state.hands.french = ['murat'];
  session.addDraft(SIDE.SPANISH, 9, 14);
  session.addDraft(SIDE.FRENCH, 6, 7, null, { conditionedOn: 'murat' });
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.playCard(SIDE.FRENCH, 'murat');
  session.confirmMovement(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
});

test('la sesión abre Resolución antes de aplicar bajas y expone el objetivo de Daoiz', () => {
  const session = ready();
  session.game.state.board[2].spanish = 1;
  session.game.state.board[2].french = 1;
  session.pass(SIDE.SPANISH);
  session.pass(SIDE.FRENCH);
  session.executeMovement();
  session.acknowledgePhysicalMovement();
  session.game.state.hands.spanish = ['daoiz'];
  session.playCard(SIDE.SPANISH, 'daoiz', { area: 2 });
  session.confirmResolution(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.RESOLUTION);
  assert.equal(session.game.state.resolutionApplied, false);
  session.confirmResolution(SIDE.FRENCH);
  assert.equal(session.game.state.resolutionApplied, true);
  assert.equal(session.resolutionPhysicalAcknowledged, false);
  session.acknowledgePhysicalResolution();
  assert.equal(session.resolutionPhysicalAcknowledged, true);
});

test('la UI conserva objetivos reales de cartas y la ventana bilateral', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /spanishArea/);
  assert.match(app, /orderId = order\.value/);
  assert.match(app, /preparationCards/);
  assert.match(app, /state\.resolutionApplied && own\.resolutionConfirmed/);
});

test('un Movimiento rechazado reabre confirmaciones sin perder órdenes ni asignaciones', () => {
  const session = ready();
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.pass(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  const orderId = session.game.state.orders.french[0].orderId;
  session.game.state.allocations = [{ order: 0, orderId, cubes: 99 }];
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado sin cambios/);
  assert.equal(session.movementConfirmed.french, false);
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  assert.equal(session.game.state.orders.french[0].orderId, orderId);
});

test('Tiesto en sesión: anuncio, elección, asignación y dos confirmaciones dejan 1 en origen', () => {
  const session = ready();
  session.game.state.board[6].french = 3;
  session.game.state.hands.spanish = ['tiesto_legrand'];
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.pass(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.playCard(SIDE.SPANISH, 'tiesto_legrand');
  const orderId = session.game.state.orders.french[0].orderId;
  assert.equal(session.privateModel(SIDE.SPANISH).pendingDecision.selectedOrderId, null);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.chooseTiestoLegrandGroup(SIDE.FRENCH, orderId);
  assert.equal(session.privateModel(SIDE.FRENCH).pendingDecision.selectedOrderId, orderId);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
  assert.equal(session.game.state.board[6].french, 1);
  assert.equal(session.game.state.board[7].french, 2);
});

test('fallo de Movimiento: España edita el paquete solo tras consentimiento bilateral y reintenta', () => {
  const session = ready();
  session.game.state.board[9].spanish = 2;
  session.game.state.board[9].french = 1;
  session.game.state.board[4].spanish = 2;
  session.addDraft(SIDE.SPANISH, 9, 14); // revelada, pero ilegal: abandona toda la zona en liza
  session.pass(SIDE.FRENCH);
  session.confirm(SIDE.SPANISH);
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado sin cambios/);
  assert.equal(session.publicModel().movementRecovery.requested.spanish, false);
  session.requestMovementCorrection(SIDE.SPANISH);
  assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  session.requestMovementCorrection(SIDE.FRENCH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
  session.removeDraft(SIDE.SPANISH, 0);
  session.addDraft(SIDE.SPANISH, 4, 5);
  session.confirm(SIDE.SPANISH);
  session.pass(SIDE.FRENCH);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
  assert.equal(session.game.state.board[5].spanish, 2);
});

test('rechazo español seguido de movimiento francés es atómico y permite reintento', () => {
  const session = ready();
  session.game.state.board[9].spanish = 2;
  session.game.state.board[9].french = 1;
  session.game.state.board[4].spanish = 2;
  session.addDraft(SIDE.SPANISH, 9, 14);
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  const beforeBoard = JSON.stringify(session.game.state.board);
  const beforeReserves = JSON.stringify(session.game.state.reserves);
  const beforeEffects = JSON.stringify(session.game.state.effects);
  const beforeRng = session.game.rng.getState();
  const beforeFeed = JSON.stringify(session.publicModel().log);
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado/);
  assert.equal(JSON.stringify(session.game.state.board), beforeBoard);
  assert.equal(JSON.stringify(session.game.state.reserves), beforeReserves);
  assert.equal(JSON.stringify(session.game.state.effects), beforeEffects);
  assert.equal(session.game.rng.getState(), beforeRng);
  assert.equal(JSON.stringify(session.publicModel().log), beforeFeed);
  assert.match(session.publicModel().movementRecovery.reason, /España no puede cumplir/);

  session.requestMovementCorrection(SIDE.SPANISH);
  session.requestMovementCorrection(SIDE.FRENCH);
  session.removeDraft(SIDE.SPANISH, 0);
  session.addDraft(SIDE.SPANISH, 4, 5);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.board[7].french, 2);
});

test('un rechazo francés permite corregir asignación y reintentar sin volver a Órdenes', () => {
  const session = ready();
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.pass(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  const orderId = session.game.state.orders.french[0].orderId;
  const beforeEffects = JSON.stringify(session.game.state.effects);
  const beforeRng = session.game.rng.getState();
  session.commitFrenchAllocations([{ order: 0, orderId, cubes: 99 }]);
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado/);
  assert.equal(session.game.rng.getState(), beforeRng);
  assert.equal(JSON.stringify(session.game.state.effects), beforeEffects);
  assert.ok(session.publicModel().movementRecovery);

  session.commitFrenchAllocations([{ order: 0, orderId, cubes: 2 }]);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
  assert.equal(session.game.state.board[7].french, 2);
  assert.equal(session.publicModel().movementRecovery, null);
  assert.equal(session.privateModel(SIDE.FRENCH).movementConfirmed, false);
  assert.doesNotMatch(JSON.stringify(session.publicModel()), /Movimiento rechazado|corrección bilateral/i);
});

test('Tiesto seleccionado se recupera bilateralmente y reintenta sin perder carta ni ID', () => {
  const session = ready();
  session.game.state.board[6].french = 3;
  session.game.state.board[7].spanish = 2;
  session.game.state.board[4].spanish = 2;
  session.game.state.hands.spanish = ['tiesto_legrand'];
  session.addDraft(SIDE.SPANISH, 7, 6);
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.playCard(SIDE.SPANISH, 'tiesto_legrand');
  const frenchOrderId = session.game.state.orders.french[0].orderId;
  session.chooseTiestoLegrandGroup(SIDE.FRENCH, frenchOrderId);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado/);

  session.requestMovementCorrection(SIDE.SPANISH);
  session.requestMovementCorrection(SIDE.FRENCH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
  assert.deepEqual(session.game.state.hands.spanish, ['tiesto_legrand']);
  assert.deepEqual(session.game.state.orders, { french: [], spanish: [] });
  assert.equal(session.drafts.french[0].orderId, frenchOrderId);

  session.removeDraft(SIDE.SPANISH, 0);
  session.addDraft(SIDE.SPANISH, 4, 5);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.playCard(SIDE.SPANISH, 'tiesto_legrand');
  session.chooseTiestoLegrandGroup(SIDE.FRENCH, session.game.state.orders.french[0].orderId);
  session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
  assert.equal(session.game.state.board[6].french, 1);
  assert.equal(session.game.state.board[7].french, 2);
  assert.equal(session.game.state.hands.spanish.includes('tiesto_legrand'), false);
});

test('Presos asociado se restaura con su carta y puede reintentarse tras corregir', () => {
  const session = ready();
  session.game.state.board[9].spanish = 1;
  session.game.state.board[4].spanish = 2;
  session.game.state.board[4].french = 1;
  session.game.state.board[6].french = 2;
  session.game.state.board[15] = { french: 0, spanish: 0 };
  session.game.state.hands.spanish = ['presos_carcel'];
  session.addDraft(SIDE.SPANISH, 9, 15);
  session.addDraft(SIDE.SPANISH, 4, 5);
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  const selectedOrderId = session.game.state.orders.spanish[0].orderId;
  session.playCard(SIDE.SPANISH, 'presos_carcel', { orderId: selectedOrderId, area: 15 });
  session.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
  session.confirmMovement(SIDE.SPANISH);
  assert.throws(() => session.confirmMovement(SIDE.FRENCH), /Movimiento rechazado/);

  session.requestMovementCorrection(SIDE.SPANISH);
  session.requestMovementCorrection(SIDE.FRENCH);
  assert.equal(session.game.state.phase, PHASE.ORDERS);
  assert.deepEqual(session.game.state.hands.spanish, ['presos_carcel']);
  assert.equal(session.game.state.effects.presosSelection, null);
  session.removeDraft(SIDE.SPANISH, 1);
  session.confirm(SIDE.SPANISH);
  session.confirm(SIDE.FRENCH);
  session.playCard(SIDE.SPANISH, 'presos_carcel', { orderId: session.game.state.orders.spanish[0].orderId, area: 15 });
  session.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
  session.confirmMovement(SIDE.SPANISH);
  session.confirmMovement(SIDE.FRENCH);
  assert.equal(session.game.state.movementExecuted, true);
  assert.equal(session.game.state.effects.presosActive, true);
  assert.equal(session.game.state.board[15].spanish, 1);
});

test('harness DOM mínimo enlaza ambos botones de Ruiz y distingue sus combinaciones', () => {
  const buttons = ['pair', 'fusilamientos'].map((value) => ({
    dataset: { ruiz: value },
    addEventListener(type, handler) { this.type = type; this.handler = handler; },
  }));
  const selected = [];
  bindRuizButtons({ querySelectorAll: () => buttons }, (run) => run(), (cards) => selected.push(cards));
  buttons.forEach((button) => button.handler({ currentTarget: button }));
  assert.deepEqual(selected, [
    ['jacinto_ruiz', 'alcalde_mostoles'],
    ['jacinto_ruiz'],
  ]);
});

test('Ruiz ofrece ambas combinaciones y conserva Alcalde al elegir Fusilamientos', async () => {
  const session = ready();
  session.game.state.hands.spanish = ['jacinto_ruiz', 'alcalde_mostoles'];
  session.game.state.inPlay.french = ['fusilamientos'];
  assert.match((await readFile(new URL('../public/app.js', import.meta.url), 'utf8')), /data-ruiz="pair"/);
  assert.match((await readFile(new URL('../public/app.js', import.meta.url), 'utf8')), /data-ruiz="fusilamientos"/);
  session.activateSpanishVictory(SIDE.SPANISH, ['jacinto_ruiz']);
  assert.deepEqual(session.game.state.hands.spanish, ['alcalde_mostoles']);
});
