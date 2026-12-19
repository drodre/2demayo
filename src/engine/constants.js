// ============================================================
// Constantes del juego "2 de Mayo" (Dos de Mayo, Gen-X Games)
// Fuentes: REGLAS-EXTRAIDAS.md ← 2_de_Mayo_Rulebook_English.pdf
// ============================================================

export const SIDE = {
  FRENCH: 'french',
  SPANISH: 'spanish',
};

export const PHASE = {
  PREPARATION: 'preparation',
  ORDERS: 'orders',
  MOVEMENT: 'movement',
  RESOLUTION: 'resolution',
  GAME_OVER: 'game_over',
};

/** La partida dura 10 turnos. [CONFIRMADO] */
export const MAX_TURN = 10;

/** El jugador francés solo puede planificar/ejecutar movimientos
 *  de 2 grupos por turno... [CONFIRMADO] */
export const FRENCH_MAX_ORDERS = 2;

/** ...excepto los movimientos que ORIGINAN en estas áreas, que no cuentan
 *  para el límite. [CONFIRMADO] */
export const FRENCH_FREE_ORIGIN_AREAS = [14, 15, 16];

/** Zonas de acceso a Madrid. El francés gana si al final del turno 10
 *  ocupa todas con ≥1 cubo. [CONFIRMADO] */
export const GATE_AREAS = [1, 6, 16, 20];

/** Cubos reserva francesa fuera de cada puerta. [CONFIRMADO] */
export const RESERVES_PER_GATE = 5;

/** Turno a partir del cual las reservas francesas pueden entrar. [CONFIRMADO] */
export const RESERVES_ENTER_TURN = 3;

/** Condición francesa de victoria: no haber perdido 4 o más cubos.
 *  [CONFIRMADO] (modificable por cartas: Jacinto Ruiz / Alcalde de Móstoles) */
export const FRENCH_DEFEAT_THRESHOLD = 4;

/** Cubos reserves españoles (reclutamiento por cartas). [CONFIRMADO que existen] */
export const RECRUIT_RED_RESERVED = 2;
export const RECRUIT_BLUE_RESERVED = 1;

/** Despliegue inicial francés. [CONFIRMADO] */
export const FRENCH_SETUP = {
  1: 2,
  6: 2,
  10: 1,
  11: 2,
  19: 2,
};

/** Despliegue inicial español (1 cubo cada área). [CONFIRMADO] */
export const SPANISH_SETUP = [4, 8, 9, 10, 12, 15, 17, 20];

/** Otros colores/bandas: */
export const COLORS = {
  FRENCH: 'blue',
  SPANISH: 'red',
};
