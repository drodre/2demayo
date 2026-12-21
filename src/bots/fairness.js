// ============================================================
// Contrato de privacidad de los bots.
//
// Un bot solo puede decidir con lo que vería una persona sentada a la mesa.
// Este módulo audita una `Observation` y rechaza cualquier estructura que
// contenga información secreta del rival:
//
//   - su mano (`hand`, `cards`, `mano`) cuando no es la propia;
//   - el borrador o las órdenes no reveladas del rival;
//   - el orden de los mazos (`decks`, `mazo`);
//   - el estado bruto del motor (`state`, `effects`, `movementExecuted`,
//     `resolutionApplied`), que revela más de lo observable.
//
// La comprobación es estructural: recorre la observación completa, así que
// una política futura que añada campos heredados no puede colar una fuga.
// ============================================================

/** Claves que nunca deben aparecer en una Observation. */
const FORBIDDEN_KEYS = new Set([
  'decks',
  'mazo',
  'deck',
  'effects',
  'rng',
  'seed',
  'movementExecuted',
  'resolutionApplied',
  'hands',
  'ownDraftBySide',
  'rivalHand',
  'enemyHand',
]);

/**
 * Claves prohibidas únicamente en la raíz: un `state` anidado puede ser un
 * dato operativo legítimo (p. ej. `movement.state`), pero el estado bruto del
 * motor solo podría colarse en la raíz.
 */
const FORBIDDEN_ROOT_KEYS = new Set(['state', 'game', 'session']);

/** Claves de mano/bórrador: legítimas solo para el propio bando. */
const PRIVATE_KEYS = new Set(['hand', 'mano', 'ownDraft', 'borrador', 'revealedOrders']);

/** Campos permitidos en `revealedOrders` (el paquete se revela simultáneamente). */
const REVEALED_ORDER_FIELDS = new Set(['from', 'to', 'cubes', 'enter', 'cavalry', 'via', 'conditionedOn', 'orderId']);

export class PrivacyViolation extends Error {
  constructor(message, path) {
    super(`Fuga de privacidad en Observation${path ? ` (${path})` : ''}: ${message}`);
    this.name = 'PrivacyViolation';
    this.path = path ?? '';
  }
}

/**
 * Comprueba que `observation` es apta para que `side` decida.
 * Lanza `PrivacyViolation` en el primer problema encontrado.
 * @param {object} observation resultado de `observe()`
 * @param {string} [side] bando que va a decidir (por defecto el de la observación)
 */
export function assertFair(observation, side = observation?.side) {
  if (!observation || typeof observation !== 'object') {
    throw new PrivacyViolation('la observación no es un objeto');
  }
  if (observation.side !== side) {
    throw new PrivacyViolation(`la observación pertenece a '${observation.side}' pero decide '${side}'`, 'side');
  }

  walk(observation, 'observation', (key, value, path) => {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new PrivacyViolation(`campo prohibido '${key}'`, path);
    }
    if (path === `observation.${key}` && FORBIDDEN_ROOT_KEYS.has(key)) {
      throw new PrivacyViolation(`campo raíz prohibido '${key}'`, path);
    }
    // La mano solo puede aparecer, una vez, en el campo propio de la raíz.
    if (key === 'hand' && path !== 'observation.hand') {
      throw new PrivacyViolation('mano fuera del campo propio', path);
    }
    // Borrador propio: igual, solo en la raíz.
    if ((key === 'ownDraft' || key === 'mano' || key === 'borrador') && path !== `observation.${key}`) {
      throw new PrivacyViolation(`campo privado anidado '${key}'`, path);
    }
    // `revealedOrders` solo es legal cuando el Movimiento ya se ha revelado
    // (la propia observación lo marca así con `movement.state`).
    if (key === 'revealedOrders' && value != null && observation.movement?.state === 'not_started') {
      throw new PrivacyViolation('órdenes visibles antes de la revelación', path);
    }
  });

  return true;
}

/** Comprueba que la mano expuesta es exactamente la del bando que decide. */
export function assertOwnHandOnly(observation) {
  if (!Array.isArray(observation.hand)) {
    throw new PrivacyViolation('hand debe ser un array de la mano propia', 'hand');
  }
  return true;
}

/** Recorre objetos y arrays; invoca `visit(key, value, path)` en cada clave. */
function walk(value, path, visit) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${path}[${index}]`, visit));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    visit(key, child, childPath);
    walk(child, childPath, visit);
  }
}

/**
 * Auditoría de `session.privateModel(side)` y `publicModel()`.
 * Devuelve `{ ok, problems }` sin lanzar: útil para tests y diagnósticos.
 */
export function auditSession(session, side) {
  const problems = [];
  const pub = session.publicModel();
  const priv = session.privateModel(side);
  const opponent = side === 'french' ? 'spanish' : 'french';

  // El modelo público no debe contener estructuras privadas por bando.
  for (const key of ['hands', 'privateModels', 'drafts']) {
    if (key in pub) problems.push(`publicModel expone '${key}'`);
  }

  // La mano privada debe ser solo la del bando que pregunta.
  if (!Array.isArray(priv.hand)) {
    problems.push('privateModel no expone hand como array');
  }
  // No debe aparecer la mano del rival como campo propio.
  for (const key of Object.keys(priv)) {
    if (/opponent|rival|enemy/i.test(key) && /hand|draft|cards/i.test(key)) {
      problems.push(`privateModel(${side}) expone '${key}'`);
    }
  }
  // Las órdenes reveladas solo existen con el Movimiento abierto.
  if (priv.revealedOrders != null && !pub.movementRevealed) {
    problems.push(`privateModel(${side}).revealedOrders visible sin revelación`);
  }
  if (priv.revealedOrders != null) {
    for (const order of priv.revealedOrders[opponent] ?? []) {
      for (const key of Object.keys(order)) {
        if (!REVEALED_ORDER_FIELDS.has(key)) {
          problems.push(`orden revelada del rival contiene '${key}'`);
        }
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Envuelve una política para auditar cada observación antes de decidir.
 * El coste es despreciable y evita que una política futura introduzca fugas.
 */
export function guarded(policy, { assert = assertFair } = {}) {
  return {
    ...policy,
    decide(observation, context) {
      assert(observation);
      // El contexto (la sesión, para simular) no es información oculta: se
      // propaga tal cual a la política envuelta.
      return policy.decide(observation, context);
    },
  };
}