// ============================================================
// Catálogo de las 22 cartas de evento (11 francesas, 11 españolas).
//
// `printed` contiene los datos comprobados en las cartas físicas y queda
// separado de los campos que consume el motor. Los campos de compatibilidad
// (`phases`, `effect`, etc.) se conservan para no alterar la jugabilidad.
// ============================================================

export const CARD_STATUS = { KNOWN: 'known', PARTIAL: 'partial', UNKNOWN: 'unknown' };
export const CATALOG_STATUS = {
  IMPLEMENTED: 'implemented',
  PARTIAL: 'partial',
  PENDING: 'pending',
};

const printed = (title, phase, restrictions, effect, es, bilingualDifference = null) => ({
  title,
  phase,
  restrictions,
  effect,
  es,
  bilingualDifference,
  source: ['bando_español.pdf', 'bando_frances.pdf', 'assets PNG revisados'],
});

export const CARDS = {
  // ================= CARTAS ESPAÑOLAS (dorso rojo) =================
  jose_blas_molina: {
    id: 'jose_blas_molina', name: 'José Blas Molina y Soriano', side: 'spanish', status: 'partial',
    phases: ['movement', 'resolution'], effect: 'protect_group', duration: 'this_resolution_plus_next_if_played_in_movement',
    catalogStatus: CATALOG_STATUS.PARTIAL,
    printed: printed('José Blas Molina y Soriano', 'Movimiento y/o Resolución', 'Juega esta carta en la Fase de Movimiento y/o Resolución.',
      'Una agrupación Española de hasta 2 unidades elude la Fase de Resolución este turno, y puede, en la siguiente Fase de Movimiento abandonar una zona en liza sin dejar atrás unidades.',
      'Una agrupación Española de hasta 2 unidades elude la Fase de Resolución este turno, y puede, en la siguiente Fase de Movimiento abandonar una zona en liza sin dejar atrás unidades.'),
  },
  daoiz: {
    id: 'daoiz', name: 'Capitán Luis Daoíz', side: 'spanish', status: 'known',
    phases: ['resolution'], effect: 'resolution_strength_bonus',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Capitán Luis Daoiz', 'Resolución', 'Solo zonas 2, 3 y 4',
      'Resolución +1 a agrupación española solo zonas 2, 3, 4.',
      'Resolución +1 a agrupación española solo zonas 2,3,4.',
      'La carta física restringe el bonus a las zonas 2, 3 y 4; el texto EN consultado no menciona esa restricción.'),
  },
  velarde: {
    id: 'velarde', name: 'Pedro Velarde', side: 'spanish', status: 'known',
    phases: ['preparation'], effect: 'recruit_red',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Capitán Pedro Velarde', 'Preparación', 'Zona 2, 3 o 4 con ≥1 unidad española',
      'Recluta exactamente 1 unidad española en la zona elegida 2, 3 o 4 si ya contiene al menos una unidad española; consume 1 reserva roja.',
      'Recluta exactamente 1 unidad española en la zona elegida 2, 3 o 4 si ya contiene al menos una unidad española; consume 1 reserva roja.'),
  },
  jacinto_ruiz: {
    id: 'jacinto_ruiz', name: 'Teniente Jacinto Ruiz', side: 'spanish', status: 'known', effect: 'spanish_victory_combination',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Teniente Jacinto Ruiz', null, 'Combinar con Alcalde y/o Fusilamientos',
      'España gana si elimina 3 unidades francesas.',
      'España gana si elimina 3 unidades francesas. Combinar con Alcalde y/o Fusilamientos.'),
  },
  alcalde_mostoles: {
    id: 'alcalde_mostoles', name: 'El Alcalde de Móstoles', side: 'spanish', status: 'known', effect: 'spanish_victory_combination',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('El Alcalde de Móstoles', null, 'Combinar con Ruiz',
      'Se combina con Ruiz.',
      'Combinar con Ruiz.'),
  },
  presos_carcel: {
    id: 'presos_carcel', name: 'Los Presos de la Cárcel de la Corte', side: 'spanish', status: 'partial',
    phases: ['movement'], maxTurn: 8, effect: 'unlock_artillery_areas', duration: 'this_turn',
    catalogStatus: CATALOG_STATUS.PARTIAL,
    printed: printed('Presos de la Cárcel Real', 'Movimiento', 'Antes del turno 9; una de las zonas 15/16',
      'Anula Artillería en una de zonas 15/16 para agrupación española de hasta 2 y permite al español omitir Resolución de esa zona ese turno.',
      'Antes de turno 9, anula Artillería en una de las zonas 15/16 para una agrupación española de hasta 2 y permite al español omitir Resolución de esa zona ese turno.'),
  },
  soldados_cuarteles: {
    id: 'soldados_cuarteles', name: 'Los soldados se escapan de sus cuarteles', side: 'spanish', status: 'known',
    phases: ['preparation'], maxTurn: 6, effect: 'recruit_red',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Los soldados se escapan de los cuarteles', 'Preparación', 'Antes del turno 7',
      'Recluta exactamente 1 unidad española en cualquier zona elegida; consume 1 reserva roja.',
      'Antes de turno 7, recluta exactamente 1 unidad española en cualquier zona elegida; consume 1 reserva roja.'),
  },
  manolas: {
    id: 'manolas', name: 'Las "Manolas" de la Puerta de Toledo', side: 'spanish', status: 'known',
    phases: ['movement'], effect: 'cancel_french_entry_to_20',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Las Manolas de la Puerta de Toledo', 'Movimiento', 'Una unidad/agrupación española; entrada francesa externa a zona 20',
      'Una unidad/agrupación española cancela el movimiento francés desde fuera de Madrid a zona 20.',
      'Una unidad/agrupación española cancela el movimiento francés desde fuera de Madrid a zona 20.'),
  },
  tiesto_legrand: {
    id: 'tiesto_legrand', name: 'Un tiesto mata al hijo del General Legrand', side: 'spanish', status: 'known',
    phases: ['movement'], effect: 'leave_french_unit_pending',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Un tiesto mata al hijo del General Legrand', 'Movimiento', 'Una agrupación francesa elegida por Francia',
      'Una agrupación francesa elegida por Francia debe dejar atrás 1 unidad en la Fase de Movimiento.',
      'Una agrupación francesa elegida por Francia debe dejar atrás 1 unidad en la Fase de Movimiento.'),
  },
  ordenes_interceptadas: {
    id: 'ordenes_interceptadas', name: 'Órdenes interceptadas', side: 'spanish', status: 'known',
    phases: ['movement'], maxTurn: 9, effect: 'cancel_french_movement_order',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Órdenes interceptadas', 'Movimiento', 'Antes del turno 10',
      'El español cancela una orden de una agrupación francesa.',
      'Antes de turno 10, el español cancela una orden de una agrupación francesa.'),
  },
  heroinas: {
    id: 'heroinas', name: 'Las heroínas del Dos de Mayo', side: 'spanish', status: 'known',
    phases: ['movement'], effect: 'cancel_own_movement_order',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Las Heroínas del 2 de Mayo', 'Movimiento', null,
      'El español puede anular una orden propia.',
      'El español puede anular una orden propia.'),
  },

  // ================= CARTAS FRANCESAS (dorso azul) =================
  murat: {
    id: 'murat', name: 'Mariscal Murat', side: 'french', status: 'known',
    phases: ['movement'], minTurn: 3, maxTurn: 10, effect: 'murat',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Mariscal Murat', 'Movimiento', 'Desde el turno 3 inclusive; hasta 5 agrupaciones francesas este turno',
      'Permite afectar a hasta 5 agrupaciones francesas este turno.',
      'Desde turno 3 inclusive, hasta 5 agrupaciones francesas este turno.'),
  },
  ordenes_napoleon: {
    id: 'ordenes_napoleon', name: 'Órdenes de Napoleón', side: 'french', status: 'known',
    phases: ['movement'], effect: 'recruit_blue',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Órdenes de Napoleón', 'Movimiento', null,
      'Recluta 1 unidad francesa en cualquier zona.',
      'Recluta 1 unidad francesa en cualquier zona.'),
  },
  artilleria: {
    id: 'artilleria', name: 'Artillería', side: 'french', status: 'partial', persistent: true,
    phases: ['preparation'],
    strengthBonus: { value: 2, areas: [10] }, blocksSpanish: [15, 16], effect: 'artillery',
    catalogStatus: CATALOG_STATUS.PARTIAL,
    printed: printed('Artillería', 'Preparación', 'Visible permanentemente; condición simultánea en 15 y 16',
      'Dejar visible permanentemente. Unidades francesas en zona 10 no pueden ser eliminadas y tienen +2 en Resolución. Si Francia controla 15 y 16 simultáneamente, bloquea entrada española a esas zonas y movimiento español entre 9 y 17.',
      'Dejar visible permanentemente; las unidades francesas de zona 10 no pueden ser eliminadas y tienen +2 en Resolución; controlando 15 y 16 simultáneamente bloquea la entrada española a esas zonas y el movimiento español entre 9 y 17.'),
  },
  caballeria: {
    id: 'caballeria', name: 'Caballería', side: 'french', status: 'known', phases: ['movement'], effect: 'double_movement',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Caballería', 'Movimiento', 'Grupo francés de hasta 3; primera zona sin enemigos y 14/15/16; orden precedida de C',
      'Un grupo francés de hasta 3 mueve dos zonas si la primera zona no tiene enemigos y es 14, 15 o 16; no cuenta el límite francés; la orden va precedida de C.',
      'Grupo francés de hasta 3 mueve dos zonas si la primera zona no tiene enemigos y es 14/15/16; no cuenta límite francés; orden precedida de C.'),
  },
  colaboracion: {
    id: 'colaboracion', name: 'Colaboración con los franceses', side: 'french', status: 'known', playImmediately: true, effect: 'spanish_discard',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Colaboración con los franceses (Afrancesados)', null, 'Juega esta carta inmediatamente.',
      'El jugador Español debe descartar, de su mano, una carta al azar.',
      'El jugador Español debe descartar, de su mano, una carta al azar.'),
  },
  tropas_elite: {
    id: 'tropas_elite', name: 'Tropas de Elite', side: 'french', status: 'known',
    phases: ['resolution'], effect: 'resolution_strength_bonus',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Tropas de élite', 'Resolución', 'Una agrupación francesa elegida',
      '+1 fuerza a una agrupación francesa elegida.',
      '+1 fuerza a una agrupación francesa elegida.'),
  },
  fuego_cerrado: {
    id: 'fuego_cerrado', name: 'Fuego Cerrado', side: 'french', status: 'known',
    phases: ['resolution'], effect: 'repeat_resolution',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Fuego cerrado', 'Resolución', null,
      'Repite la fase en zona elegida por francés.',
      'Repite la fase en zona elegida por francés.'),
  },
  turba: {
    id: 'turba', name: 'La Turba se Dispersa', side: 'french', status: 'known', playImmediately: true,
    effect: 'spanish_split_once', duration: 'this_turn', catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('La turba se dispersa', null, 'Revela esta carta inmediatamente.',
      'Una agrupación Española puede separarse en dos grupos en el próximo movimiento.',
      'Una agrupación Española puede separarse en dos grupos en el próximo movimiento.',
      'La carta ES dice «Revela esta carta inmediatamente»; el texto EN dice «Play this card immediately.».'),
  },
  fusilamientos: {
    id: 'fusilamientos', name: 'Fusilamientos', side: 'french', status: 'known', effect: 'reveal_on_draw',
    revealOnDraw: true, persistent: true,
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Fusilamientos', null, 'Revelar nada más robar; visible permanentemente',
      'Ruiz tiene efecto aun sin Alcalde; revelar nada más robar y dejar visible permanente.',
      'Ruiz tiene efecto aun sin Alcalde. Revelar nada más robar y dejar visible permanente.'),
  },
  desorden: {
    id: 'desorden', name: 'Desorden', side: 'french', status: 'known',
    phases: ['movement'], effect: 'cancel_spanish_movement_order_pending',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Desorden', 'Movimiento', null,
      'El español debe cancelar una orden propia a su elección.',
      'El español debe cancelar una orden propia a su elección.'),
  },
  paz_paz: {
    id: 'paz_paz', name: '"Paz, paz, que todo está compuesto"', side: 'french', status: 'known',
    phases: ['movement'], minTurn: 10, effect: 'cancel_spanish_movement_order',
    catalogStatus: CATALOG_STATUS.IMPLEMENTED,
    printed: printed('Paz, paz… que todo está compuesto', 'Movimiento', 'Solo turno 10',
      'El francés elige y cancela la orden de una agrupación española.',
      'Solo turno 10: el francés elige y cancela la orden de una agrupación española.'),
  },
};

