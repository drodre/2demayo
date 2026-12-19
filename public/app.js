import { LocalSession, SIDE, PHASE } from '/src/web/game-session.js';
import { AREA_IDS, neighbors } from '/src/engine/index.js';
import { physicalInstructions } from '/src/web/physical-instructions.js';

const app = document.querySelector('#app');
const session = new LocalSession({ seed: 2 });
let activeSide = SIDE.SPANISH;
let selectedFrom = '';
let error = '';

const sideName = (s) => s === SIDE.SPANISH ? 'España' : 'Francia';
const phaseName = (p) => ({ orders: 'Órdenes', movement: 'Movimiento', resolution: 'Resolución', game_over: 'Fin de partida' }[p] ?? p);
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const orderText = (o) => o.enter ? `fuera → ${o.to}` : `${o.from} → ${o.to}`;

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
      <article class="private panel"><h2>Zona privada · ${sideName(activeSide)}</h2><div class="switch"><button data-side="spanish" class="${activeSide === SIDE.SPANISH ? 'selected' : ''}">España</button><button data-side="french" class="${activeSide === SIDE.FRENCH ? 'selected' : ''}">Francia</button></div>
        ${privateView(own, pub, s)}
      </article>
    </section>
    <section class="panel log"><h2>Decisiones y límites</h2><p>Partida local de dos personas: privacidad visual, no seguridad ante DevTools. El acompañante no resuelve decisiones físicas, cartas no implementadas ni bot.</p><ul>${pub.log.map((l) => `<li>${esc(l.msg)}</li>`).join('')}</ul></section>`;
  bind();
}

function privateView(own, pub, state) {
  if (pub.phase === PHASE.PREPARATION) {
    if (!pub.startingCardsDone) return `<div class="handoff"><h3>Preparación del turno ${pub.turn}</h3><p>Elige en esta pantalla la carta inicial francesa. Artillería no se juega automáticamente: la elección y su efecto deben coincidir con el tablero físico.</p><div class="actions"><button data-start-card="artilleria" class="primary">Elegir Artillería</button><button data-start-card="murat">Elegir Murat</button></div></div>`;
    return `<div class="handoff"><h3>Preparación elegida</h3><p>Francia eligió ${state.inPlay.french.includes('artilleria') ? 'Artillería (jugada de inmediato)' : 'Murat (en la mano)'}. Comprueba que la mesa física coincide antes de abrir Órdenes.</p><button id="ack-starting-cards" class="primary">Confirmar preparación física y abrir Órdenes</button></div>`;
  }
  if (pub.phase === PHASE.ORDERS && own.ownConfirmed) return `<div class="handoff"><h3>Pantalla neutra de pase</h3><p>Paquete confirmado. Pasa el dispositivo a la otra persona.</p><p>No se muestran aquí tus órdenes ni la mano rival.</p></div>`;
  if (pub.phase === PHASE.ORDERS) return `
    <p class="privacy">La otra persona no ve este borrador durante el relevo.</p>
    <p>Cartas en tu mano: ${own.hand.length ? own.hand.map(esc).join(', ') : 'ninguna'}</p>
    <label>Origen <select id="from"><option value="">elige un área</option>${AREA_IDS.filter((a) => state.board[a][activeSide] > 0).map((a) => `<option value="${a}">${a} (${state.board[a][activeSide]} cubos)</option>`).join('')}</select></label>
    <label>Destino <select id="to"><option value="">elige destino</option>${(selectedFrom ? neighbors(Number(selectedFrom)) : AREA_IDS).map((a) => `<option value="${a}">${a}</option>`).join('')}</select></label>
    <button id="add">Añadir orden</button>
    <h3>Borrador</h3>${draftList(own)}
    <div class="actions"><button id="pass">Pasar sin ordenar</button><button id="confirm" class="primary">Confirmar paquete</button></div>
    <p class="hint">Confirmar no revela nada todavía. Solo cuando ambas personas confirmen se abre Movimiento.</p>`;
  if (pub.phase === PHASE.MOVEMENT) {
    const orders = state.orders;
    if (state.movementExecuted) return `<h3>Instrucciones para el tablero físico</h3><p class="instruction">El motor ya calculó el Movimiento. Traslada ahora los cubos según estos cambios y verifica la mesa pública:</p><ul>${physicalInstructions(state.log, state.turn, PHASE.MOVEMENT).map((l) => `<li>${esc(l.msg)}</li>`).join('')}</ul><button id="ack-movement" class="primary">Confirmar sincronización del Movimiento</button>`;
    return `<h3>Paquetes revelados</h3><div class="revealed"><b>España</b>${orders.spanish.length ? orders.spanish.map((o) => `<div>${orderText(o)}</div>`).join('') : '<div>pasa</div>'}<b>Francia</b>${orders.french.length ? orders.french.map((o, i) => `<div>${orderText(o)} <label class="inline">cubos <input data-alloc="${i}" type="number" min="1" value="${o.enter ? 1 : state.board[o.from].french}"></label></div>`).join('') : '<div>pasa</div>'}</div>
      <p class="instruction">Francia decide manualmente cuántos cubos compromete en cada orden. La propuesta inicial usa el grupo completo; corrígela si procede.</p>
      <button id="execute" class="primary">Ejecutar Movimiento con el motor</button>`;
  }
  if (pub.phase === PHASE.RESOLUTION) {
    const instructions = physicalInstructions(state.log, state.turn, PHASE.RESOLUTION);
    if (!own.resolutionPhysicalAcknowledged) return `<h3>Instrucciones de Resolución</h3><p class="instruction">Aplica en el tablero físico las bajas que indique el motor. No avances hasta que ambos hayan verificado la mesa.</p><ul>${instructions.map((l) => `<li>${esc(l.msg)}</li>`).join('')}</ul><button id="ack-resolution" class="primary">Confirmar sincronización de la Resolución</button>`;
    return `<h3>Resolución sincronizada</h3><p class="instruction">Ambas personas confirmaron que las bajas físicas coinciden con el motor.</p><button id="resolve" class="primary">Avanzar al siguiente turno</button>`;
  }
  if (pub.phase === PHASE.GAME_OVER) return `<h3>Partida terminada</h3><p>Ganador: ${sideName(pub.winner)}</p>`;
  return '';
}

function draftList(own) { return own.ownDraft.length ? `<ol>${own.ownDraft.map((o, i) => `<li>${orderText(o)} <button data-remove="${i}">quitar</button></li>`).join('')}</ol>` : '<p>Aún no hay órdenes.</p>'; }

function bind() {
  document.querySelectorAll('[data-side]').forEach((b) => b.onclick = () => { activeSide = b.dataset.side; error = ''; render(); });
  const from = document.querySelector('#from');
  if (from) from.onchange = () => { selectedFrom = from.value; render(); document.querySelector('#from').value = selectedFrom; };
  const run = (fn) => { try { error = ''; fn(); render(); } catch (e) { error = e.message; render(); } };
  document.querySelectorAll('[data-start-card]').forEach((b) => b.addEventListener('click', () => run(() => session.setupStartingCards(b.dataset.startCard))));
  document.querySelector('#ack-starting-cards')?.addEventListener('click', () => run(() => session.acknowledgeStartingCards()));
  document.querySelector('#add')?.addEventListener('click', () => run(() => { const to = document.querySelector('#to').value; if (!selectedFrom || !to) throw new Error('Elige origen y destino'); session.addDraft(activeSide, selectedFrom, to); selectedFrom = ''; }));
  document.querySelectorAll('[data-remove]').forEach((b) => b.onclick = () => run(() => session.removeDraft(activeSide, Number(b.dataset.remove))));
  document.querySelector('#confirm')?.addEventListener('click', () => run(() => session.confirm(activeSide)));
  document.querySelector('#pass')?.addEventListener('click', () => run(() => session.pass(activeSide)));
  document.querySelector('#execute')?.addEventListener('click', () => run(() => { const allocations = [...document.querySelectorAll('[data-alloc]')].map((input) => ({ order: Number(input.dataset.alloc), cubes: Number(input.value) })).filter((a) => a.cubes > 0); session.commitFrenchAllocations(allocations); session.executeMovement(); }));
  document.querySelector('#ack-movement')?.addEventListener('click', () => run(() => session.acknowledgePhysicalMovement()));
  document.querySelector('#ack-resolution')?.addEventListener('click', () => run(() => session.acknowledgePhysicalResolution()));
  document.querySelector('#resolve')?.addEventListener('click', () => run(() => session.resolve()));
}
render();
