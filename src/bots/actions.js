// ============================================================
// Acciones semánticas de un bot.
//
// Un bot no ejecuta código: devuelve una lista de acciones tipadas y el
// driver las traduce a llamadas de `LocalSession` (o de `Game`). Esto permite
// validar, serializar y auditar una decisión antes de aplicarla, y hace que
// el bot nunca pueda saltarse una validación del motor.
// ============================================================

/** Tipos de acción reconocidos. Cualquier otro valor es un error de política. */
export const ACTION = Object.freeze({
  START_CARD: 'startCard',                  // Preparación T1: Francia elige carta inicial
  ACK_START_CARD: 'ackStartingCards',       // Confirmar preparación inicial física
  DRAW: 'draw',                             // Preparación: robar
  DENY_DRAW: 'denyDraw',                    // Preparación: denegar el robo rival
  PLAY_CARD: 'playCard',                    // Cualquier fase: jugar carta con objetivo
  ACTIVATE_VICTORY: 'activateVictory',      // España: combinación de Ruiz
  ADD_DRAFT: 'addDraft',                    // Órdenes: añadir orden al borrador
  REMOVE_DRAFT: 'removeDraft',              // Órdenes: quitar orden del borrador
  CONFIRM: 'confirm',                       // Órdenes: confirmar paquete
  PASS: 'pass',                             // Órdenes: pasar sin ordenar
  ALLOCATE: 'allocate',                     // Movimiento: asignaciones francesas
  CHOOSE_PENDING: 'choosePending',          // Movimiento: Tiesto / Desorden
  CONFIRM_MOVEMENT: 'confirmMovement',      // Movimiento: confirmar ventana de cartas
  CONFIRM_RESOLUTION: 'confirmResolution',  // Resolución: confirmar ventana de cartas
  ACK_PREPARATION: 'ackPreparation',        // Preparación: confirmar fase
  ACK_PHYSICAL_MOVEMENT: 'ackPhysicalMovement',
  ACK_PHYSICAL_RESOLUTION: 'ackPhysicalResolution',
  ADVANCE_TURN: 'advanceTurn',              // Resolución: avanzar al turno siguiente
});

const ACTION_KEYS = new Set(['type', 'cardId', 'target', 'from', 'to', 'cubes', 'options', 'index', 'orderId', 'allocations', 'cardIds']);

/**
 * Construye una acción validando su forma (no su legalidad de juego: eso
 * corresponde al motor). `side` se añade por el driver, no por la política.
 */
export function action(type, payload = {}) {
  if (!Object.values(ACTION).includes(type)) {
    throw new Error(`Acción de bot desconocida: ${String(type)}`);
  }
  for (const key of Object.keys(payload)) {
    if (!ACTION_KEYS.has(key)) {
      throw new Error(`Acción ${type}: campo no reconocido '${key}'`);
    }
  }
  return { type, ...payload };
}

/** Describe una acción para logs y diagnósticos. Nunca incluye datos privados. */
export function describeAction(a) {
  switch (a?.type) {
    case ACTION.START_CARD: return `elegir carta inicial ${a.cardId}`;
    case ACTION.DRAW: return 'robar';
    case ACTION.DENY_DRAW: return 'denegar robo rival';
    case ACTION.PLAY_CARD: return `jugar ${a.cardId}${a.target && Object.keys(a.target).length ? ` ${JSON.stringify(a.target)}` : ''}`;
    case ACTION.ACTIVATE_VICTORY: return `activar victoria ${a.cardIds.join('+')}`;
    case ACTION.ADD_DRAFT: return `orden ${a.from ?? 'fuera'}→${a.to}${a.cubes ? ` (${a.cubes} cubos)` : ''}`;
    case ACTION.REMOVE_DRAFT: return `quitar orden #${a.index}`;
    case ACTION.CONFIRM: return 'confirmar paquete';
    case ACTION.PASS: return 'pasar';
    case ACTION.ALLOCATE: return `asignar ${a.allocations.map((x) => `${x.order}:${x.cubes}`).join(',')}`;
    case ACTION.CHOOSE_PENDING: return `resolver decisión ${a.orderId}`;
    case ACTION.CONFIRM_MOVEMENT: return 'confirmar Movimiento';
    case ACTION.CONFIRM_RESOLUTION: return 'confirmar Resolución';
    case ACTION.ACK_PREPARATION: return 'confirmar Preparación';
    case ACTION.ACK_PHYSICAL_MOVEMENT: return 'sincronizar tablero (Movimiento)';
    case ACTION.ACK_PHYSICAL_RESOLUTION: return 'sincronizar tablero (Resolución)';
    case ACTION.ADVANCE_TURN: return 'avanzar turno';
    default: return String(a?.type);
  }
}

/** Contrato mínimo de una política de bot. */
export function isPolicy(value) {
  return Boolean(value) && typeof value.decide === 'function';
}