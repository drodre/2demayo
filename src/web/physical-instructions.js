export function physicalInstructions(log, turn, phase) {
  return log.filter((entry) => entry.turn === turn && entry.phase === phase);
}
