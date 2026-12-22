#!/usr/bin/env node
// ============================================================
// Arena de bots por línea de órdenes (Hito 5).
//
// Uso:
//   npm run bots:autoplay -- --games 200
//   npm run bots:autoplay -- --games 50 --french smart --spanish scripted
//   npm run bots:autoplay -- --games 20 --profile aggressive
//
// Es el mismo banco que usan los tests (`src/bots/bench.js`), expuesto para
// medir sin escribir código. No abre red ni UI: solo juega y cuenta.
// ============================================================

import { SIDE } from '../engine/index.js';
import { arena, frenchProgressScore } from './bench.js';
import { smartPolicy } from './policies/smart.js';
import { scriptedPolicy } from './policies/scripted.js';
import { searchPolicy } from './policies/search.js';
import { PERSONALITIES } from './personalities.js';

const POLICIES = {
  scripted: (seed) => scriptedPolicy({ seed }),
  search: (seed) => searchPolicy({ seed }),
  smart: (seed, options) => smartPolicy({ seed, ...options }),
};

function parseArgs(argv) {
  const args = { games: 20, french: 'smart', spanish: 'scripted', profile: null, seed: 1 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--games') args.games = Number(argv[++i]);
    else if (arg === '--french') args.french = argv[++i];
    else if (arg === '--spanish') args.spanish = argv[++i];
    else if (arg === '--profile') args.profile = argv[++i];
    else if (arg === '--seed') args.seed = Number(argv[++i]);
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  console.log(`Uso: npm run bots:autoplay -- [opciones]

  --games N       partidas a jugar (por defecto 20)
  --french P      política de Francia: ${Object.keys(POLICIES).join(', ')} (por defecto smart)
  --spanish P     política de España  (por defecto scripted)
  --profile N     personalidad de los pesos: ${Object.keys(PERSONALITIES).join(', ')}
  --seed N        semilla base (por defecto 1)`);
  process.exit(0);
}

if (!Number.isInteger(args.games) || args.games < 1) {
  console.error(`--games debe ser un entero ≥ 1 (recibido: ${args.games})`);
  process.exit(1);
}
for (const key of ['french', 'spanish']) {
  if (!POLICIES[args[key]]) {
    console.error(`Política desconocida para --${key}: ${args[key]} (usa: ${Object.keys(POLICIES).join(', ')})`);
    process.exit(1);
  }
}
if (args.profile && !PERSONALITIES[args.profile]) {
  console.error(`Personalidad desconocida: ${args.profile} (usa: ${Object.keys(PERSONALITIES).join(', ')})`);
  process.exit(1);
}

const options = args.profile ? { weights: PERSONALITIES[args.profile].weights } : {};
const make = (id) => (seed) => POLICIES[id](seed, options);

const started = Date.now();
const report = arena({
  french: make(args.french),
  spanish: make(args.spanish),
  games: args.games,
});

const pct = (n) => `${((n / report.games) * 100).toFixed(0)}%`;
console.log(`\n${report.games} partidas · Francia=${args.french}${args.profile ? ` (${args.profile})` : ''} · España=${args.spanish}`);
console.log(`  victorias  Francia ${report.wins.french} (${pct(report.wins.french)}) · España ${report.wins.spanish} (${pct(report.wins.spanish)})`);
console.log(`  medias     españoles eliminados ${report.spanishEliminated.toFixed(1)} · vivos ${report.spanishLeft.toFixed(1)} · puertas ${report.gatesHeld.toFixed(1)} · bajas FR ${report.frenchEliminated.toFixed(1)}`);
console.log(`  progreso FR ${frenchProgressScore(report).toFixed(0)} · errores ${report.errors.length} · ${Date.now() - started} ms`);

if (report.errors.length > 0) {
  console.error('\nErrores:');
  for (const error of report.errors.slice(0, 5)) console.error(`  semilla ${error.seed}: ${error.message}`);
  process.exit(1);
}