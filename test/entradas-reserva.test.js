import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { GATE_AREAS, RESERVES_ENTER_TURN } from '../src/engine/index.js';
import { applyAction, ACTION, action } from '../src/bots/index.js';

const ready = (seed = 9, turn = RESERVES_ENTER_TURN) => {
  const session = new LocalSession({ seed });
  session.setupStartingCards('artilleria');
  session.acknowledgeStartingCards();
  session.game.state.turn = turn;
  return session;
};

describe('H1.1 — Entradas de reservas por la API de la sesión', () => {
  test('addDraft acepta from: null y la marca como entrada', () => {
    const session = ready();
    const model = session.addDraft(SIDE.FRENCH, null, 1);
    assert.equal(model.ownDraft.length, 1);
    const [draft] = model.ownDraft;
    assert.equal(draft.enter, true);
    assert.equal(draft.from, null);
    assert.equal(draft.to, 1);
  });

  test('acepta las cuatro puertas', () => {
    for (const gate of GATE_AREAS) {
      const session = ready();
      assert.doesNotThrow(() => session.addDraft(SIDE.FRENCH, null, gate), `puerta ${gate}`);
    }
  });

  test('undefined y cadena vacía también se interpretan como entrada', () => {
    for (const from of [undefined, '']) {
      const session = ready();
      assert.doesNotThrow(() => session.addDraft(SIDE.FRENCH, from, 1));
      assert.equal(session.privateModel(SIDE.FRENCH).ownDraft[0].enter, true);
    }
  });

  test('rechaza entradas antes del turno 3', () => {
    const session = ready(9, 1);
    assert.throws(() => session.addDraft(SIDE.FRENCH, null, 1), /turno 3/);
  });

  test('rechaza entradas de España', () => {
    const session = ready();
    assert.throws(() => session.addDraft(SIDE.SPANISH, null, 1), /solo Francia/);
  });

  test('rechaza puertas que no son de acceso', () => {
    const session = ready();
    for (const area of [2, 10, 14]) {
      assert.throws(() => session.addDraft(SIDE.FRENCH, null, area), /puertas|acceso/);
    }
  });

  test('rechaza la entrada si no quedan reservas en esa puerta', () => {
    const session = ready();
    session.game.state.reserves.gates[1] = 0;
    assert.throws(() => session.addDraft(SIDE.FRENCH, null, 1), /reservas/i);
  });

  test('un paquete puede mezclar una entrada y una salida', () => {
    const session = ready();
    session.addDraft(SIDE.FRENCH, null, 1);
    assert.doesNotThrow(() => session.addDraft(SIDE.FRENCH, 11, 14));
    const draft = session.privateModel(SIDE.FRENCH).ownDraft;
    assert.equal(draft.length, 2);
    assert.ok(draft.some((o) => o.enter));
  });

  test('una entrada inválida no se añade al borrador', () => {
    const session = ready(9, 1); // turno 1: demasiado pronto
    assert.throws(() => session.addDraft(SIDE.FRENCH, null, 1));
    assert.deepEqual(session.privateModel(SIDE.FRENCH).ownDraft, [], 'sin restos en el borrador');
  });
});

describe('H1.1 — Flujo completo de una entrada', () => {
  test('escribir → confirmar → revelar → ejecutar consume la reserva', () => {
    const session = ready();
    const before = session.game.state.reserves.gates[1];
    const cubesBefore = session.game.state.board[1].french;

    session.addDraft(SIDE.FRENCH, null, 1);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    assert.equal(session.game.state.phase, PHASE.MOVEMENT);

    session.commitFrenchAllocations([{ order: 0, cubes: 1 }]);
    session.executeMovement();

    assert.equal(session.game.state.movementExecuted, true);
    assert.equal(session.game.state.reserves.gates[1], before - 1, 'consume 1 reserva');
    assert.equal(session.game.state.board[1].french, cubesBefore + 1, 'entra 1 cubo');
  });

  test('la entrada conserva su orderId y se puede asignar por índice', () => {
    const session = ready();
    session.addDraft(SIDE.FRENCH, null, 6);
    session.confirm(SIDE.FRENCH);
    session.pass(SIDE.SPANISH);
    const [order] = session.game.state.orders.french;
    assert.equal(order.enter, true);
    assert.ok(order.orderId);
    assert.doesNotThrow(() => session.commitFrenchAllocations([{ order: 0, cubes: 1 }]));
  });

  test('la entrada cuenta para el cupo francés de 2 órdenes', () => {
    const session = ready();
    session.addDraft(SIDE.FRENCH, null, 1);
    session.addDraft(SIDE.FRENCH, 6, 7);
    // La tercera no cabe: la entrada y la salida ya consumen el cupo.
    assert.throws(() => session.addDraft(SIDE.FRENCH, 19, 21), /2 órdenes/);
  });
});

describe('H1.1 — El driver de bots reutiliza la API de la sesión', () => {
  test('el driver ya no necesita replicar la validación', () => {
    const session = ready();
    const model = applyAction(session, SIDE.FRENCH, action(ACTION.ADD_DRAFT, { from: null, to: 1 }));
    assert.equal(model.ownDraft.length, 1);
    assert.equal(model.ownDraft[0].enter, true);
  });

  test('el driver sigue rechazando lo que el motor rechaza', () => {
    const session = ready();
    assert.throws(
      () => applyAction(session, SIDE.FRENCH, action(ACTION.ADD_DRAFT, { from: null, to: 10 })),
      /puertas|acceso/,
    );
  });
});

describe('H1.1 — Control de la interfaz', () => {
  test('canEnterFromReserves solo habilita a Francia desde el turno 3 con reservas', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    const start = src.indexOf('function canEnterFromReserves');
    assert.ok(start !== -1, 'el helper debe existir en public/app.js');
    const end = src.indexOf('function privateView');
    const fnSrc = src.slice(start, end);
    // Se evalúa la función real del fichero, no una copia.
    const canEnter = new Function(
      'SIDE', 'RESERVES_ENTER_TURN', 'GATE_AREAS',
      `${fnSrc}\nreturn canEnterFromReserves;`,
    )(SIDE, RESERVES_ENTER_TURN, GATE_AREAS);

    const session = new LocalSession({ seed: 1 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();

    assert.equal(canEnter(session.publicModel(), session.game.state, SIDE.FRENCH), false, 'turno 1');
    assert.equal(canEnter(session.publicModel(), session.game.state, SIDE.SPANISH), false, 'turno 1 España');

    session.game.state.turn = RESERVES_ENTER_TURN;
    assert.equal(canEnter(session.publicModel(), session.game.state, SIDE.FRENCH), true, 'turno 3 Francia');
    assert.equal(canEnter(session.publicModel(), session.game.state, SIDE.SPANISH), false, 'turno 3 España');

    for (const gate of GATE_AREAS) session.game.state.reserves.gates[gate] = 0;
    assert.equal(canEnter(session.publicModel(), session.game.state, SIDE.FRENCH), false, 'sin reservas');
  });

  test('la UI ofrece el control de entrada y envía from: null', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    assert.match(src, /enter-from-outside/, 'debe existir el control');
    assert.match(src, /session\.addDraft\(activeSide, null, to\)/, 'debe enviar origen nulo');
    assert.match(src, /let enterMode = false/, 'debe tener estado para el modo');
  });
});