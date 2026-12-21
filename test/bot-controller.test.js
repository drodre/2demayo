import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LocalSession, SIDE, PHASE } from '../src/web/game-session.js';
import {
  createBotController, sideLabel, BOT_PROFILES, BOT_PROFILE_IDS,
} from '../src/web/bot-controller.js';

const make = (options = {}) => {
  const session = new LocalSession({ seed: options.seed ?? 1 });
  const controller = createBotController(session, options);
  return { session, controller };
};

/** Ejecuta hasta que termine o no haya progreso. */
const playOut = (session, controller, maxRounds = 60) => {
  let rounds = 0;
  let actions = 0;
  while (session.game.state.phase !== PHASE.GAME_OVER && rounds < maxRounds) {
    rounds += 1;
    const result = controller.run();
    actions += result.steps;
    if (result.stopped === 'error') return { ...result, rounds, actions };
    if (result.steps === 0) return { ...result, rounds, actions, stalled: true };
  }
  return { stopped: 'done', rounds, actions };
};

describe('Controlador de bots: configuración', () => {
  test('por defecto ningún bando es bot', () => {
    const { controller } = make();
    assert.equal(controller.isBot(SIDE.FRENCH), false);
    assert.equal(controller.isBot(SIDE.SPANISH), false);
    assert.equal(controller.bothBots(), false);
    assert.equal(controller.needsPhysicalAck(), true);
  });

  test('reconoce un solo bando bot y mantiene la confirmación física', () => {
    const { controller } = make({ french: 'smart' });
    assert.equal(controller.isBot(SIDE.FRENCH), true);
    assert.equal(controller.isBot(SIDE.SPANISH), false);
    assert.equal(controller.bothBots(), false);
    assert.equal(controller.needsPhysicalAck(), true, 'aún hay una persona en la mesa');
  });

  test('bot vs bot considera la mesa sincronizada', () => {
    const { controller } = make({ french: 'smart', spanish: 'scripted' });
    assert.equal(controller.bothBots(), true);
    assert.equal(controller.needsPhysicalAck(), false);
  });

  test('rechaza un perfil desconocido', () => {
    assert.throws(() => createBotController(new LocalSession({ seed: 1 }), { french: 'inexistente' }), /Perfil de bot desconocido/);
  });

  test('los perfiles publicados coinciden con los disponibles', () => {
    assert.deepEqual(BOT_PROFILE_IDS.sort(), Object.keys(BOT_PROFILES).sort());
    for (const id of BOT_PROFILE_IDS) {
      assert.ok(BOT_PROFILES[id].label, `el perfil ${id} debe tener etiqueta`);
      assert.equal(typeof BOT_PROFILES[id].make, 'function');
    }
  });

  test('sideLabel añade «Bot» sin revelar nada más', () => {
    const { controller } = make({ french: 'smart' });
    assert.equal(sideLabel(SIDE.FRENCH, controller), 'Francia · Bot');
    assert.equal(sideLabel(SIDE.SPANISH, controller), 'España');
    // La etiqueta no contiene identidad de cartas.
    assert.doesNotMatch(sideLabel(SIDE.FRENCH, controller), /murat|artilleria|daoiz/i);
  });
});

