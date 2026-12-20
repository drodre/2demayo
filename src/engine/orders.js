// ============================================================
// Órdenes de movimiento.
//
// Formato del juego físico: "origen → destino" (p.ej. 4-5).
// El jugador español normalmente mueve el grupo completo; con la carta
// "La turba se dispersa" debe indicar el nº de cubos de cada parte.
// El jugador francés decide el nº de cubos al EJECUTAR (después de ver
// el movimiento español), mediante asignaciones (allocations).
// ============================================================

/** Orden normal de movimiento. `cubes` solo se usa con La turba se dispersa.
 * El cuarto argumento conserva compatibilidad y permite marcar explícitamente
 * una orden de Caballería (`{ cavalry: true, via, conditionedOn: 'caballeria' }`). */
export function order(from, to, cubes = null, options = {}) {
  return { from, to, cubes, enter: false, ...options };
}

/** Orden impresa con prefijo C: origen → intermedia → destino.
 * La carta no se infiere por la ruta; el marcador y la condición son explícitos. */
export function cavalryOrder(from, via, to, cubes = null) {
  return order(from, to, cubes, { cavalry: true, via, conditionedOn: 'caballeria' });
}

/** Orden de entrada de las reservas francesas desde fuera de Madrid
 *  (solo desde el turno 3; cuenta como orden de movimiento). */
export function enterOrder(gate) {
  return { from: null, to: gate, cubes: null, enter: true };
}

export function isEnterOrder(o) {
  return Boolean(o.enter);
}

export function describeOrder(o) {
  if (o.enter) return `fuera→${o.to}`;
  const prefix = o.cavalry ? 'C ' : '';
  const route = o.cavalry ? `${o.from}→${o.via}→${o.to}` : `${o.from}→${o.to}`;
  return o.cubes ? `${prefix}${o.cubes}c ${route}` : `${prefix}${route}`;
}

/** Agrupa órdenes por área de origen (para límites franceses y divisions). */
export function groupByOrigin(orders) {
  const map = new Map();
  orders.forEach((o, index) => {
    const key = o.enter ? `gate:${o.to}` : o.from;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ ...o, index });
  });
  return map;
}
