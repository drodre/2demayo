import { LocalSession, SIDE, PHASE } from '/src/web/game-session.js';
import {
  AREA_IDS, neighbors, CARDS, GATE_AREAS, RESERVES_ENTER_TURN,
} from '/src/engine/index.js';
import { physicalInstructions } from '/src/web/physical-instructions.js';
import { bindRuizButtons } from '/src/web/ui-bindings.js';
import {
  createBotController, BOT_PROFILES, BOT_PROFILE_IDS, sideLabel,
} from '/src/web/bot-controller.js';

const app = document.querySelector('#app');
const session = new LocalSession({ seed: 2 });
let activeSide = SIDE.SPANISH;
let selectedFrom = '';
let error = '';
// Modo «entrar desde fuera de Madrid»: la orden usa origen `null`.
let enterMode = false;
// Bots (Hito 4): null = lo juega una persona. Se rehace el controlador al
// cambiar la configuración o la semilla.
let botConfig = { seed: 2, french: null, spanish: null };
let bots = createBotController(session, botConfig);
let lastBotRun = null;

const sideName = (s) => s === SIDE.SPANISH ? 'España' : 'Francia';
const phaseName = (p) => ({ orders: 'Órdenes', movement: 'Movimiento', resolution: 'Resolución', game_over: 'Fin de partida' }[p] ?? p);
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const cardName = (cardId) => CARDS[cardId]?.name ?? cardId;
const orderText = (o) => o.enter ? `fuera → ${o.to}` : `${o.cubes == null ? '' : `${o.cubes} cubos `}${o.from} → ${o.to}`;
const publicError = (message) => /carta inmediata pendiente|inmediatamente antes de (continuar|activar|denegar|otra decisión|salir|confirmar)/i.test(message)
  ? 'Hay una carta inmediata pendiente; debe jugarse inmediatamente antes de continuar'
  : message;

/** Rehace el controlador de bots con la configuración actual. */
function reconfigureBots(next = {}) {
  botConfig = { ...botConfig, ...next };
  bots = createBotController(session, botConfig);
  lastBotRun = null;
}

/** Deja jugar a los bots hasta que toque a una persona (o termine). */
function runBots() {
  if (!bots.isBot(SIDE.FRENCH) && !bots.isBot(SIDE.SPANISH)) return;
  try {
    lastBotRun = bots.run();
    if (lastBotRun.stopped === 'error') error = `Bot detenido: ${lastBotRun.error.message}`;
  } catch (e) {
    lastBotRun = { stopped: 'error', error: e, actions: [], steps: 0 };
    error = publicError(e.message);
  }
}

function render() {
  const pub = session.publicModel();
  const own = session.privateModel(activeSide);
  const s = session.game.state;
  app.innerHTML = `
    <header><div><h1>2 de Mayo</h1><p>Acompañante local para el tablero físico</p></div><div class="turn">Turno ${pub.turn}<strong>${phaseName(pub.phase)}</strong></div></header>
    ${error ? `<div class="error">${esc(error)}</div>` : ''}
    <section class="layout">
      <article class="public panel"><h2>Mesa pública</h2><p>Iniciativa: <b>${sideName(pub.initiative)}</b> · Zonas en contienda: <b>${pub.contestedAreas.length || 'ninguna'}</b></p>
        <div class="map">${AREA_IDS.map((id) => { const c = pub.board[id]; return `<div class="area ${c.french && c.spanish ? 'contested' : ''}" data-area="${id}"><b>${id}</b><span>🔵 ${c.french}</span><span>🔴 ${c.spanish}</span></div>`; }).join('')}</div>
        <p class="note">Mapa esquemático: las áreas y movimientos válidos los decide el motor; traslada físicamente los cubos siguiendo las instrucciones.</p></article>
      <article class="private panel"><h2>Zona privada · ${sideLabel(activeSide, bots)}</h2><div class="switch"><button data-side="spanish" class="${activeSide === SIDE.SPANISH ? 'selected' : ''}">${sideLabel(SIDE.SPANISH, bots)}</button><button data-side="french" class="${activeSide === SIDE.FRENCH ? 'selected' : ''}">${sideLabel(SIDE.FRENCH, bots)}</button></div>
        ${botPanel()}
        ${bots.isBot(activeSide) ? `<p class="hint">Este bando lo juega un bot. Su mano y su paquete no se muestran.</p>` : privateView(own, pub, s)}
      </article>
    </section>
    <section class="panel log" aria-live="polite" aria-atomic="false"><h2>Información de la partida</h2><p>Partida local de dos personas: privacidad visual, no seguridad ante DevTools. Aquí se anuncian fases y eventos públicos, sin cartas privadas ni decisiones ocultas.</p><ul>${pub.log.map((l) => `<li><small>Turno ${l.turn} · ${phaseName(l.phase)}</small> ${esc(l.msg)}</li>`).join('')}</ul></section>`;
  bind();
}

