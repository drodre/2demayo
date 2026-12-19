// ============================================================
// Tablero físico: las 21 áreas del mapa de Madrid de 1808.
//
// La geometría de los bordes procede de la inspección de tablero-1.png.
// El rulebook conserva además el movimiento 7↔9, aunque ese borde no se
// identificó visualmente en el tablero (ver BOARD_GAME_ONLY_EDGES).
// ============================================================

import { GATE_AREAS } from './constants.js';

export const AREA_IDS = Array.from({ length: 21 }, (_, i) => i + 1);

/**
 * Pares de áreas con borde compartido, una sola vez y sin autoenlaces.
 * Cada par se normaliza al orden numérico al construir ADJACENCY.
 */
export const BOARD_EDGE_PAIRS = [
  [1, 2],
  [2, 3], [2, 4], [2, 8],
  [3, 4],
  [4, 5], [4, 8],
  [5, 6], [5, 7], [5, 8], [5, 9], [5, 14],
  [6, 7],
  [7, 14],
  [8, 9], [8, 10],
  [9, 10], [9, 14], [9, 15], [9, 17],
  [10, 17],
  [11, 12], [11, 13], [11, 14],
  [12, 13], [12, 14], [12, 15], [12, 16],
  [13, 16],
  [14, 15],
  [15, 16], [15, 17], [15, 18],
  [16, 18], [16, 19],
  [17, 18], [17, 20],
  [18, 19], [18, 20], [18, 21],
  [19, 21],
  [20, 21],
];

/** Enlace permitido por el reglamento, pese a no haberse visto como borde. */
export const BOARD_GAME_ONLY_EDGES = [[7, 9]];

const allEdges = [...BOARD_EDGE_PAIRS, ...BOARD_GAME_ONLY_EDGES];
const adjacency = Object.fromEntries(AREA_IDS.map((id) => [id, new Set()]));
for (const [a, b] of allEdges) {
  if (a === b || !adjacency[a] || !adjacency[b]) {
    throw new Error(`Enlace de tablero inválido: ${a}-${b}`);
  }
  adjacency[a].add(b);
  adjacency[b].add(a);
}

/** Adyacencias digitales simétricas, sin duplicados ni autoenlaces. */
export const ADJACENCY = Object.fromEntries(
  AREA_IDS.map((id) => [id, [...adjacency[id]].sort((a, b) => a - b)]),
);

/**
 * Referencias visuales al mapa físico, no nombres oficiales de las áreas.
 * `outsideLabels` son rótulos fuera del recinto y no alteran las puertas
 * reglamentarias de constants.js.
 */
export const BOARD_LOCATIONS = Object.fromEntries(AREA_IDS.map((id) => [id, {
  visualReferences: [],
  outsideLabels: [],
}]));

BOARD_LOCATIONS[1].outsideLabels.push({ text: 'Puerta del Conde Duque', position: 'encima' });
BOARD_LOCATIONS[3].visualReferences.push('Parque de Artillería');
BOARD_LOCATIONS[6].outsideLabels.push({ text: 'Puerta de Recoletos', position: 'arriba a la derecha' });
BOARD_LOCATIONS[10].visualReferences.push('Palacio de Oriente');
BOARD_LOCATIONS[13].outsideLabels.push({
  text: 'Puerta de Atocha',
  position: 'a la derecha del número 13',
  outsideEnclosure: true,
});
BOARD_LOCATIONS[14].visualReferences.push('Puerta del Sol', 'Calle de Alcalá');
BOARD_LOCATIONS[15].visualReferences.push('Plaza Mayor');
BOARD_LOCATIONS[16].visualReferences.push('Calle de Atocha');
BOARD_LOCATIONS[20].outsideLabels.push({ text: 'Puerta de Toledo', position: 'debajo' });

/** Identificadores neutros; las referencias visuales no son nombres oficiales. */
export const AREA_NAMES = Object.fromEntries(AREA_IDS.map((id) => [id, `Área ${id}`]));

export function areAdjacent(a, b) {
  return (ADJACENCY[a] ?? []).includes(b);
}

export function neighbors(areaId) {
  return [...(ADJACENCY[areaId] ?? [])];
}

export function isGate(areaId) {
  return GATE_AREAS.includes(areaId);
}
