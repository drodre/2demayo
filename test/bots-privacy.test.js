import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import {
  observe, assertFair, auditSession, PrivacyViolation, guarded, manualPolicy,
  MOVEMENT_STATE, MOVEMENT_UNCERTAIN, RESOLUTION_STATE, ACTION, action, describeAction,
  applyAction, applyDecision, step, createRunner, firstLegalPolicy,
} from '../src/bots/index.js';

const ready = (seed = 9, frenchCard = 'artilleria') => {
  const session = new LocalSession({ seed });
  session.setupStartingCards(frenchCard);
  session.acknowledgeStartingCards();
  return session;
};

const moveToMovement = (session) => {
  session.addDraft(SIDE.FRENCH, 6, 7);
  session.confirm(SIDE.FRENCH);
  session.pass(SIDE.SPANISH);
  return session;
};

describe('Observación de bots', () => {
  test('la observación solo contiene datos de la mesa y del bando que decide', () => {
    const session = new LocalSession({ seed: 4 });
    const french = observe(session, SIDE.FRENCH);
    const spanish = observe(session, SIDE.SPANISH);

    for (const [side, obs] of [[SIDE.FRENCH, french], [SIDE.SPANISH, spanish]]) {
      assert.equal(obs.side, side);
      assert.equal(obs.turn, 1);
      assert.equal(obs.phase, PHASE.PREPARATION);
      assert.deepEqual(obs.board[1], { french: 2, spanish: 0 });
      assert.equal(obs.gates.length, 4);
      assert.deepEqual(obs.gates.map((g) => g.area), [1, 6, 16, 20]);
      assert.equal(assertFair(obs), true);
    }
  });

  test('cada bando ve exclusivamente su mano', () => {
    const session = new LocalSession({ seed: 4 });
    session.setupStartingCards('murat');
    const french = observe(session, SIDE.FRENCH);
    const spanish = observe(session, SIDE.SPANISH);

    assert.deepEqual(french.hand, ['murat']);
    assert.deepEqual(spanish.hand, ['jose_blas_molina']);
    assert.notDeepEqual(french.hand, spanish.hand);
    assert.equal(spanish.startingCardChoice, null, 'solo Francia conoce su carta inicial');
    assert.equal(french.startingCardChoice, 'murat');
  });

  test('no expone mazos, estado bruto del motor ni el log privado', () => {
    const session = ready();
    const obs = observe(session, SIDE.FRENCH);
    const json = JSON.stringify(obs);

    assert.equal('decks' in obs, false);
    assert.equal('state' in obs, false);
    assert.equal('effects' in obs, false);
    assert.equal(json.includes('"decks"'), false);
    // `movement.state` / `resolution.state` son estados operativos legítimos;
    // el estado bruto del motor solo podría colarse como clave raíz.
    assert.equal(json.includes('"state":{"turn"'), false);
    // El log publicado no contiene identidades privadas de cartas.
    assert.equal(obs.publicLog.some((entry) => /conserva (Artillería|Mariscal Murat)/.test(entry.msg)), false);
  });

  test('las órdenes del rival aparecen solo tras la revelación simultánea', () => {
    const session = ready();
    const before = observe(session, SIDE.SPANISH);
    assert.equal(before.revealedOrders, null);
    assert.equal(before.movement.state, MOVEMENT_STATE.NOT_STARTED);

    session.addDraft(SIDE.FRENCH, 6, 7);
    session.confirm(SIDE.FRENCH);
    assert.equal(observe(session, SIDE.SPANISH).revealedOrders, null, 'confirmar no revela');

    session.pass(SIDE.SPANISH);
    const after = observe(session, SIDE.SPANISH);
    assert.equal(after.movement.state, MOVEMENT_UNCERTAIN);
    assert.equal(after.revealedOrders.french.length, 1);
    assert.equal(after.revealedOrders.french[0].from, 6);
  });

  test('la ejecución del Movimiento no es observable desde la mesa', () => {
    const session = moveToMovement(ready());
    const before = observe(session, SIDE.FRENCH);
    // `movementExecuted` no está en ningún modelo público/privado.
    assert.equal('movementExecuted' in session.publicModel(), false);
    assert.equal('movementExecuted' in session.privateModel(SIDE.FRENCH), false);
    assert.equal(before.movement.executed, null);
    assert.equal(before.movement.state, MOVEMENT_UNCERTAIN);

    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.confirmMovement(SIDE.FRENCH);
    session.confirmMovement(SIDE.SPANISH);

    // Tras ejecutar, los datos públicos son idénticos: no se puede distinguir.
    const after = observe(session, SIDE.FRENCH);
    assert.equal(after.movement.state, MOVEMENT_UNCERTAIN);
    assert.equal(after.movement.executed, null);
    // Pero el motor sí los distingue (estado interno), y el driver debe
    // sobrevivir a un reintento en el estado equivocado.
    assert.equal(session.game.state.movementExecuted, true);
    assert.throws(() => session.commitFrenchAllocations([{ order: 0, cubes: 2 }]), /antes de ejecutar/);
  });

  test('la Resolución aplicada solo se deduce con la sincronización física confirmada', () => {
    const session = moveToMovement(ready());
    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.executeMovement();
    session.acknowledgePhysicalMovement();

    const awaiting = observe(session, SIDE.FRENCH);
    assert.equal(awaiting.resolution.state, RESOLUTION_STATE.AWAITING_CARDS);
    assert.equal(awaiting.resolution.applied, false);
    assert.equal(awaiting.movement.state, MOVEMENT_STATE.EXECUTED, 'en Resolución ya se sabe que se ejecutó');

    session.confirmResolution(SIDE.FRENCH);
    session.confirmResolution(SIDE.SPANISH);
    session.acknowledgePhysicalResolution();
    const applied = observe(session, SIDE.FRENCH);
    assert.equal(applied.resolution.state, RESOLUTION_STATE.APPLIED);
    assert.equal(applied.resolution.applied, true);
  });
});