function orderOptions(own, side, predicate = () => true) {
  return (own.revealedOrders?.[side] ?? []).filter(predicate)
    .map((o) => `<option value="${esc(o.orderId)}">${esc(o.orderId)} · ${orderText(o)}</option>`).join('');
}

function cardAreas(card, phase, pub, state) {
  if (card.effect === 'protect_group') return AREA_IDS.filter((a) => state.board[a].spanish > 0 && state.board[a].spanish <= 2);
  if (card.id === 'daoiz') return [2, 3, 4].filter((a) => state.board[a].spanish > 0);
  if (card.id === 'tropas_elite') return AREA_IDS.filter((a) => state.board[a].french > 0);
  if (card.effect === 'repeat_resolution') return pub.contestedAreas;
  if (card.id === 'velarde') return [2, 3, 4].filter((a) => state.board[a].spanish > 0);
  if (phase === PHASE.RESOLUTION) return pub.contestedAreas;
  return AREA_IDS;
}

function orderSelector(own, card, state) {
  const effect = card.effect;
  if (effect === 'double_movement') return orderOptions(own, SIDE.FRENCH, (o) => o.cavalry && o.conditionedOn === 'caballeria' && !o.enter);
  if (effect === 'cancel_french_movement_order') return orderOptions(own, SIDE.FRENCH, (o) => !o.enter);
  if (effect === 'cancel_french_entry_to_20') return orderOptions(own, SIDE.FRENCH, (o) => o.enter && o.to === 20);
  if (effect === 'cancel_spanish_movement_order' || effect === 'cancel_own_movement_order' || effect === 'unlock_artillery_areas') {
    return orderOptions(own, SIDE.SPANISH, (o) => !o.enter);
  }
  return '';
}

function cardControls(own, pub, state) {
  const phase = pub.phase;
  const playable = own.hand.filter((id) => CARDS[id]?.phases?.includes(phase));
  const actions = playable.map((id) => {
    const card = CARDS[id];
    const areas = cardAreas(card, phase, pub, state).map((a) => `<option value="${a}">${a}</option>`).join('');
    let fields = '';
    if (['resolution_strength_bonus', 'repeat_resolution', 'recruit_red', 'recruit_blue', 'protect_group'].includes(card.effect)) fields = `<select data-card-area="${id}">${areas}</select>`;
    else if (card.effect === 'unlock_artillery_areas') {
      const targetAreas = [15, 16];
      fields = `<select data-card-area="${id}">${targetAreas.map((a) => `<option value="${a}">${a}</option>`).join('')}</select><select data-card-order="${id}">${orderSelector(own, card, state)}</select>`;
    } else if (['double_movement', 'cancel_own_movement_order', 'cancel_french_movement_order', 'cancel_spanish_movement_order'].includes(card.effect)) {
      fields = `<select data-card-order="${id}">${orderSelector(own, card, state)}</select>`;
    } else if (card.effect === 'cancel_french_entry_to_20') {
      const spanishAreas = AREA_IDS.filter((a) => state.board[a].spanish > 0);
      fields = `<select data-card-area="${id}">${spanishAreas.map((a) => `<option value="${a}">${a}</option>`).join('')}</select><select data-card-order="${id}">${orderSelector(own, card, state)}</select>`;
    }
    return `<div class="card-action"><b>${esc(card.name)}</b> ${fields}<button data-play-card="${esc(id)}">Jugar</button></div>`;
  }).join('');
  const hasRuiz = own.hand.includes('jacinto_ruiz');
  const hasAlcalde = own.hand.includes('alcalde_mostoles');
  const hasFusilamientos = state.inPlay.french.includes('fusilamientos');
  const victory = own.side === SIDE.SPANISH && hasRuiz && !pub.pendingImmediate && (hasAlcalde || hasFusilamientos)
    ? `<div class="card-action"><b>${cardName('jacinto_ruiz')}</b>${hasAlcalde ? ` <button data-ruiz="pair">Ruiz + ${cardName('alcalde_mostoles')}</button>` : ''}${hasFusilamientos ? ` <button data-ruiz="fusilamientos">Ruiz + ${cardName('fusilamientos')}</button>` : ''}</div>` : '';
  return actions || victory ? `<section class="card-controls"><h3>Cartas disponibles</h3>${actions}${victory}</section>` : '';
}

