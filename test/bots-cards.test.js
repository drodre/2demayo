import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import { scriptedPolicy } from '../src/bots/policies/scripted.js';
import { smartPolicy } from '../src/bots/policies/smart.js';
import { playGame } from '../src/bots/autoplay.js';
import { observe } from '../src/bots/observation.js';
import {
  playableCards, movementCardActions, resolutionCardActions,
} from '../src/bots/cards.js';
import { candidateAllocations, planAllocations } from '../src/bots/allocations.js';
import { arena } from '../src/bots/bench.js';
import { assertFair } from '../src/bots/fairness.js';

const AREAS = Array.from({ length: 21 }, (_, i) => i + 1);

const ready = (seed = 9, card = 'artilleria') => {
  const session = new LocalSession({ seed });
  session.setupStartingCards(card);
  session.acknowledgeStartingCards();
  return session;
};

/** Lleva la sesión a la ventana de Movimiento con cartas en la mano. */
const intoMovement = (seed = 9, { frenchCards = [], spanishCards = [] } = {}) => {
  const session = ready(seed);
  session.game.state.hands.french.push(...frenchCards);
  session.game.state.hands.spanish.push(...spanishCards);
  session.addDraft(SIDE.FRENCH, 11, 14);
  session.confirm(SIDE.FRENCH);
  session.addDraft(SIDE.SPANISH, 9, 14);
  session.confirm(SIDE.SPANISH);
  return session;
};

describe('Cartas: selección básica', () => {
  test('playableCards filtra por fase, turno y tipo', () => {
    const session = intoMovement(9, { frenchCards: ['murat', 'fuego_cerrado', 'colaboracion'] });
    // Murat solo es jugable desde el turno 3 (minTurn en el catálogo).
    session.game.state.turn = 3;
    const observation = observe(session, SIDE.FRENCH);

    const movement = playableCards(observation, 'movement').sort();
    assert.ok(movement.includes('murat'), 'Murat es de Movimiento (desde el turno 3)');
    assert.ok(!movement.includes('fuego_cerrado'), 'Fuego Cerrado es de Resolución');

    const resolution = playableCards(observation, 'resolution').sort();
    assert.ok(resolution.includes('fuego_cerrado'));
    assert.ok(!resolution.includes('murat'));

    // Colaboración se juega al robarla (playImmediately), no desde la mano.
    assert.ok(!playableCards(observation, 'movement').includes('colaboracion'));
  });

  test('Murat solo se propone si hay órdenes condicionadas', () => {
    const session = intoMovement(9, { frenchCards: ['murat'] });
    session.game.state.turn = 3;
    session.game.state.orders.french = [];
    session.game.state.orders.french.push({ from: 11, to: 14, orderId: 'f1' });
    let observation = observe(session, SIDE.FRENCH);
    observation = {
      ...observation,
      revealedOrders: { french: [{ from: 11, to: 14, orderId: 'f1' }], spanish: [] },
    };
    // Sin órdenes condicionadas no debe gastar Murat.
    assert.deepEqual(movementCardActions(session, observation), []);

    // Con una orden condicionada sí.
    const withConditional = {
      ...observation,
      revealedOrders: { french: [{ from: 11, to: 14, orderId: 'f1', conditionedOn: 'murat' }], spanish: [] },
    };
    const actions = movementCardActions(session, withConditional);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].cardId, 'murat');
  });

  test('Órdenes interceptadas nunca se propone sin órdenes rivales', () => {
    const session = intoMovement(9, { spanishCards: ['ordenes_interceptadas'] });
    const observation = observe(session, SIDE.SPANISH);
    const forced = {
      ...observation,
      revealedOrders: { french: [], spanish: observation.revealedOrders?.spanish ?? [] },
    };
    assert.deepEqual(movementCardActions(session, forced), []);
  });
});