/** Mazos iniciales (ids). [CONFIRMADO: 11 de cada bando] */
export const FRENCH_DECK = [
  'murat', 'ordenes_napoleon', 'artilleria', 'caballeria', 'colaboracion',
  'tropas_elite', 'fuego_cerrado', 'turba', 'fusilamientos', 'desorden', 'paz_paz',
];

export const SPANISH_DECK = [
  'jose_blas_molina', 'daoiz', 'velarde', 'jacinto_ruiz', 'alcalde_mostoles',
  'presos_carcel', 'soldados_cuarteles', 'manolas', 'tiesto_legrand',
  'ordenes_interceptadas', 'heroinas',
];

export function getCard(cardId) {
  const card = CARDS[cardId];
  if (!card) throw new Error(`Carta desconocida: ${cardId}`);
  return card;
}

/** Bonus de fuerza de un bando en un área concreta (cartas persistentes en juego).
 *  `inPlay` = ids de cartas persistentes activas de ese bando. */
export function strengthBonusFor(side, areaId, inPlay) {
  let bonus = 0;
  for (const cardId of inPlay) {
    const card = CARDS[cardId];
    if (!card || card.side !== side || !card.strengthBonus) continue;
    const { value, areas } = card.strengthBonus;
    if (!areas || areas.length === 0 || areas.includes(areaId)) bonus += value;
  }
  return bonus;
}

/** ¿La carta Artillería bloquea la entrada española a `areaId`?
 *  (francés controla simultáneamente todas las áreas de bloqueo) */
export function artilleryControlsBothBlockedAreas(state) {
  const card = CARDS.artilleria;
  return state.inPlay.french.includes('artilleria') &&
    card.blocksSpanish.every((a) => state.board[a].french > 0);
}

/** ¿Artillería bloquea una entrada/movimiento español en la ruta indicada? */
export function artilleryBlocksSpanishRoute(state, from, to) {
  if (!artilleryControlsBothBlockedAreas(state)) return false;
  const entersBlockedArea = cardBlocksArea(to);
  const crossesNineSeventeen = (from === 9 && to === 17) || (from === 17 && to === 9);
  return entersBlockedArea || crossesNineSeventeen;
}

function cardBlocksArea(areaId) {
  return CARDS.artilleria.blocksSpanish.includes(areaId);
}

/** Compatibilidad: consulta solo el bloqueo de entrada a una zona concreta. */
export function artilleryBlocksSpanish(state, areaId) {
  return artilleryControlsBothBlockedAreas(state) && cardBlocksArea(areaId);
}