function pendingControls(own, state) {
  const pending = own.pendingDecision;
  if (!pending || pending.actor !== own.side) return '';
  const options = pending.eligibleOrderIds.map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join('');
  return `<section class="pending"><b>Decisión pendiente: ${pending.type === 'tiesto' ? 'Un tiesto mata al hijo del General Legrand' : 'Desorden'}</b><select id="pending-order">${options}</select><button id="resolve-pending">Resolver elección</button></section>`;
}

/**
 * ¿Puede este bando entrar reservas desde fuera de Madrid ahora?
 * Reglas del motor: solo Francia, desde el turno 3 y por las puertas.
 * La validación definitiva (reservas restantes) la hace el propio motor.
 */
function canEnterFromReserves(pub, state, side) {
  if (side !== SIDE.FRENCH) return false;
  if (pub.turn < RESERVES_ENTER_TURN) return false;
  return GATE_AREAS.some((gate) => (state.reserves?.gates?.[gate] ?? 0) > 0);
}

/**
 * Selector de bots por bando. Es público: solo indica QUIÉN juega, nunca qué
 * cartas tiene. La semilla permite reproducir una partida de bots.
 */
function botPanel() {
  const options = (selected) => [
    `<option value="" ${selected ? '' : 'selected'}>Persona</option>`,
    ...BOT_PROFILE_IDS.map((id) => `<option value="${id}" ${selected === id ? 'selected' : ''}>${esc(BOT_PROFILES[id].label)}</option>`),
  ].join('');
  const last = lastBotRun
    ? `<p class="hint">Bot: ${lastBotRun.steps} acciones · ${lastBotRun.stopped === 'done' ? 'al día' : lastBotRun.stopped === 'human' ? 'espera a una persona' : lastBotRun.stopped === 'limit' ? 'tope de pasos' : 'detenido'}.</p>`
    : '';
  const allBots = bots.bothBots();
  return `<section class="bots">
    <h3>Jugadores</h3>
    <label>Francia <select id="bot-french">${options(botConfig.french)}</select></label>
    <label>España <select id="bot-spanish">${options(botConfig.spanish)}</select></label>
    <label>Semilla <input id="bot-seed" type="number" min="1" step="1" value="${esc(botConfig.seed)}"></label>
    <button id="bot-run">Jugar turnos de los bots</button>
    ${allBots ? '<p class="hint">Partida bot vs bot: la mesa física se considera sincronizada automáticamente.</p>' : ''}
    ${last}
  </section>`;
}

/** Explica quién ha aceptado ya la corrección bilateral. */
function botAcceptedHint(recovery) {
  if (!recovery) return '';
  const parts = [];
  if (recovery.requested.french) parts.push(bots.isBot(SIDE.FRENCH) ? 'Francia (bot) ya aceptó' : 'Francia ya aceptó');
  if (recovery.requested.spanish) parts.push(bots.isBot(SIDE.SPANISH) ? 'España (bot) ya aceptó' : 'España ya aceptó');
  return parts.length ? `${parts.join(' · ')}.` : '';
}

