// ============================================================
// Personalidades: juegos de pesos del evaluador (Hito 5).
//
// Permitir variantes de pesos sin tocar código es lo que hace útil al banco de
// medidas: se juega la misma arena con cada personalidad y se comparan.
//
// Todas parten de `DEFAULT_WEIGHTS`; solo cambian los pesos indicados. No son
// "bots distintos", son el MISMO bot con otra valoración de la posición.
// ============================================================

import { DEFAULT_WEIGHTS, DELTA_WEIGHTS } from './evaluator.js';

const base = DELTA_WEIGHTS ?? DEFAULT_WEIGHTS;

/**
 * @typedef {{ id: string, label: string, weights: object }} Personality
 */

export const PERSONALITIES = Object.freeze({
  /** Equilibrado: los pesos por defecto. */
  balanced: {
    id: 'balanced',
    label: 'Equilibrado',
    weights: base,
  },

  /**
   * Agresivo: prioriza eliminar cubos españoles (la condición francesa) y
   * castiga menos el desgaste propio.
   */
  aggressive: {
    id: 'aggressive',
    label: 'Agresivo',
    weights: {
      ...base,
      deltaSpanishKilled: 1400,
      spanishCubeEliminatedValue: 700,
      frenchCubeEliminated: 180,
      deltaFrenchLost: 120,
      contactPressure: 110,
    },
  },

  /**
   * Prudente: protege cubos franceses (pierde con 4 bajas) y ocupa puertas
   * antes de atacar.
   */
  defensive: {
    id: 'defensive',
    label: 'Prudente',
    weights: {
      ...base,
      deltaSpanishKilled: 700,
      frenchCubeEliminated: 450,
      deltaFrenchLost: 420,
      gateUnoccupied: 1300,
      gateControl: 400,
    },
  },
});

export const PERSONALITY_IDS = Object.keys(PERSONALITIES);

/** Devuelve los pesos de una personalidad (error si no existe). */
export function personalityWeights(id) {
  const personality = PERSONALITIES[id];
  if (!personality) throw new Error(`Personalidad desconocida: ${id}`);
  return personality.weights;
}