describe('Contrato de privacidad', () => {
  test('assertFair rechaza un bando equivocado', () => {
    const session = ready();
    const obs = observe(session, SIDE.FRENCH);
    assert.throws(() => assertFair(obs, SIDE.SPANISH), PrivacyViolation);
    assert.match(
      (() => { try { assertFair(obs, SIDE.SPANISH); } catch (e) { return e.message; } })(),
      /decide 'spanish'/,
    );
  });

  test('assertFair rechaza campos prohibidos inyectados', () => {
    const session = ready();
    const base = observe(session, SIDE.FRENCH);
    for (const key of ['decks', 'effects', 'movementExecuted', 'resolutionApplied', 'seed']) {
      const forged = { ...base, [key]: {} };
      assert.throws(() => assertFair(forged), PrivacyViolation, `debe rechazar '${key}'`);
    }
  });

  test('assertFair rechaza el estado bruto en la raíz pero no claves anidadas legítimas', () => {
    const session = ready();
    const base = observe(session, SIDE.FRENCH);
    assert.equal(base.movement.state, MOVEMENT_STATE.NOT_STARTED, 'movement.state es legítimo');
    assert.throws(() => assertFair({ ...base, state: {} }), PrivacyViolation);
  });

  test('assertFair rechaza una mano anidada fuera del campo propio', () => {
    const session = ready();
    const base = observe(session, SIDE.FRENCH);
    const forged = { ...base, rival: { hand: ['jose_blas_molina'] } };
    assert.throws(() => assertFair(forged), PrivacyViolation);
  });

  test('assertFair rechaza órdenes visibles antes de la revelación', () => {
    const session = ready();
    const base = observe(session, SIDE.SPANISH);
    assert.equal(base.movement.state, MOVEMENT_STATE.NOT_STARTED);
    const forged = { ...base, revealedOrders: { french: [{ from: 6, to: 7 }], spanish: [] } };
    assert.throws(() => assertFair(forged), /antes de la revelación/);
  });

  test('auditSession confirma que los modelos de la sesión no filtran', () => {
    const session = ready();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const audit = auditSession(session, side);
      assert.deepEqual(audit.problems, [], `privateModel(${side}) no debe filtrar`);
      assert.equal(audit.ok, true);
    }
    const pub = session.publicModel();
    assert.equal('hands' in pub, false);
    assert.equal('drafts' in pub, false);
  });

  test('auditSession detecta un privateModel que publicara la mano rival', () => {
    const session = ready();
    const original = session.privateModel.bind(session);
    session.privateModel = (side) => ({ ...original(side), rivalHand: ['x'] });
    const audit = auditSession(session, SIDE.FRENCH);
    assert.equal(audit.ok, false);
    assert.match(audit.problems.join('; '), /rivalHand/);
  });

  test('guarded audita antes de decidir y transmite la observación', () => {
    const session = ready();
    const seen = [];
    const policy = guarded({
      id: 'spy',
      decide(obs) { seen.push(obs.side); return null; },
    });
    policy.decide(observe(session, SIDE.FRENCH));
    assert.deepEqual(seen, [SIDE.FRENCH]);
    assert.throws(() => policy.decide({ side: SIDE.FRENCH, decks: {} }), PrivacyViolation);
    assert.deepEqual(seen, [SIDE.FRENCH], 'una observación sucia no llega a la política');
  });

  test('la sesión completa nunca publica el log privado en la observación', () => {
    const session = new LocalSession({ seed: 4 });
    session.setupStartingCards('murat');
    const obs = observe(session, SIDE.SPANISH);
    // El log privado dice «Francia conserva Mariscal Murat».
    assert.ok(session.game.state.log.some((e) => /conserva Mariscal Murat/.test(e.msg)));
    assert.ok(obs.publicLog.every((entry) => !/conserva Mariscal Murat/.test(entry.msg)));
  });
});