function privateView(own, pub, state) {
  if (pub.phase === PHASE.PREPARATION) {
    if (!pub.startingCardsDone) {
      // La carta inicial es una decisión EXCLUSIVA de Francia. España no debe
      // ver los botones: solo espera a que Francia elija.
      if (activeSide !== SIDE.FRENCH) {
        const waiting = bots.isBot(SIDE.FRENCH)
          ? 'Francia es un bot: pulsa «Jugar turnos de los bots» para que elija.'
          : 'Espera a que Francia elija en su relevo.';
        return `<div class="handoff"><h3>Preparación del turno 1</h3><p>La carta inicial (Artillería o Mariscal Murat) la elige <b>Francia</b>. Esta decisión no corresponde a España.</p><p class="hint">${esc(waiting)}</p></div>`;
      }
      return `<div class="handoff"><h3>Preparación del turno ${pub.turn}</h3><p>Elige en esta pantalla la carta inicial francesa. ${cardName('artilleria')} no se juega automáticamente: la elección y su efecto deben coincidir con el tablero físico.</p><div class="actions"><button data-start-card="artilleria" class="primary">Elegir ${cardName('artilleria')}</button><button data-start-card="murat">Elegir ${cardName('murat')}</button></div>${cardControls(own, pub, state)}</div>`;
    }
    if (pub.turn === 1) {
      const choice = own.startingCardChoice;
      // Antes se derivaba de `cardName(state.inPlay.french.includes('artilleria') ? 'artilleria' : 'murat')`;
      // ahora solo se usa el dato privado de Francia para no filtrar Murat.
      const confirmation = choice
        ? `Francia eligió ${cardName(choice)}${choice === 'artilleria' ? ' (jugada de inmediato)' : ''}. Comprueba que la mesa física coincide antes de abrir Órdenes.`
        : 'La preparación inicial ya fue elegida. Comprueba que la mesa física coincide antes de abrir Órdenes.';
      return `<div class="handoff"><h3>Preparación elegida</h3><p>${confirmation}</p>${cardControls(own, pub, state)}<button id="ack-starting-cards" class="primary">Confirmar preparación física y abrir Órdenes</button></div>`;
    }
    const confirmed = own.preparationAcknowledged;
    if (confirmed) return `<div class="handoff"><h3>Preparación confirmada</h3><p>Tu decisión está cerrada. Pasa el dispositivo a la otra persona.</p></div>`;
    const immediate = own.hand.filter((cardId) => CARDS[cardId]?.playImmediately);
    const preparationCards = cardControls(own, pub, state);
    const drawBlocked = confirmed || own.preparationDrawn || own.drawDenied || own.hasDeniedDraw || pub.pendingImmediate > 0;
    const deny = own.canDenyDraw
      ? '<button id="deny-draw">Denegar robo rival</button>'
      : (own.drawDenied ? '<p class="hint">El rival ha denegado tu robo.</p>'
        : (own.hasDeniedDraw ? '<p class="hint">Has denegado el robo rival este turno.</p>' : ''));
    const drawLabel = own.drawDenied ? 'Robo denegado'
      : own.hasDeniedDraw ? 'Robo rival denegado'
        : own.preparationDrawn ? 'Carta robada' : 'Robar carta';
    return `<div class="handoff"><h3>Preparación del turno ${pub.turn}</h3><p>Cartas en tu mano: ${own.hand.length ? own.hand.map((cardId) => esc(cardName(cardId))).join(', ') : 'ninguna'}</p>${immediate.map((cardId) => `<button data-play-card="${esc(cardId)}">Jugar ${esc(cardName(cardId))} inmediatamente</button>`).join(' ')}${preparationCards}${deny}<button id="draw" ${drawBlocked ? 'disabled' : ''}>${drawLabel}</button><button id="ack-preparation" class="primary" ${confirmed ? 'disabled' : ''}>${confirmed ? 'Preparación confirmada' : 'Confirmar Preparación'}</button>${pub.pendingImmediate ? '<p class="hint">Hay una carta que debe jugarse inmediatamente.</p>' : ''}</div>`;
  }
  if (pub.phase === PHASE.ORDERS && own.ownConfirmed) return `${cardControls(own, pub, state)}<div class="handoff"><h3>Pantalla neutra de pase</h3><p>Paquete confirmado. Pasa el dispositivo a la otra persona.</p><p>No se muestran aquí tus órdenes ni la mano rival.</p></div>`;
  if (pub.phase === PHASE.ORDERS) return `
    ${cardControls(own, pub, state)}
    <p class="privacy">La otra persona no ve este borrador durante el relevo.</p>
    <p>Cartas en tu mano: ${own.hand.length ? own.hand.map((cardId) => esc(cardName(cardId))).join(', ') : 'ninguna'}</p>
    ${canEnterFromReserves(pub, state, activeSide) ? `<label><input id="enter-from-outside" type="checkbox" ${enterMode ? 'checked' : ''}> Entrar desde fuera de Madrid (reservas)</label>` : ''}
    <label>Origen ${enterMode && canEnterFromReserves(pub, state, activeSide)
      ? '<span class="hint">fuera de Madrid</span>'
      : `<select id="from"><option value="">elige un área</option>${AREA_IDS.filter((a) => state.board[a][activeSide] > 0).map((a) => `<option value="${a}">${a} (${state.board[a][activeSide]} cubos)</option>`).join('')}</select>`}</label>
    <label>Destino <select id="to"><option value="">elige destino</option>${(enterMode && canEnterFromReserves(pub, state, activeSide)
      ? [1, 6, 16, 20]
      : (selectedFrom ? neighbors(Number(selectedFrom)) : AREA_IDS)).map((a) => `<option value="${a}">${a}</option>`).join('')}</select></label>
    ${own.turbaActive && activeSide === SIDE.SPANISH ? '<label>Cubos (Turba; deja vacío para mover el grupo completo) <input id="cubes" type="number" min="1" step="1" placeholder="grupo completo"></label>' : ''}
    ${activeSide === SIDE.FRENCH && own.hand.includes('murat') ? '<label><input id="condition-murat" type="checkbox"> Condicionar esta orden a Mariscal Murat</label>' : ''}
    ${activeSide === SIDE.FRENCH && own.hand.includes('caballeria') ? '<label>Ruta C: intermedia <select id="via"><option value="">sin Caballería</option><option value="14">14</option><option value="15">15</option><option value="16">16</option></select></label>' : ''}
    <button id="add">Añadir orden</button>
    <h3>Borrador</h3>${draftList(own)}
    <div class="actions"><button id="pass">Pasar sin ordenar</button><button id="confirm" class="primary">Confirmar paquete</button></div>
    <p class="hint">Confirmar no revela nada todavía. Solo cuando ambas personas confirmen se abre Movimiento.</p>`;
  if (pub.phase === PHASE.MOVEMENT) {
    const orders = state.orders;
    const cards = cardControls(own, pub, state);
    const pending = pendingControls(own, state);
    if (state.movementExecuted) return `${cards}<h3>Instrucciones para el tablero físico</h3><p class="instruction">El motor ya calculó el Movimiento. Traslada ahora los cubos según estos cambios y verifica la mesa pública:</p><ul>${physicalInstructions(state.log, state.turn, PHASE.MOVEMENT).map((l) => `<li>${esc(l.msg)}</li>`).join('')}</ul>${pub.movementRecovery ? `<p class="error">Movimiento rechazado: ${esc(pub.movementRecovery.reason)}</p><button id="request-correction">Solicitar corrección bilateral</button>` : ''}<button id="ack-movement" class="primary">Confirmar sincronización del Movimiento</button>`;
    return `${cards}${pending}${pub.movementRecovery ? `<section class="pending"><b>Movimiento rechazado:</b> ${esc(pub.movementRecovery.reason)}<p>Las órdenes ya reveladas no se cambian unilateralmente. Ambos bandos deben aceptar volver a Órdenes.</p><button id="request-correction">${pub.movementRecovery.requested[activeSide] ? 'Corrección solicitada' : 'Solicitar corrección bilateral'}</button><p class="hint">${botAcceptedHint(pub.movementRecovery)}</p></section>` : ''}<h3>Paquetes revelados</h3><div class="revealed"><b>España</b>${orders.spanish.length ? orders.spanish.map((o) => `<div>${orderText(o)}</div>`).join('') : '<div>pasa</div>'}<b>Francia</b>${orders.french.length ? orders.french.map((o, i) => `<div>${orderText(o)} <label class="inline">cubos <input data-alloc="${i}" type="number" min="1" value="${o.enter ? 1 : state.board[o.from].french}"></label></div>`).join('') : '<div>pasa</div>'}</div>
      <p class="instruction">Francia decide manualmente cuántos cubos compromete en cada orden. La propuesta inicial usa el grupo completo; corrígela si procede.</p>
      <button id="confirm-movement" class="primary">${own.movementConfirmed ? 'Movimiento confirmado' : 'Confirmar cartas y abrir Movimiento'}</button>`;
  }
  if (pub.phase === PHASE.RESOLUTION) {
    const cards = cardControls(own, pub, state);
    const instructions = physicalInstructions(state.log, state.turn, PHASE.RESOLUTION);
    if (own.resolutionPhysicalAcknowledged) return `${cards}<h3>Resolución sincronizada</h3><p class="instruction">Ambas personas confirmaron que las bajas físicas coinciden con el motor.</p><button id="resolve" class="primary">Avanzar al siguiente turno</button>`;
    const canAcknowledge = state.resolutionApplied && own.resolutionConfirmed;
    return `${cards}<h3>Cartas de Resolución</h3><p class="instruction">Juega o confirma tus cartas antes de aplicar la Resolución.</p><button id="confirm-resolution" class="primary" ${own.resolutionConfirmed ? 'disabled' : ''}>${own.resolutionConfirmed ? 'Resolución confirmada' : 'Confirmar cartas de Resolución'}</button><h3>Instrucciones de Resolución</h3><p class="instruction">${state.resolutionApplied ? 'Aplica ahora las bajas que indique el motor y confirma la mesa física.' : 'Las bajas se aplicarán cuando ambos confirmen sus cartas.'}</p><ul>${instructions.map((l) => `<li>${esc(l.msg)}</li>`).join('')}</ul>${canAcknowledge ? '<button id="ack-resolution" class="primary">Confirmar sincronización de la Resolución</button>' : ''}`;
  }
  if (pub.phase === PHASE.GAME_OVER) return `<h3>Partida terminada</h3><p>Ganador: ${sideName(pub.winner)}</p>`;
  return '';
}