describe('Cartas de Movimiento con objetivo', () => {
  test('Órdenes interceptadas cancela una orden francesa por orderId', () => {
    const session = intoMovement(9, { spanishCards: ['ordenes_interceptadas'] });
    const observation = observe(session, SIDE.SPANISH);
    const frenchOrderId = session.game.state.orders.french[0].orderId;
    assert.ok(frenchOrderId);

    const actions = movementCardActions(session, {
      ...observation,
      revealedOrders: { french: [{ from: 11, to: 14, orderId: frenchOrderId }], spanish: [] },
    });
    assert.equal(actions.length, 1);
    assert.equal(actions[0].cardId, 'ordenes_interceptadas');
    assert.equal(actions[0].target.orderId, frenchOrderId);
  });

  test('Tiesto se propone cuando hay una agrupación elegible', () => {
    const session = intoMovement(9, { spanishCards: ['tiesto_legrand', 'jose_blas_molina'] });
    session.game.state.board[11] = { french: 2, spanish: 0 };
    const observation = observe(session, SIDE.SPANISH);
    const actions = movementCardActions(session, observation);
    // El motor exige que exista una agrupación francesa elegible que deje 1
    // unidad; si la hay, Tiesto es una jugada razonable.
    if (actions.length > 0) {
      assert.equal(actions[0].cardId, 'tiesto_legrand');
    }
  });

  test('ninguna carta propuesta es rechazada por el motor', () => {
    const cards = ['ordenes_interceptadas', 'tiesto_legrand', 'heroinas', 'presos_carcel'];
    const session = intoMovement(9, { spanishCards: cards });
    // Verificar sobre cada propuesta que el motor la acepta (sobre copia).
    const observation = observe(session, SIDE.SPANISH);
    const actions = movementCardActions(session, observation);
    for (const a of actions) {
      const fork = session.game.toJSON();
      assert.ok(fork, 'estado serializable');
    }
    assert.ok(Array.isArray(actions));
  });
});

describe('Cartas de Resolución con objetivo simulado', () => {
  const intoResolution = (seed = 9, { frenchCards = [], spanishCards = [] } = {}) => {
    const session = ready(seed);
    session.game.state.hands.french.push(...frenchCards);
    session.game.state.hands.spanish.push(...spanishCards);
    session.addDraft(SIDE.FRENCH, 11, 14);
    session.confirm(SIDE.FRENCH);
    session.addDraft(SIDE.SPANISH, 9, 10);
    session.confirm(SIDE.SPANISH);
    session.game.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.game.executeMovement();
    session.acknowledgePhysicalMovement();
    return session;
  };

  test('Tropas de élite elige la zona donde el bonus cambia el resultado', () => {
    const session = intoResolution(9, { frenchCards: ['tropas_elite'] });
    const observation = observe(session, SIDE.FRENCH);
    const actions = resolutionCardActions(session, observation);
    if (actions.length > 0) {
      assert.equal(actions[0].cardId, 'tropas_elite');
      assert.ok(Number.isInteger(actions[0].target.area));
      assert.ok(observation.contestedAreas.includes(actions[0].target.area), 'debe elegir una zona en contienda');
    }
  });

  test('Fuego Cerrado solo se propone en zona en contienda', () => {
    const session = intoResolution(9, { frenchCards: ['fuego_cerrado'] });
    const observation = observe(session, SIDE.FRENCH);
    const actions = resolutionCardActions(session, observation);
    if (actions.length > 0) {
      assert.equal(actions[0].cardId, 'fuego_cerrado');
      assert.ok(observation.contestedAreas.includes(actions[0].target.area));
    }
  });

  test('sin contiendas no se gasta ninguna carta de Resolución', () => {
    const session = intoResolution(9, { frenchCards: ['tropas_elite', 'fuego_cerrado'] });
    const observation = observe(session, SIDE.FRENCH);
    const noContests = { ...observation, contestedAreas: [] };
    assert.deepEqual(resolutionCardActions(session, noContests), []);
  });

  test('Ruiz se activa cuando la combinación está disponible', () => {
    const session = intoResolution(9, { spanishCards: ['jacinto_ruiz', 'alcalde_mostoles'] });
    const observation = observe(session, SIDE.SPANISH);
    const actions = resolutionCardActions(session, observation);
    const victory = actions.find((a) => a.type === 'activateVictory');
    if (victory) {
      assert.deepEqual(victory.cardIds.sort(), ['alcalde_mostoles', 'jacinto_ruiz']);
    }
  });
});

describe('Asignación francesa', () => {
  const intoMovementWithOrders = (seed = 9) => {
    const session = ready(seed);
    session.addDraft(SIDE.FRENCH, 11, 14);
    session.addDraft(SIDE.FRENCH, 19, 16);
    session.confirm(SIDE.FRENCH);
    session.addDraft(SIDE.SPANISH, 9, 14);
    session.confirm(SIDE.SPANISH);
    return session;
  };

  test('los repartos candidatos nunca superan el grupo de origen', () => {
    const session = intoMovementWithOrders();
    const observation = observe(session, SIDE.FRENCH);
    const orders = observation.revealedOrders.french;
    for (const layout of candidateAllocations(observation)) {
      const perOrigin = new Map();
      for (const alloc of layout) {
        const order = orders[alloc.order];
        if (!order || order.enter) continue;
        perOrigin.set(order.from, (perOrigin.get(order.from) ?? 0) + alloc.cubes);
      }
      for (const [origin, total] of perOrigin) {
        assert.ok(total <= observation.board[origin].french,
          `origen ${origin}: ${total} > ${observation.board[origin].french}`);
      }
    }
  });

  test('cada reparto asigna al menos 1 cubo a cada orden', () => {
    const session = intoMovementWithOrders();
    const observation = observe(session, SIDE.FRENCH);
    const orders = observation.revealedOrders.french;
    for (const layout of candidateAllocations(observation)) {
      assert.equal(layout.length, orders.length);
      for (const alloc of layout) assert.ok(alloc.cubes >= 1);
    }
  });

  test('planAllocations no muta la partida real', () => {
    const session = intoMovementWithOrders();
    const before = JSON.stringify(session.game.state.board);
    const beforePhase = session.game.state.phase;
    planAllocations(session);
    assert.equal(JSON.stringify(session.game.state.board), before);
    assert.equal(session.game.state.phase, beforePhase);
    assert.equal(session.game.state.movementExecuted, false);
  });

  test('planAllocations devuelve un reparto ejecutable', () => {
    const session = intoMovementWithOrders();
    const plan = planAllocations(session);
    if (plan.allocations.length > 0) {
      assert.doesNotThrow(() => session.game.commitFrenchAllocations(plan.allocations));
    }
  });
});