describe('Controlador de bots: partidas', () => {
  test('bot vs bot juega hasta el final en una sola llamada', () => {
    const { session, controller } = make({ seed: 1, french: 'smart', spanish: 'smart' });
    const result = controller.run();
    assert.notEqual(result.stopped, 'error', result.error?.message);
    assert.equal(session.game.state.phase, PHASE.GAME_OVER, 'la partida debe terminar');
    assert.ok(['french', 'spanish'].includes(session.game.state.winner));
    assert.equal(session.game.state.turn, 10);
  });

  test('bot vs bot es determinista por semilla', () => {
    const run = (seed) => {
      const { session, controller } = make({ seed, french: 'smart', spanish: 'smart' });
      controller.run();
      return {
        winner: session.game.state.winner,
        board: JSON.stringify(session.game.state.board),
      };
    };
    assert.deepEqual(run(5), run(5));
  });

  test('bot vs bot no interactúa con la mesa física', () => {
    const { session, controller } = make({ seed: 2, french: 'smart', spanish: 'smart' });
    controller.run();
    // El controlador ya sincronizó por ambos bandos.
    assert.equal(session.game.state.phase, PHASE.GAME_OVER);
  });

  test('humano vs bot se detiene donde toca a la persona', () => {
    const { session, controller } = make({ seed: 1, french: 'smart', spanish: null });
    const first = controller.run();
    assert.notEqual(first.stopped, 'error', first.error?.message);
    assert.equal(first.stopped, 'human');
    // El bot ya eligió carta inicial y escribió su paquete.
    assert.equal(session.game.state.startingCardsDone, true);
    assert.ok(session.privateModel(SIDE.FRENCH).ownDraft.length > 0);

    // La persona juega su paquete y el bot continúa.
    session.addDraft(SIDE.SPANISH, 9, 14);
    session.confirm(SIDE.SPANISH);
    const second = controller.run();
    assert.notEqual(second.stopped, 'error', second.error?.message);
    assert.equal(session.game.state.phase, PHASE.MOVEMENT);
  });

  test('el bot nunca actúa por el bando humano', () => {
    const { session, controller } = make({ seed: 1, french: null, spanish: 'smart' });
    const before = JSON.stringify(session.privateModel(SIDE.FRENCH).ownDraft);
    controller.run();
    assert.equal(JSON.stringify(session.privateModel(SIDE.FRENCH).ownDraft), before, 'el borrador humano no se toca');
  });

  test('sin bots configurados no hace nada', () => {
    const { session, controller } = make();
    const before = JSON.stringify(session.game.state.board);
    const result = controller.run();
    assert.equal(result.steps, 0);
    assert.equal(JSON.stringify(session.game.state.board), before);
  });

  test('registra las acciones con su bando', () => {
    const { controller } = make({ seed: 1, french: 'smart', spanish: 'smart' });
    const result = controller.run();
    assert.ok(result.actions.length > 0);
    for (const entry of result.actions) {
      assert.ok([SIDE.FRENCH, SIDE.SPANISH].includes(entry.side));
      assert.equal(typeof entry.description, 'string');
    }
  });

  test('tope de pasos: no se cuelga en ninguna semilla', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { session, controller } = make({ seed, french: 'smart', spanish: 'scripted' });
      // Una sola llamada nunca debe superar el tope interno.
      const result = controller.run();
      assert.ok(result.steps <= 120, `semilla ${seed}: ${result.steps} pasos`);
      assert.notEqual(result.stopped, 'error', `semilla ${seed}: ${result.error?.message}`);
      assert.equal(session.game.state.phase, PHASE.GAME_OVER, `semilla ${seed} no terminó`);
    }
  });

  test('mezcla de perfiles: smart contra scripted', () => {
    const { session, controller } = make({ seed: 3, french: 'smart', spanish: 'scripted' });
    const result = playOut(session, controller);
    assert.notEqual(result.stopped, 'error', result.error?.message);
    assert.equal(session.game.state.phase, PHASE.GAME_OVER);
  });
});

describe('Integración en la interfaz', () => {
  test('app.js importa y usa el controlador sin tocar la privacidad', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    assert.match(src, /bot-controller\.js/, 'debe importar el controlador');
    assert.match(src, /createBotController/, 'debe crear el controlador');
    assert.match(src, /sideLabel/, 'debe usar la etiqueta pública');
    assert.match(src, /bot-french/, 'debe ofrecer selector para Francia');
    assert.match(src, /bot-spanish/, 'debe ofrecer selector para España');
    assert.match(src, /bot-seed/, 'debe permitir fijar la semilla');
  });

  test('la vista de un bando con bot no renderiza su zona privada', async () => {
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    // El paquete privado solo se pinta si el bando NO es bot.
    assert.match(src, /bots\.isBot\(activeSide\) \? /, 'debe condicionar la zona privada');
    assert.match(src, /Su mano y su paquete no se muestran/, 'debe explicarlo');
  });

  test('en bot vs bot no se fuerza el cambio a un bando que tampoco juega una persona', async () => {
    // Regresión: con AMBOS bandos como bot, cambiar activeSide al «otro bando»
    // dejaba la vista en un bot sin personas y sin selector útil.
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    assert.match(src, /!bots\.bothBots\(\)/, 'el cambio de bando debe excluir bot vs bot');
  });

  test('solo Francia ve los botones de la carta inicial (regresión)', async () => {
    // Bug reportado jugando como España con Francia bot: la vista pedía elegir
    // Artillería o Murat, decisión que corresponde EXCLUSIVAMENTE a Francia.
    const src = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
    const block = src.slice(
      src.indexOf('if (!pub.startingCardsDone)'),
      src.indexOf('if (pub.turn === 1)'),
    );
    assert.match(block, /activeSide !== SIDE\.FRENCH/, 'debe comprobar el bando antes de mostrar los botones');
    assert.match(block, /no corresponde a España/, 'debe explicar a España por qué espera');
  });

  test('el servidor sirve src/ para que la UI pueda importar los bots', async () => {
    const src = await readFile(new URL('../src/web/server.js', import.meta.url), 'utf8');
    assert.match(src, /requested\.startsWith\('\/src\/'\)/);
  });
});