function draftList(own) { return own.ownDraft.length ? `<ol>${own.ownDraft.map((o, i) => `<li>${orderText(o)} <button data-remove="${i}">quitar</button></li>`).join('')}</ol>` : '<p>Aún no hay órdenes.</p>'; }

function bind() {
  document.querySelectorAll('[data-side]').forEach((b) => b.onclick = () => { activeSide = b.dataset.side; selectedFrom = ''; error = ''; render(); });
  const from = document.querySelector('#from');
  if (from) from.onchange = () => { selectedFrom = from.value; render(); document.querySelector('#from').value = selectedFrom; };
  const run = (fn) => { try { error = ''; fn(); render(); } catch (e) { error = publicError(e.message); render(); } };

  // --- Configuración de bots (Hito 4) ---
  document.querySelector('#bot-french')?.addEventListener('change', (e) => run(() => reconfigureBots({ french: e.currentTarget.value || null })));
  document.querySelector('#bot-spanish')?.addEventListener('change', (e) => run(() => reconfigureBots({ spanish: e.currentTarget.value || null })));
  document.querySelector('#bot-seed')?.addEventListener('change', (e) => run(() => {
    const seed = Number(e.currentTarget.value);
    if (!Number.isInteger(seed) || seed < 1) throw new Error('La semilla debe ser un entero ≥ 1');
    reconfigureBots({ seed });
  }));
  document.querySelector('#bot-run')?.addEventListener('click', () => run(() => {
    if (!bots.isBot(SIDE.FRENCH) && !bots.isBot(SIDE.SPANISH)) throw new Error('Elige al menos un bando con bot');
    runBots();
    // Si el bando activo lo juega un bot, se pasa a uno que juegue una persona.
    // Con bot vs bot no hay ninguno: se deja el bando actual para que el
    // selector siga visible y se pueda cambiar la configuración.
    if (bots.isBot(activeSide) && !bots.bothBots()) {
      activeSide = bots.isBot(SIDE.FRENCH) ? SIDE.SPANISH : SIDE.FRENCH;
    }
  }));
  document.querySelectorAll('[data-start-card]').forEach((b) => b.addEventListener('click', () => run(() => session.setupStartingCards(b.dataset.startCard))));
  document.querySelector('#ack-starting-cards')?.addEventListener('click', () => run(() => session.acknowledgeStartingCards()));
  document.querySelector('#draw')?.addEventListener('click', () => run(() => session.draw(activeSide)));
  document.querySelector('#deny-draw')?.addEventListener('click', () => run(() => session.denyDraw(activeSide)));
  document.querySelectorAll('[data-play-card]').forEach((b) => b.addEventListener('click', () => run(() => {
    const id = b.dataset.playCard;
    const target = {};
    const area = document.querySelector(`[data-card-area="${id}"]`);
    const order = document.querySelector(`[data-card-order="${id}"]`);
    if (area) target[ id === 'manolas' ? 'spanishArea' : 'area' ] = Number(area.value);
    if (order) target.orderId = order.value;
    session.playCard(activeSide, id, target);
  })));
  bindRuizButtons(document, run, (cardIds) => session.activateSpanishVictory(activeSide, cardIds));
  document.querySelector('#resolve-pending')?.addEventListener('click', () => run(() => {
    const id = document.querySelector('#pending-order').value;
    const pending = session.privateModel(activeSide).pendingDecision;
    if (pending.type === 'tiesto') session.chooseTiestoLegrandGroup(activeSide, id);
    else session.chooseDisorderOrder(activeSide, id);
  }));
  document.querySelector('#ack-preparation')?.addEventListener('click', () => run(() => session.acknowledgePreparation(activeSide)));
  document.querySelector('#enter-from-outside')?.addEventListener('change', (event) => { enterMode = event.currentTarget.checked; selectedFrom = ''; render(); });
  document.querySelector('#add')?.addEventListener('click', () => run(() => { const to = document.querySelector('#to').value; if (enterMode) { if (!to) throw new Error('Elige una puerta de entrada'); session.addDraft(activeSide, null, to); enterMode = false; render(); return; } if (!selectedFrom || !to) throw new Error('Elige origen y destino'); const cubesInput = document.querySelector('#cubes'); const cubes = cubesInput?.value === '' || !cubesInput ? null : Number(cubesInput.value); if (cubes != null && (!Number.isInteger(cubes) || cubes < 1)) throw new Error('El número de cubos debe ser un entero ≥ 1'); const via = document.querySelector('#via')?.value; const options = via ? { cavalry: true, via: Number(via), conditionedOn: 'caballeria' } : (document.querySelector('#condition-murat')?.checked ? { conditionedOn: 'murat' } : {}); session.addDraft(activeSide, selectedFrom, to, cubes, options); selectedFrom = ''; }));
  document.querySelectorAll('[data-remove]').forEach((b) => b.onclick = () => run(() => session.removeDraft(activeSide, Number(b.dataset.remove))));
  document.querySelector('#confirm')?.addEventListener('click', () => run(() => session.confirm(activeSide)));
  document.querySelector('#pass')?.addEventListener('click', () => run(() => session.pass(activeSide)));
  document.querySelector('#confirm-movement')?.addEventListener('click', () => run(() => {
    const allocations = [...document.querySelectorAll('[data-alloc]')].map((input) => ({ order: Number(input.dataset.alloc), cubes: Number(input.value) })).filter((a) => a.cubes > 0);
    if (activeSide === SIDE.FRENCH) session.commitFrenchAllocations(allocations);
    session.confirmMovement(activeSide);
  }));
  document.querySelector('#request-correction')?.addEventListener('click', () => run(() => {
    // La persona pide la corrección; los bandos con bot la aceptan solos, de
    // forma que un Movimiento rechazado nunca deja la partida bloqueada.
    if (!session.movementRecovery?.requested[activeSide]) session.requestMovementCorrection(activeSide);
    bots.acceptCorrection();
  }));
  document.querySelector('#ack-movement')?.addEventListener('click', () => run(() => session.acknowledgePhysicalMovement()));
  document.querySelector('#confirm-resolution')?.addEventListener('click', () => run(() => session.confirmResolution(activeSide)));
  document.querySelector('#ack-resolution')?.addEventListener('click', () => run(() => session.acknowledgePhysicalResolution()));
  document.querySelector('#resolve')?.addEventListener('click', () => run(() => session.resolve()));
}
render();
