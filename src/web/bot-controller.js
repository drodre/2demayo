// ============================================================
// Controlador de bots para la UI local (Hito 4).
//
// Mantiene QUÉ bandos juega un bot y ejecuta su turno sobre la LocalSession.
// Deliberadamente no toca el DOM: así la lógica se puede probar sin navegador
// y `public/app.js` solo se encarga de pintar.
//
// Garantías:
//  - El bot solo actúa sobre los bandos declarados.
//  - Se detiene ante el primer error en vez de dejarlo a medias (la sesión es
//    transaccional en Movimiento, pero no en todo).
//  - Tiene un tope de pasos para no colgar la interfaz.
//  - La información del bot no se publica: la UI muestra «Bot (Francia)», no
//    su mano ni su paquete.
// ============================================================

import { SIDE, PHASE } from '../engine/index.js';
import { smartPolicy } from '../bots/policies/smart.js';
import { scriptedPolicy } from '../bots/policies/scripted.js';
import { step } from '../bots/driver.js';

/** Políticas disponibles para la UI. */
export const BOT_PROFILES = Object.freeze({
  smart: {
    id: 'smart',
    label: 'Bot listo (simula)',
    make: ({ seed }) => smartPolicy({ seed }),
  },
  scripted: {
    id: 'scripted',
    label: 'Bot básico',
    make: ({ seed }) => scriptedPolicy({ seed }),
  },
});

export const BOT_PROFILE_IDS = Object.keys(BOT_PROFILES);

/** Máximo de acciones por invocación, para no bloquear la interfaz. */
const MAX_STEPS = 120;

/**
 * @param {object} session LocalSession
 * @param {{ seed?: number, french?: string|null, spanish?: string|null }} options
 *   `french`/`spanish` indican el perfil de bot de cada bando (null = persona).
 */
export function createBotController(session, options = {}) {
  const seed = options.seed ?? 1;
  const profiles = {
    [SIDE.FRENCH]: options.french ?? null,
    [SIDE.SPANISH]: options.spanish ?? null,
  };
  const policies = {
    [SIDE.FRENCH]: profiles[SIDE.FRENCH] ? resolvePolicy(profiles[SIDE.FRENCH], seed + 1) : null,
    [SIDE.SPANISH]: profiles[SIDE.SPANISH] ? resolvePolicy(profiles[SIDE.SPANISH], seed + 2) : null,
  };

  const controller = {
    /** Perfil declarado por bando, o null si lo juega una persona. */
    profiles: { ...profiles },
    /** ¿Este bando lo juega un bot? */
    isBot(side) {
      return Boolean(policies[side]);
    },
    /** Ambos bandos son bots. */
    bothBots() {
      return Boolean(policies[SIDE.FRENCH] && policies[SIDE.SPANISH]);
    },
    /** ¿La UI debe seguir pidiendo la confirmación física? */
    needsPhysicalAck() {
      // En partida bot vs bot se asume que la «mesa» se actualiza sola.
      return !controller.bothBots();
    },
    /**
     * Resuelve un Movimiento rechazado.
     *
     * Un bot puede aceptar la corrección bilateral por sí solo: no descubre
     * información nueva (las órdenes ya estaban reveladas) y evita dejar la
     * partida bloqueada esperando algo que no va a ocurrir. Si SOLO hay una
     * persona y los dos bandos deben aceptar, la persona sigue teniendo que
     * pedirlo desde la interfaz.
     *
     * @returns {boolean} true si la sesión reabrió Órdenes.
     */
    acceptCorrection() {
      if (!session.movementRecovery) return false;
      let changed = false;
      for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
        if (!controller.isBot(side)) continue;
        if (session.movementRecovery.requested[side]) continue;
        try {
          session.requestMovementCorrection(side);
          changed = true;
        } catch {
          return changed;
        }
        if (!session.movementRecovery) break; // ya se reabrió Órdenes
      }
      return changed;
    },
    /**
     * Ejecuta tantos pasos como pueda, alternando bandos.
     * Solo actúa por los bandos con bot.
     *
     * @returns {{steps: number, stopped: 'done'|'human'|'error'|'limit', error?: Error,
     *            actions: Array<{side: string, description: string}>}}
     */
    run() {
      const actions = [];
      let steps = 0;

      while (steps < MAX_STEPS) {
        const state = session.game.state;
        if (state.phase === PHASE.GAME_OVER) return { steps, stopped: 'done', actions };

        let progressed = false;

        for (const side of [SIDE.FRENCH, SIDE.SPANISH]) {
          const policy = policies[side];
          if (!policy) continue; // lo juega una persona

          const result = step(session, side, policy, {
            onAction: (who, _action, description) => actions.push({ side: who, description }),
          });
          if (result.error) {
            // Movimiento rechazado: si hay bots implicados, aceptan la
            // corrección bilateral por sí solos y la partida continúa.
            if (session.movementRecovery && controller.acceptCorrection()) {
              actions.push({ side, description: 'corrección bilateral de órdenes' });
              progressed = true;
              steps += 1;
              break;
            }
            return { steps, stopped: 'error', error: result.error, actions };
          }
          if (result.applied.length > 0) {
            progressed = true;
            steps += 1;
            break; // releer fase y estado antes de seguir
          }
        }

        // En bot vs bot la mesa física se considera sincronizada. Este avance
        // va ANTES del corte por «sin progreso»: tras aplicar la Resolución
        // las políticas ya no tienen acciones, pero falta pasar de turno.
        if (controller.bothBots()) {
          const s = session.game.state;
          try {
            if (s.phase === PHASE.MOVEMENT && s.movementExecuted && !session.physicalMoveAcknowledged) {
              session.acknowledgePhysicalMovement();
              progressed = true;
            } else if (s.phase === PHASE.RESOLUTION && s.resolutionApplied && !session.resolutionPhysicalAcknowledged) {
              session.acknowledgePhysicalResolution();
              progressed = true;
            } else if (s.phase === PHASE.RESOLUTION && s.resolutionApplied && session.resolutionPhysicalAcknowledged) {
              session.resolve();
              progressed = true;
            }
          } catch (error) {
            return { steps, stopped: 'error', error, actions };
          }
        }

        if (!progressed) {
          // Nadie tiene trabajo: o toca a una persona, o la fase espera algo
          // que el bot no debe hacer (corrección bilateral, sincronización).
          const humanPlays = Object.values(policies).some((p) => !p);
          return { steps, stopped: humanPlays ? 'human' : 'done', actions };
        }
      }

      return { steps, stopped: 'limit', actions };
    },
  };

  return controller;
}

function resolvePolicy(profileId, seed) {
  const profile = BOT_PROFILES[profileId];
  if (!profile) throw new Error(`Perfil de bot desconocido: ${profileId}`);
  return profile.make({ seed });
}

/** Etiqueta pública del bando: nunca revela mano ni paquete. */
export function sideLabel(side, controller) {
  const name = side === SIDE.FRENCH ? 'Francia' : 'España';
  return controller?.isBot(side) ? `${name} · Bot` : name;
}