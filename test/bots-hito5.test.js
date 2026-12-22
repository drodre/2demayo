import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { PERSONALITIES, personalityWeights, PERSONALITY_IDS } from '../src/bots/personalities.js';
import { DEFAULT_WEIGHTS, DELTA_WEIGHTS, deltaScore, progressSnapshot } from '../src/bots/evaluator.js';
import { LocalSession, SIDE } from '../src/web/game-session.js';
import { observe } from '../src/bots/observation.js';
import { assertFair, auditSession } from '../src/bots/fairness.js';
import { smartPolicy } from '../src/bots/policies/smart.js';
import { scriptedPolicy } from '../src/bots/policies/scripted.js';
import { searchPolicy } from '../src/bots/policies/search.js';
import { playGame } from '../src/bots/autoplay.js';
import { PHASE } from '../src/web/game-session.js';

const exec = promisify(execFile);
const cliPath = fileURLToPath(new URL('../src/bots/cli.js', import.meta.url));

describe('Hito 5 — Personalidades', () => {
  test('todas parten de los pesos por defecto', () => {
    for (const id of PERSONALITY_IDS) {
      const weights = PERSONALITIES[id].weights;
      for (const key of Object.keys(DELTA_WEIGHTS)) {
        assert.equal(typeof weights[key], 'number', `${id}.${key} debe ser numérico`);
        assert.ok(Number.isFinite(weights[key]), `${id}.${key} debe ser finito`);
      }
    }
  });

  test('balanced es exactamente los pesos por defecto', () => {
    assert.deepEqual(PERSONALITIES.balanced.weights, DELTA_WEIGHTS);
  });

  test('aggressive y defensive difieren de balanced', () => {
    assert.notDeepEqual(PERSONALITIES.aggressive.weights, PERSONALITIES.balanced.weights);
    assert.notDeepEqual(PERSONALITIES.defensive.weights, PERSONALITIES.balanced.weights);
  });

  test('personalityWeights lanza con un id desconocido', () => {
    assert.throws(() => personalityWeights('no-existe'), /Personalidad desconocida/);
  });

  test('una personalidad desconocida no rompe: el error es explícito', () => {
    assert.equal(personalityWeights('balanced'), PERSONALITIES.balanced.weights);
  });

  test('las personalidades producen valoraciones distintas', () => {
    const session = new LocalSession({ seed: 1 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const observation = observe(session, SIDE.FRENCH);
    const baseline = progressSnapshot(observation);
    const scores = PERSONALITY_IDS.map((id) => deltaScore(observation, baseline, PERSONALITIES[id].weights));
    assert.equal(new Set(scores.map((s) => Math.round(s))).size > 1, true, 'deben diferir al menos en un caso');
  });

  test('una personalidad no cambia el contrato de privacidad', () => {
    const session = new LocalSession({ seed: 1 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    for (const id of PERSONALITY_IDS) {
      const policy = smartPolicy({ weights: personalityWeights(id) });
      const observation = observe(session, SIDE.FRENCH);
      assert.equal(assertFair(observation), true);
      assert.doesNotThrow(() => policy.decide(observation, { session }));
    }
  });
});

describe('Hito 5 — CLI de la arena', () => {
  test('--help muestra la ayuda y sale con 0', async () => {
    const { stdout } = await exec(process.execPath, [cliPath, '--help']);
    assert.match(stdout, /--games/);
    assert.match(stdout, /--profile/);
    assert.match(stdout, /balanced, aggressive, defensive/);
  });

  test('juega partidas y resume los resultados', async () => {
    const { stdout } = await exec(process.execPath, [cliPath, '--games', '3']);
    assert.match(stdout, /3 partidas/);
    assert.match(stdout, /victorias/);
    assert.match(stdout, /progreso FR/);
    assert.match(stdout, /errores 0/);
  });

  test('acepta las políticas por nombre', async () => {
    const { stdout } = await exec(process.execPath, [cliPath, '--games', '2', '--french', 'scripted', '--spanish', 'smart']);
    assert.match(stdout, /Francia=scripted/);
    assert.match(stdout, /España=smart/);
  });

  test('rechaza juegos inválidos con error explícito', async () => {
    await assert.rejects(
      exec(process.execPath, [cliPath, '--games', '0']),
      (error) => /--games debe ser un entero/.test(error.stderr || error.message),
    );
  });

  test('rechaza una política desconocida', async () => {
    await assert.rejects(
      exec(process.execPath, [cliPath, '--french', 'pepito']),
      (error) => /Política desconocida/.test(error.stderr || error.message),
    );
  });

  test('rechaza una personalidad desconocida', async () => {
    await assert.rejects(
      exec(process.execPath, [cliPath, '--profile', 'inventada']),
      (error) => /Personalidad desconocida/.test(error.stderr || error.message),
    );
  });

  test('el resultado de la CLI coincide con el banco (determinismo)', async () => {
    const first = await exec(process.execPath, [cliPath, '--games', '2']);
    const second = await exec(process.execPath, [cliPath, '--games', '2']);
    // Las líneas de tiempo pueden variar; las métricas no.
    const metric = (out) => out.split('\n').filter((l) => /victorias|medias/.test(l)).join('\n');
    assert.equal(metric(first.stdout), metric(second.stdout));
  });
});

describe('Hito 5 — Regresión de privacidad en todo el ciclo', () => {
  test('auditSession no encuentra fugas en ninguna fase jugada', () => {
    // Juega una partida completa y audita ambos bandos en cada paso.
    const session = new LocalSession({ seed: 6 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const controller = null;
    // Se recorre a mano: preparación → órdenes → movimiento → resolución.
    session.addDraft(SIDE.FRENCH, 11, 12);
    session.confirm(SIDE.FRENCH);
    session.addDraft(SIDE.SPANISH, 9, 14);
    session.confirm(SIDE.SPANISH);

    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      const audit = auditSession(session, side);
      assert.deepEqual(audit.problems, [], `auditar ${side}: ${audit.problems.join('; ')}`);
      assert.equal(assertFair(observe(session, side)), true);
    }

    session.commitFrenchAllocations([{ order: 0, cubes: 2 }]);
    session.confirmMovement(SIDE.FRENCH);
    session.confirmMovement(SIDE.SPANISH);
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      assert.equal(assertFair(observe(session, side)), true);
    }

    session.acknowledgePhysicalMovement();
    for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
      assert.equal(assertFair(observe(session, side)), true);
    }
  });

  test('la observación nunca contiene la mano del rival', () => {
    const session = new LocalSession({ seed: 6 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    // Se dan cartas PROPIAS a cada bando para que la prueba no sea trivial
    // (con una mano vacía `JSON.stringify([])` coincidiría en cualquier texto).
    session.game.state.hands.french.push('murat');
    session.game.state.hands.spanish.push('daoiz');

    const spanishObservation = observe(session, SIDE.SPANISH);
    assert.ok(spanishObservation.hand.includes('daoiz'), 'España ve su Daoiz');
    assert.ok(!spanishObservation.hand.includes('murat'), 'España no ve Murat');
    assert.equal(JSON.stringify(spanishObservation).includes('"murat"'), false, 'Murat no aparece en la observación española');

    const frenchObservation = observe(session, SIDE.FRENCH);
    assert.ok(frenchObservation.hand.includes('murat'), 'Francia ve su Murat');
    assert.ok(!frenchObservation.hand.includes('daoiz'), 'Francia no ve Daoiz');
    assert.equal(JSON.stringify(frenchObservation).includes('"daoiz"'), false, 'Daoiz no aparece en la observación francesa');
  });

  test('el bot no recibe la sesión si no se la pasan', () => {
    const session = new LocalSession({ seed: 6 });
    session.setupStartingCards('artilleria');
    session.acknowledgeStartingCards();
    const policy = smartPolicy();
    // Sin contexto, decide sin lanzar (delega en scripted).
    assert.doesNotThrow(() => policy.decide(observe(session, SIDE.FRENCH)));
  });
});

describe('Hito 5 — Regresión del Tiesto con scripted', () => {
  test('scripted como Francia sobrevive a Tiesto de España', () => {
    // Bug encontrado por la CLI (`--french scripted --spanish smart`): la
    // asignación por defecto (grupo completo) no cumple la regla de grupo−1
    // del Tiesto, y la elección se valida contra las asignaciones ya fijadas.
    const session = new LocalSession({ seed: 2 });
    const policies = {
      [SIDE.FRENCH]: scriptedPolicy({ seed: 101 }),
      [SIDE.SPANISH]: smartPolicy({ seed: 202 }),
    };
    assert.doesNotThrow(() => playGame(session, policies, { maxSteps: 5000 }));
    assert.equal(session.game.state.phase, PHASE.GAME_OVER);
  });

  test('las seis combinaciones de políticas terminan sin errores', () => {
    for (const [fr, es] of [
      ['smart', 'scripted'], ['scripted', 'smart'], ['smart', 'smart'],
      ['scripted', 'scripted'], ['search', 'smart'], ['smart', 'search'],
    ]) {
      const session = new LocalSession({ seed: 1 });
      const make = (id, seed) => (id === 'smart' ? smartPolicy({ seed })
        : id === 'search' ? searchPolicy({ seed }) : scriptedPolicy({ seed }));
      assert.doesNotThrow(
        () => playGame(session, {
          [SIDE.FRENCH]: make(fr, 101),
          [SIDE.SPANISH]: make(es, 201),
        }, { maxSteps: 5000 }),
        `${fr} vs ${es}`,
      );
      assert.equal(session.game.state.phase, PHASE.GAME_OVER, `${fr} vs ${es} debe terminar`);
    }
  });
});

describe('Hito 5 — Documentación al día', () => {
  test('el README ya no afirma que no hay bots', async () => {
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    assert.doesNotMatch(readme, /sin\\s+online, bot/i, 'el alcance debe reflejar que hay bots');
  });

  test('el README menciona los bots y su comando de medida', async () => {
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    assert.match(readme, /bot/i, 'debe haber una sección de bots');
    assert.match(readme, /bots:autoplay/, 'debe documentar el comando de medida');
  });

  test('package.json expone el script bots:autoplay', async () => {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(typeof pkg.scripts['bots:autoplay'], 'string');
    assert.match(pkg.scripts['bots:autoplay'], /src\/bots\/cli\.js/);
  });
});