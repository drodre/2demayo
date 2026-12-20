// ============================================================
// Generador pseudoaleatorio con semilla (para partidas reproducibles
// y tests deterministas). Mulberry32.
// ============================================================

export function makeRng(seed = 1) {
  let a = seed >>> 0;
  const rng = function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // El estado es deliberadamente accesorio: los consumidores existentes siguen
  // viendo una función Mulberry32 y conservan exactamente la misma secuencia.
  rng.getState = () => a >>> 0;
  rng.setState = (state) => {
    if (!Number.isInteger(state) || state < 0 || state > 0xffffffff) {
      throw new Error('Estado RNG inválido');
    }
    a = state >>> 0;
  };
  return rng;
}

/** Barajado Fisher-Yates in-place con rng dado. */
export function shuffle(array, rng) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}
