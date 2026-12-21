// ============================================================
// Bots — punto de entrada.
//
// Hito 0: contrato, frontera de privacidad y driver. Las políticas
// heurísticas llegan en los hitos 1–3 (ver BOTS-PLAN.md).
//
// Dependencias permitidas: `src/engine` y `src/web/game-session`. Este módulo
// nunca se importa desde el motor ni desde la sesión.
// ============================================================

export { ACTION, action, describeAction, isPolicy } from './actions.js';
export { observe, handCards, MOVEMENT_STATE, MOVEMENT_UNCERTAIN, RESOLUTION_STATE } from './observation.js';
export {
  assertFair, assertOwnHandOnly, auditSession, guarded, PrivacyViolation,
} from './fairness.js';
export { applyAction, applyDecision, step, createRunner } from './driver.js';
export { manualPolicy, firstLegalPolicy } from './policies/reference.js';
export { scriptedPolicy, decisionSeed } from './policies/scripted.js';
export { playGame, playTurn } from './autoplay.js';
export { searchPolicy } from './policies/search.js';
export { planOrders } from './planner.js';
export {
  score, DEFAULT_WEIGHTS, estimateCasualties, estimateStrength, frenchWins,
  frenchReach, cardValue,
} from './evaluator.js';
export { candidateOrders, candidatePackages, packageToOrders } from './legal-moves.js';
export { adaptiveLimit, DEFAULT_BUDGET_MS } from './planner.js';
export { progressSnapshot, deltaScore, DELTA_WEIGHTS } from './evaluator.js';
export { arena, playOne, frenchProgressScore } from './bench.js';
export { smartPolicy } from './policies/smart.js';
export { playableCards, movementCardActions, resolutionCardActions } from './cards.js';
export { candidateAllocations, planAllocations } from './allocations.js';
export {
  forkGame, simulatePackage, simulateResolution, defaultAllocations,
  spanishMovableFrom, frenchGates, totals,
} from './forecast.js';