describe('Acciones y driver', () => {
  test('action() valida el tipo y los campos', () => {
    assert.deepEqual(action(ACTION.DRAW), { type: 'draw' });
    assert.throws(() => action('no-existe'), /desconocida/);
    assert.throws(() => action(ACTION.DRAW, { foo: 1 }), /campo no reconocido/);
  });

  test('describeAction produce texto sin datos privados', () => {
    assert.match(describeAction(action(ACTION.DRAW)), /robar/);
    assert.match(describeAction(action(ACTION.PLAY_CARD, { cardId: 'daoiz', target: { area: 3 } })), /daoiz/);
    assert.match(describeAction(action(ACTION.ADD_DRAFT, { from: 9, to: 14 })), /9→14/);
  });

  test('manualPolicy consume el guion y se detiene al vaciarse', () => {
    const policy = manualPolicy([action(ACTION.DRAW), action(ACTION.ACK_PREPARATION)]);
    assert.equal(policy.decide({}).type, ACTION.DRAW);
    assert.equal(policy.remaining(), 1);
    assert.equal(policy.decide({}).type, ACTION.ACK_PREPARATION);
    assert.equal(policy.decide({}), null);
  });

  test('applyDecision aplica en orden y se detiene en el primer error', () => {
    const session = ready();
    const { applied, error } = applyDecision(session, SIDE.FRENCH, [
      action(ACTION.ADD_DRAFT, { from: 999, to: 1 }), // área inexistente: el motor la rechaza
      action(ACTION.PASS),
    ]);
    assert.ok(error, 'debe detenerse en la orden inválida');
    assert.equal(applied.length, 0, 'no debe pasar después de un error');
    assert.equal(session.publicModel().phase, PHASE.ORDERS);
  });

  test('applyDecision confirma un paquete válido y actualiza la fase', () => {
    const session = ready();
    const { applied, error } = applyDecision(session, SIDE.FRENCH, [
      action(ACTION.ADD_DRAFT, { from: 6, to: 7 }),
      action(ACTION.PASS),
    ]);
    assert.equal(error, undefined);
    assert.deepEqual(applied.map((a) => a.type), [ACTION.ADD_DRAFT, ACTION.PASS]);
    assert.equal(session.publicModel().phase, PHASE.ORDERS);
    // Pasar de Francia vacía su borrador; España aún no confirmó.
    assert.deepEqual(session.privateModel(SIDE.FRENCH).ownDraft, []);
  });

  test('createRunner registra cada acción aplicada', () => {
    const session = ready();
    const runner = createRunner();
    const policy = manualPolicy([
      action(ACTION.ADD_DRAFT, { from: 6, to: 7 }),
      action(ACTION.CONFIRM),
    ]);
    // El primer paso añade la orden; el segundo confirma. `step` ejecuta toda
    // la lista de una vez, así que el registro guarda ambos intentos aunque el
    // segundo sea rechazado por el orden de la sesión.
    runner.run(session, SIDE.FRENCH, policy);
    const log = runner.drain();
    assert.deepEqual(log.map((entry) => entry.side), [SIDE.FRENCH]);
    assert.match(log[0].description, /orden 6→7/);
    assert.equal(runner.drain().length, 0, 'drain vacía el registro');
  });

  test('step devuelve la observación y el error sin lanzar', () => {
    const session = ready();
    const policy = manualPolicy([action(ACTION.ADD_DRAFT, { from: 999, to: 1 })]);
    const result = step(session, SIDE.SPANISH, policy);
    assert.equal(result.observation.side, SIDE.SPANISH);
    assert.ok(result.error instanceof Error);
    assert.deepEqual(result.applied, []);
  });

  test('una acción legítima de un bando no puede actuar por el rival', () => {
    const session = ready();
    // En la ventana de Movimiento la sesión permite jugar cartas, pero la
    // comprobación de propiedad la hace el motor: España no puede jugar Murat.
    const moving = moveToMovement(session);
    moving.game.state.hands.spanish.push('murat');
    const { error } = applyDecision(moving, SIDE.SPANISH, [
      action(ACTION.PLAY_CARD, { cardId: 'murat' }),
    ]);
    assert.ok(error);
    assert.match(error.message, /no es una carta de España/);
  });
});
describe('Política de referencia del Hito 0', () => {
  test('firstLegalPolicy recorre Preparación hasta Órdenes sin heurística', () => {
    const session = new LocalSession({ seed: 5 });
    const runner = createRunner();
    const policies = { [SIDE.FRENCH]: firstLegalPolicy(), [SIDE.SPANISH]: firstLegalPolicy() };

    // Francia elige carta inicial; ambos confirman la preparación física.
    for (let guard = 0; guard < 12 && session.publicModel().phase === PHASE.PREPARATION; guard++) {
      for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
        const { error } = runner.run(session, side, policies[side]);
        assert.equal(error, undefined, `paso sin error en ${side}: ${error?.message}`);
      }
    }
    assert.equal(session.publicModel().phase, PHASE.ORDERS);
    assert.equal(session.publicModel().startingCardsDone, true);
  });

  test('firstLegalPolicy confirma la ventana de Movimiento de ambos bandos', () => {
    const session = moveToMovement(ready());
    const runner = createRunner();
    const policy = firstLegalPolicy();
    // Francia asigna sus cubos y confirma; España confirma y ejecuta.
    applyAction(session, SIDE.FRENCH, action(ACTION.ALLOCATE, { allocations: [{ order: 0, cubes: 2 }] }));
    assert.deepEqual(
      session.privateModel(SIDE.FRENCH).allocations.map((a) => [a.order, a.cubes]),
      [[0, 2]],
    );
    assert.equal(runner.run(session, SIDE.FRENCH, policy).error, undefined);
    assert.equal(runner.run(session, SIDE.SPANISH, policy).error, undefined);
    assert.equal(session.game.state.movementExecuted, true);
    // La mesa aún no puede saberlo desde datos públicos: la observación lo dice.
    assert.equal(observe(session, SIDE.FRENCH).movement.state, MOVEMENT_UNCERTAIN);
  });

  test('firstLegalPolicy no confirma el Movimiento sin asignación previa', () => {
    const session = moveToMovement(ready());
    const runner = createRunner();
    runner.run(session, SIDE.FRENCH, firstLegalPolicy());
    const { error } = runner.run(session, SIDE.SPANISH, firstLegalPolicy());
    // El motor rechaza de forma atómica: no se ejecuta ni se muta el tablero.
    assert.ok(error);
    assert.match(error.message, /Movimiento rechazado sin cambios/);
    assert.equal(session.game.state.movementExecuted, false);
    assert.equal(observe(session, SIDE.FRENCH).movement.state, MOVEMENT_UNCERTAIN);
  });

  test('la política nunca actúa en nombre del bando equivocado', () => {
    const session = new LocalSession({ seed: 3 });
    const policy = firstLegalPolicy();
    // Antes de elegir la carta inicial, solo Francia puede hacerlo.
    assert.equal(policy.decide(observe(session, SIDE.SPANISH)), null, 'España no elige carta inicial');
    assert.equal(policy.decide(observe(session, SIDE.FRENCH)).type, ACTION.START_CARD);
    // Ya elegida (sesión lista), Francia no vuelve a elegir.
    assert.equal(policy.decide(observe(ready(), SIDE.FRENCH)), null);
  });
});