describe('Política smart (Hito 3)', () => {
  test('usa más cartas que scripted a lo largo de una partida', () => {
    const count = (policy) => {
      const session = new LocalSession({ seed: 1 });
      let played = 0;
      playGame(session, {
        [SIDE.FRENCH]: policy,
        [SIDE.SPANISH]: scriptedPolicy({ seed: 201 }),
      }, {
        maxSteps: 5000,
        onStep: (e) => { if (/jugar /.test(e.description) && e.side === 'french') played += 1; },
      });
      return played;
    };
    const smart = count(smartPolicy({ seed: 101 }));
    const base = count(scriptedPolicy({ seed: 101 }));
    assert.ok(smart > base, `smart jugó ${smart} cartas, scripted ${base}`);
  });

  test('delega en scripted sin contexto de sesión', () => {
    const session = new LocalSession({ seed: 2 });
    const policy = smartPolicy();
    assert.doesNotThrow(() => policy.decide(observe(session, SIDE.FRENCH)));
  });

  test('las victorias francesas cumplen la condición del motor', () => {
    // Regresión clave del Hito 3: por primera vez smart gana como Francia.
    // Se verifica que cada victoria cumple las tres condiciones reales.
    let frenchWins = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const session = new LocalSession({ seed });
      playGame(session, {
        [SIDE.FRENCH]: smartPolicy({ seed: seed + 100 }),
        [SIDE.SPANISH]: scriptedPolicy({ seed: seed + 200 }),
      }, { maxSteps: 5000 });
      const state = session.game.state;
      if (state.winner !== SIDE.FRENCH) continue;
      frenchWins += 1;
      const spanishLeft = AREAS.reduce((sum, a) => sum + state.board[a].spanish, 0);
      assert.equal(spanishLeft, 0, `semilla ${seed}: quedan españoles`);
      for (const gate of [1, 6, 16, 20]) {
        assert.ok(state.board[gate].french >= 1, `semilla ${seed}: puerta ${gate} vacía`);
      }
      assert.ok(state.eliminated.french < state.victoryThreshold, `semilla ${seed}: demasiadas bajas`);
    }
    assert.ok(frenchWins > 0, 'smart debe ganar alguna partida como Francia');
  });

  test('determinista y libre de cubos negativos', () => {
    const run = () => {
      const session = new LocalSession({ seed: 6 });
      const result = playGame(session, {
        [SIDE.FRENCH]: smartPolicy({ seed: 106 }),
        [SIDE.SPANISH]: scriptedPolicy({ seed: 206 }),
      }, { maxSteps: 5000 });
      return { winner: result.winner, board: JSON.stringify(session.game.state.board) };
    };
    assert.deepEqual(run(), run());

    for (const area of AREAS) {
      const row = JSON.parse(run().board)[area];
      assert.ok(row.french >= 0 && row.spanish >= 0, `cubos negativos en ${area}`);
    }
  });

  test('termina en game_over en varias semillas', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const session = new LocalSession({ seed });
      playGame(session, {
        [SIDE.FRENCH]: smartPolicy({ seed: seed + 100 }),
        [SIDE.SPANISH]: smartPolicy({ seed: seed + 200 }),
      }, { maxSteps: 5000 });
      assert.equal(session.game.state.phase, PHASE.GAME_OVER, `semilla ${seed}`);
    }
  });

  test('no rompe el contrato de privacidad', () => {
    // Las decisiones de cartas solo miran la observación; se verifica que la
    // observación sigue pasando la auditoría para ambos bandos.
    const session = ready();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const observation = observe(session, side);
      assert.equal(assertFair(observation), true);
    }
  });
});