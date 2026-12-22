# Plan de implementación — Bots para ambos bandos

Estado: **borrador de planificación**. No modifica motor, sesión ni UI.
Base: `src/engine/` (motor), `src/web/game-session.js` (coordinador), `public/app.js`
(hot-seat), `DEVELOPMENT.md` §3 (hipótesis), `progreso.md` (deuda).
Evidencia ejecutada para este plan: `npm test` → **203/203 `pass`** (203 tests, 26 suites);
`executeMovement()` ≈ **200 µs**; `structuredClone(game.state)` ≈ **22 µs**, `JSON` ≈ **5 µs**.

Objetivo: que un bot pueda ocupar **cualquiera de los dos bandos** (o ambos) en la partida
local, respetando la privacidad visual del hot-seat y sin inventar resolución de reglas.

---

## 0. Idea central del plan

El bot **no es un jugador privilegiado**. Debe ser un *cliente más* del motor:

- **Decide** desde un `Observation` construido **solo** con lo que la partida le permite ver:
  mesa pública + su `privateModel(bando)` + las órdenes ya reveladas. Nunca `game.state`
  completo si contiene información secreta del rival.
- **Actúa** llamando a la misma API de `LocalSession` (o al `Game` con los mismos argumentos)
  que una persona: `addDraft`, `confirm`, `commitFrenchAllocations`, `playCard`, ….
- **Falla en silencio y controlado**: si una acción lanza, se reintenta con la siguiente
  candidata; nunca deja estado a medias (el motor ya es transaccional en Movimiento).

Esto hace que el bot sea a la vez **jugador**, **verificador de reglas** (si el bot no
encuentra jugada legal, hay un bug o una regla oculta) y **banco de pruebas** para la UI.

---

## 1. Arquitectura propuesta

```
src/bots/
├── index.js               # reexporta
├── observation.js         # mesa pública → Observation (sin fugas)
├── fairness.js            # contrato de privacidad del bot (§3)
├── legal-moves.js         # API del motor → lista de acciones tipadas (§4)
├── evaluator.js           # heurística por bando → valor escalar (§5)
├── planner.js             # búsqueda 1 paso / 2 pasos con poda (§6)
├── policies/
│   ├── spanish.js         # perfil España (§5.1)
│   ├── french.js          # perfil Francia (§5.2)
│   ├── scripted.js        # bot determinista para tests y regresiones
│   └── common.js          # utilidades (iniciativa, riesgo, lecturas)
├── rng.js                 # PRNG propio del bot (semilla independiente del motor)
├── driver.js              # orquestador de turno por fase (§7)
└── personalities.js       # agresivo / prudente / coleccionista, versiones
```

**Regla de oro:** `src/bots/` solo importa de `src/engine/index.js` y de
`src/web/game-session.js`. Nada al revés. La UI importa `driver.js`.

---

## 2. Modelo de la decisión (qué decide un bot y cuándo)

Secuencia real del motor (`Game`), con los puntos de decisión:

| # | Fase | Decisión | Fuente |
|---|------|----------|--------|
| 1 | Preparación T1 | Francia elige `artilleria` o `murat` (`setupStartingCards`) | `privateModel.fr`, `startingCardChoice` |
| 2 | Preparación | Robar / denegar robo rival (`draw`, `denyDraw`) | `canDenyDraw`, `preparationDrawn` |
| 3 | Preparación | Jugar cartas inmediatas (`colaboracion`, `turba`) — obligatorio | `pendingImmediate` |
| 4 | Preparación | Pedir reclutamiento (`velarde`, `soldados_cuarteles`) | mano |
| 5 | Órdenes | Escribir paquete (`addOrder`) o pasar (`pass`) | `addDraft` |
| 6 | Movimiento | Jugar carta tras revelar (`murat`, `caballeria`, `tiesto`, cancelaciones, `presos`) | `playCard` con `orderId` |
| 7 | Movimiento | Resolver decisión pendiente propia (`chooseTiestoLegrandGroup`, `chooseDisorderOrder`) | `pendingDecision` |
| 8 | Movimiento | Asignar cubos por orden (`commitFrenchAllocations`) | `allocations` |
| 9 | Movimiento | Confirmar ventana (`confirmMovement`) | `movementConfirmed` |
| 10 | Resolución | Jugar cartas de Resolución (`daoiz`, `tropas_elite`, `jose_blas`, `fuego_cerrado`) | mano + `board` |
| 11 | Resolución | `activateSpanishVictory` (Ruiz + Alcalde / Fusilamientos) | mano + `inPlay` |
| 12 | — | Confirmar sincronización física | `acknowledge*` |

Un bot **no** decide: nada físico, ni correcciones bilaterales (`requestMovementCorrection`
es de la política de la mesa, no del bot).

---

## 3. Contrato de privacidad (`fairness.js`)

El hot-seat ya protege `privateModel` (`mano`, `ownDraft`, `revealedOrders` solo tras
revelar). El bot debe respetar la misma frontera:

1. `Observation` **no incluye** manos rivales ni borradores rivales antes de revelar.
2. `Observation.decks` no se expone: el orden del mazo es secreto. Solo se usan
   **probabilidades** derivadas del número restante de cartas (conteo de 11+11
   cartas conocidas) o una **distribución uniforme** sobre las no vistas.
3. Las cartas reveladas al robar (`fusilamientos`) y en juego (`inPlay`) **sí** son públicas.
4. El bot **no** lee `game.log` más allá de `getPublicLog()`; el log privado contiene
   identidades de cartas ("Francia conserva Artillería").

Implementación:
```js
// fairness.js
export function assertFair(observation, side) { /* no rival hand/deck/draft keys */ }
export function publicView(game) { /* tablero, fase, turno, inPlay, discards, log público */ }
export function privateView(session, side) { /* session.privateModel(side) */ }
```
`assertFair` se ejecuta en cada decisión en modo test (`BOT_ASSERT=1`). Esto se convierte
en un **test de privacidad** permanente y además audita el propio `privateModel`.

---

## 4. Acciones legales (`legal-moves.js`)

Sin enumerar todo el espacio de partidas, se enumeran **acciones legales tipadas** y
el motor las valida (`addOrder` ya rechaza estáticamente inválidas; `playCard` valida
objetivo antes de consumir). Estrategia por fase:

### 4.1 Órdenes

- **España**: por cada grupo español en `a` con `board[a].spanish>0`, por cada vecino `b`
  en `ADJACENCY[a]` → `order(a,b)`. Con `turbaActive`, también pares `(a,b1).cubes +
  (a,b2).cubes` con suma ≤ grupo. Filtrar previamente con las restricciones conocidas:
  - salida de zona contestada dejando la mitad (`Math.ceil(grupo/2)` queda);
  - Molina activo → salida completa;
  - Artillería: entradas a 15/16 y 9↔17 (`artilleryBlocksSpanishRoute`).
  El motor decide al ejecutar; el bot no replica la regla, la **filtra para no
  candidatar paquetes que se cancelarían** (§6.3).
- **Francia**: por cada grupo francés en `a` **no contestado**, por vecino `b` →
  `order(a,b)`; más `enterOrder(g)` por `g` de `STATE.reserves.gates` con turno ≥ 3.
  - Límite `FRENCH_MAX_ORDERS=2`, salvo orígenes `14/15/16` (`FRENCH_FREE_ORIGIN_AREAS`).
  - Órdenes condicionadas `{conditionedOn:'murat'|'caballeria'}` solo si la carta está
    en mano **y** se planea jugarla (no gastar Murat por una orden marginal).
  - `cavalryOrder(from, via, to)` solo con `via ∈ {14,15,16}` y dos adyacencias.

Enumeración: para España ≈ 38 pares base (calculado sobre el despliegue inicial),
pares de órdenes ≈ 700 sin Turba; con Turba ×2. Para Francia ≤ 2 órdenes sobre ~20
orígenes válidos ≈ unos cientos. **Cabe en 1 paso de búsqueda** con poda (§6).

### 4.2 Cartas

`legal-moves.js` produce cartas como `{cardId, target}` y deja la validación al motor:
una jugada inválida **no consume carta** (diseño existente). Objetivos candidatos:

| Carta | Candidatos (bot) |
|---|---|
| Presos | cada orden española a 15/16 con grupo ≤ 2; `omitResolution` si en 15/16 hay contienda |
| Manolas | solo si hay `enterOrder(20)` revelada |
| Órdenes interceptadas | cada orden francesa no-entrada (`orderId`) |
| Heroínas | la orden española menos valiosa |
| Tiesto | (elección de Francia) el grupo con más cubos que cumpla grupo−1 |
| Desorden | (elección de España) la orden menos valiosa |
| Murat | solo si nº orígenes distintos ≤ 5 y ≥ 3 órdenes |
| Caballería | la `C` con mejor proyección (grupo 1–3, `via` libre) |
| Órdenes de Napoleón | área que refuerza puerta o desequilibra una contienda |
| Daoiz | zonas 2/3/4 con grupo español y contienda |
| Tropas de élite | la zona contestada donde +1 cambia el `floor(fuerte/débil)` |
| Fuego Cerrado | la zona contestada donde la 2ª pasada elimina más franceses/menos españoles |
| Molina | grupo ≤ 2 amenazado por bajas ≥ 1 |
| Velarde / Soldados | 2/3/4 con españoles / área de presión, reserva roja > 0 |
| Ruiz | `activateSpanishVictory(['jacinto_ruiz','alcalde_mostoles'])` o `['jacinto_ruiz']` si Fusilamientos |

---

## 5. Evaluador (`evaluator.js`)

Una función `score(observation, side) → number` (positivo = bueno para `side`) usada para
ranquear acciones. Componentes **explicables** y versionados:

1. **Victoria inmediata** (dominante):
   - España: Ruiz activable ya → `+∞`; umbral alcanzable (`eliminated.french` a 1 de
     `victoryThreshold`) → bonus grande.
   - Francia: en turno 10 con `GATE_AREAS` ocupadas y `eliminated.french < threshold`,
     o camino garantizado a ello.
2. **Condición francesa**: `-w1 · max(0, eliminated.french - (threshold - 1))` +
   `-w2 · (10 - turno) · (1 - puertasOcupadas/4)` (penaliza tiempo).
3. **Condición española**: `+w3 · (victoryThreshold - eliminated.french)` +
   `+w4 · (supervivencia española: min(cubos por área)/total)`.
4. **Control de puertas**: `+w5 · Σ puertas francesas ocupadas` (Francia +, España −),
   con peso mayor en los turnos 8–10.
5. **Contiendas**: `Σ floor(fuerte/débil)` proyectado por zona, ponderado por cubos en
   juego y por la **iniciativa** (quien manda en empates de swap).
6. **Tempo**: cubos franceses que pueden salir a 14/15/16 el turno siguiente; reservas
   de puertas restantes (`reserves.gates`), reservas rojas/azul.
7. **Cartas**: valor de mano (heurística por carta) − penalización por carta que caduca
   (Presos ≤ T8, Soldados ≤ T6, Paz turno 10).
8. **Riesgo de Molina/Presos**: si el rival tiene cartas posibles no reveladas,
   multiplicar el valor de una contienda por un factor de descuento (solo probabilidad,
   nunca certeza).

Los pesos viven en `personalities.js` (`aggressive`, `balanced`, `defensive`) para
permitir **A/B tests** sin tocar evaluador. Cada peso con comentario de justificación de
reglamento (`REGLAS-EXTRAIDAS.md`, `DEVELOPMENT.md` §3).

> Cautela sobre `floor(fuerte/débil)`: es una **hipótesis** (`DEVELOPMENT.md` §3.4). El
> evaluador la usa como estimación; si se confirma otra fórmula, se cambia en un solo
> sitio y los tests de `rules.test.js` ya la cubren.

---

## 6. Planificador

### 6.1 Política de búsqueda incremental (para no reescribir el motor)

| Fase | Método | Justificación |
|---|---|---|
| Preparación | Enumerar y puntuar (sin simular) | coste despreciable |
| Órdenes | **1 paso**: puntuar el estado *después* del paquete propio, asumiendo respuesta rival por heurística de amenaza (§6.2) | 700 candidatos × evaluador barato |
| Movimiento | Simular con **una copia** del `Game` (o `Game.fromJSON(clone(game.state))`) y `executeMovement()`; clasificar por resultado | 200 µs/ejecución → 100 simulaciones ≈ 20 ms |
| Resolución | Para cada carta: simular `startResolution → playCard → resolve({deferAdvance:true})` en copia y leer bajas | idem |
| Asignación francesa | Rejilla de reparto (solo si hay ≥ 2 órdenes e interacción por swap) | coste lineal |

`simulate(state, actions)` = `Game.fromJSON(JSON.parse(JSON.stringify(state)))` +
replay. **Nunca** se muta el `Game` real hasta decidir; y cuando se decide, se llama a la
API de `LocalSession` de forma normal.

### 6.2 Modelo del rival (lectura, no fuga)

- Distribución uniforme sobre las cartas rivales no vistas, ponderada por:
  fase, `inPlay` pública, cartas descartadas, turno (caducidades).
- Para Movimiento, la **peor respuesta** de un conjunto reducido de órdenes rivales
  plausibles (top-N por su propia heurística) → minimax de profundidad 1, no árbol
  completo.
- **Semilla**: `RandomSeed(game.seed, turno, fase, side)` con PRNG propio; así un bot
  es reproducible y los tests no dependen de `Math.random`.

### 6.3 Poda y seguridad

1. Enumerar solo candidatos que el motor aceptaría (`addOrder` / `playCard` en try/catch
   sobre una copia o validación previa).
2. Descartar paquetes cuya ejecución **cancelaría** (patrón específico
   `«se CANCELA el paquete»` en `executeMovement`), salvo exploración preliminar y
   penalización fuerte: un paquete cancelado es catastrófico para España.
3. Top-K por heurística rápida, simulación completa solo de Top-K (p.ej. K=8 en Movimiento,
   K=12 en Órdenes).
4. Presupuesto de tiempo por fase (`BOT_BUDGET_MS`, por defecto 50 ms) con fallback a la
   mejor heurística sin simular. Hoy sobra: 1 s = ~5.000 `executeMovement`.

---

## 7. Driver (`driver.js`)

`driver.js` decide **sustituto de persona** en el hot-seat sin tocar `LocalSession`:

```js
drive(session, { french: policyA, spanish: policyB }, { step }) 
```

- Se llama tras cada acción humana: para el bando automático, avanza **todos** los pasos
  de la fase actual (robar, jugar obligatorias, confirmar), hasta que la fase vuelve a
  requerir a la persona o llega a `movementRevealed`.
- Salta las confirmaciones **físicas** salvo que el bot esté declarado como "mesa
  automática" (modo `physics: 'simulated'`), en cuyo caso pulsa
  `acknowledgePhysicalMovement/Resolution` tras aplicar cambios — este es el modo
  **autoplay completo** para tests de regresión, sin UI.
- Al ser determinista y respetar el orden `Francia → España` (o configurable), dos bots
  pueden jugar 10.000 partidas sin UI (banco de pruebas de `§9`).

En UI (`public/app.js`) nuevo selector `bots: {french|spanish: null|policyId}` en la
pantalla de elección. Como el relevo es secuencial, el bot se ejecuta **al cambiar de
lado** y, si ambos son bots, tras cada `render`. La vista neutral de pase se sustituye
por "Bot jugando…" sin exponer la mano rival.

---

## 8. Plan por hitos (con criterios de aceptación)

### Hito 0 — Esqueleto y contrato (1 día)
- Crear `src/bots/` con `observation.js`, `fairness.js`, `policy interface`.
- `policy.decide(obs) → action[]` (lista de llamadas semánticas, no código).
- Tipos: `{type:'addDraft'|'confirm'|'pass'|'playCard'|'allocate'|'ack'|'choosePending', …}`.
- **Aceptación:** test de privacidad (`assertFair`) verde; importar `src/bots` no altera
  `npm test` (203/203) y no añade dependencias.

### Hito 1 — Bot "scripted" determinista (1 día)
- `policies/scripted.js`: políticas conservadoras ya acordadas para cada bando (ej.
  Francia: una entrada por reservas + una salida a 14/15; España: salida desde 10 con Molina,
  defensa de 12/15). Sirve de **oráculo** para los siguientes.
- **Aceptación:** el runner `autoplay` juega 50 partidas completas 100 % sin excepciones
  inesperadas; resultado reproducible por semilla.

### Hito 2 — Órdenes con heurística (2–3 días)
- `evaluator.js` v1 + `legal-moves.js` de órdenes (ambos bandos, incluida Turba).
- Top-K y poda de cancelaciones.
- **Aceptación:** frente a `scripted`, el bot heurístico gana ≥ 65 % en 200 partidas
  (tasa medida con `autoplay`); ningún paquete propio se cancela por descuido.

### Hito 3 — Movimiento and Resolución (2–3 días)
- Simulador de estado (`Game.fromJSON`), clasificador de swaps, bonus e iniciativa.
- Asignación francesa; jugadas de cartas; decisiones pendientes.
- **Aceptación:** en `autoplay` no hay `executeMovement` que lance por asignación
  inválida; cartas de Resolución jugadas solo cuando cambian el resultado
  (última pasada de la prueba no reduce bajas cuando el resultado es idéntico).

### Hito 4 — Integración web (1–2 días)
- `driver.js` en `LocalSession`/`app.js`; selector de bots; etiqueta pública
  "Bot (Francia)" sin filtrar mano.
- **Aceptación:** partida humana vs. bot completa desde la UI; bot vs. bot en modo local;
  `test/web-session.test.js` sigue en verde + nuevos tests del driver.

### Hito 5 — Endurecimiento y documentación (1 día)
- Regresión de privacidad; presupuesto de tiempo; semilla; `personalities`.
- `README`/`DEVELOPMENT.md` con sección de bots y `npm run bots:autoplay -- --games 200`.

---

## 9. Pruebas

1. **`test/bots-privacy.test.js`**: `assertFair` en observaciones de ambos bandos,
   en todas las fases; además verifica que `privateModel` no filtra datos nuevos.
2. **`test/bots-legal.test.js`**: cada acción propuesta por `legal-moves` es aceptada por
   el motor para el bando correspondiente (cobertura de las cartas del catálogo), y
   las ilegales que el bot descarta **sí** lanzan en el motor (anti-deriva de reglas).
3. **`test/bots-autoplay.test.js`**: N partidas por semilla; invariantes:
   sin excepciones, `movimientoExecuted` coherente, sin cubos negativos, `winner ∈ {null,
   french, spanish}`, determinismo por semilla.
4. **`test/bots-regression.test.js`**: partidas de referencia fijas (semilla 1..20) con
   hash del resultado; detecta cambios de comportamiento en el evaluador.
5. **Métricas `npm run bots:arena`**: win-rate cruzado entre políticas y contra
   `scripted`; tabla en `progreso.md`.

Nota: ningún test existente del motor debe cambiar de resultado. Los bots **solo
consumen** API pública.

---

## 10. Riesgos, dependencias y deuda

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Fuga de información por `Observation` / `log` | Rompe el juego | `assertFair` en CI + `getPublicLog` únicamente |
| Paquete español cancelado al ejecutar | Catastrófico | Poda §6.3.2 y penalización fuerte |
| `Game.fromJSON` rechaza estados ambiguos (`DEVELOPMENT.md` §7) | Simulador falla en estados intermedios | Simular desde estado **clonado antes** de acciones; usar `structuredClone(state)` + `Game.fromJSON` solo en preparación |
| **Asignación vs. cartas de Movimiento**: `commitFrenchAllocations` **sobrescribe** `allocations`; jugar `ordenes_napoleon` **después** del commit es aceptado por el motor y puede dejar la asignación obsoleta (el ejecutor luego falla) | El bot podría crear estados "manuales" que la UI nunca produce | El bot **siempre** ordena: cartas → asignación → confirmar → ejecutar (solo esa secuencia). Y en `§11` se registra como deuda del motor: invalidar `allocations` al mutar el tablero en fase Movimiento |
| `Tropas de élite` acepta zonas **sin contienda** (verificado) | El bot malgasta la carta y la UI permite un objetivo inútil | No es bug del bot: documentar en `§11`; el evaluador no la candidatará sin contienda |
| Fórmula de bajas `floor()` no confirmada | Evaluador calibrado sobre hipótesis | Pesos conservadores; una prueba con `rules.test.js` fija la fórmula |
| Coste de simulación | UI lenta en móvil | Presupuesto `BOT_BUDGET_MS`, K reducido por defecto (K=6) |

---

## 11. Hallazgos del motor que el bot destapa (no corregir en este plan)

Observados en la exploración; **no** forman parte de la implementación de bots, pero
deben registrarse como deuda porque el bot los va a tocar:

1. `commitFrenchAllocations` sustituye la lista; **no** invalida la asignación si luego
   cambia el tablero (p.ej. `ordenes_napoleon` posterior). Secuencia afectada: solo
   clientes no-UI, porque la UI fija el orden.
2. **`movementExecuted` no es observable** (detectado en el Hito 0). Ni `publicModel()`
   ni `privateModel(side)` lo publican, y un Movimiento sin movimientos no deja entrada
   pública. Resultado: «Movimiento abierto» y «Movimiento ya ejecutado» son **estados
   públicos idénticos** que solo el motor distingue (`commitFrenchAllocations` los
   rechaza/acepta). La observación declara `movement.state =
   'awaiting_cards_or_executed'` y `movement.executed = null` en ese tramo; el driver
   debe tolerar el reintento. *Recomendación:* publicar `movementExecuted` y
   `resolutionApplied` en `publicModel()` (son hechos de mesa, sin información oculta),
   lo que además elimina la inferencia de `RESOLUTION_STATE`.
3. `ordenes_interceptadas` / cancelaciones: el bot necesita el `orderId` posterior a
   `startMovement()`; está bien, solo se documenta.
4. `tropas_elite` sin contienda es legal; `fuego_cerrado` sin contienda no. Asimetría
   verificada que el evaluador debe conocer.
5. Fuera de alcance: la fórmula de bajas sigue marcada como hipótesis.

---

## 13. Estado del Hito 0 (implementado)

Entregado en la rama `feat/bots` (sin tocar `src/engine/`, `src/web/` ni `package.json`):

| Fichero | Contenido |
|---|---|
| `src/bots/actions.js` | Catálogo `ACTION`, constructor validado `action()`, `describeAction()`, `isPolicy()` |
| `src/bots/observation.js` | `observe(session, side)`, estados `MOVEMENT_STATE` / `MOVEMENT_UNCERTAIN` / `RESOLUTION_STATE`, `handCards()` |
| `src/bots/fairness.js` | `assertFair()`, `auditSession()`, `guarded()`, `PrivacyViolation`, `assertOwnHandOnly()` |
| `src/bots/driver.js` | `applyAction()`, `applyDecision()`, `step()`, `createRunner()` |
| `src/bots/policies/reference.js` | `manualPolicy()`, `firstLegalPolicy()` (oráculos de test) |
| `src/bots/index.js` | Reexportaciones |
| `test/bots-privacy.test.js` | 28 pruebas: privacidad, auditoría de modelos, acciones y driver |

Verificación: `npm test` → **230 pruebas, 230 pasan** (203 previas intactas + 27 nuevas).

Decisiones tomadas en el Hito 0:

- **La observación no lee `game.state`** salvo `inPlay` y `getPublicLog()`, ambos públicos.
- **`movementExecuted`/`resolutionApplied` no se inventan**: se deducen de la
  sincronización física confirmada y, cuando es imposible, se declara la ambigüedad
  (`§11.2`).
- **`applyDecision` se detiene en el primer error** y lo devuelve, en vez de lanzar:
  base para el reintento con candidatas del Hito 1.
- **Precedencia de fases**: la política de referencia no confirma Movimiento en estado
  ambiguo (provocaría el rechazo atómico de la sesión).

Fuera del Hito 0 (pendiente): evaluación heurística, enumeración de órdenes, simulación,
modelo del rival, integración en `public/app.js`.

---

## 14. Estado del Hito 1 (implementado)

Bot `scripted` determinista + arnés autoplay. Rama `feat/bots`.

| Fichero | Contenido |
|---|---|
| `src/bots/forecast.js` | `forkGame()` (`Game.fromJSON` + estado del RNG), `simulatePackage()` (ejecuta el motor sobre una copia), `simulateResolution()`, `defaultAllocations()`, `spanishMovableFrom()`, `frenchGates()`, `totals()` |
| `src/bots/policies/scripted.js` | `scriptedPolicy({seed})`: Preparación (carta inicial, inmediatas, reclutamiento, robo/denegación), Órdenes (ambos bandos, respetando cupo francés y no-división española), Movimiento (asignación + confirmación, Tiesto/Desorden), Resolución (cartas con objetivo y confirmación). Con `veto()` por turno |
| `src/bots/autoplay.js` | `playTurn()` y `playGame()`: recorren la secuencia real de `LocalSession` (revelar → asignar → ejecutar → sincronización física → Resolución → avance), con recuperación bilateral ante un Movimiento rechazado |
| `test/bots-scripted.test.js` | 19 pruebas: previsión, determinismo, cupo francés, no-división española, vetos, partidas completas e invariantes |

Verificación: `npm test` → **249 pruebas, 249 pasan**. 60 partidas completas en ~1,45 s
(~24 ms/partida), 0 errores, 100 % deterministas por semilla; 30/30 sin cubos ni reservas
negativas y todas terminan en `game_over`.

### Qué aprendió el arnés (valor del oráculo)

1. **La sesión no sabe añadir una orden de entrada de reservas**: `addDraft()` hace
   `Number(from)`, así que `from: null` se convierte en `0` y el motor la rechaza.
   La UI (`public/app.js`) **sí** ofrece entradas, por lo que el camino web no está
   cubierto por esa API. El driver las construye con `enterOrder()` replicando la
   validación, sin tocar `src/web/`. *Deuda: `addDraft` debería aceptar entradas o
   exponer `addEnterDraft`.*
2. **El paquete francés se cancela entero** si España contesta un origen durante el
   Movimiento. El arnés lo trata como decisión de mesa: recuperación bilateral, veto de
   la orden culpable (y de las demás, porque la cancelación es atómica) y reconstrucción
   del paquete. Sin ese tratamiento, el bot entra en un bucle determinista de rechazos.
3. **Las reservas de puerta son públicas** (cubos fuera del tablero) y faltaban en la
   observación; ahora `gates[].frenchReserves` las expone. La reserva de reclutamiento
   (roja/azul) sigue siendo privada.
4. **`scripted` es demasiado pasivo como Francia**: 0/60 victorias. Domina el tablero
   (hasta 16 cubos y 4/4 puertas) pero no elimina a los últimos españoles antes del
   turno 10, porque España recluta. Es exactamente lo que el Hito 2 debe resolver con
   búsqueda y evaluador: el oráculo ya marca el listón a batir.

### Decisiones tomadas

- **La previsión usa el motor real** (`Game.fromJSON` sobre una copia), nunca reglas
  duplicadas: una corrección del reglamento llega gratis al bot.
- **`decide()` normaliza la lista vacía a `null`** para que el driver distinga «no
  actúo» de una decisión sin acciones.
- **La política es incremental**: usa `ownDraft` para no repetir orígenes; `pass` solo
  cuando el borrador está vacío (nunca pisa órdenes ya escritas).
- **`guarded()`** audita cada observación antes de decidir, también en autoplay.

---

## 12. Recomendación de arranque

Empezar por **Hito 0 + Hito 1** (`fairness` + `scripted`) antes de cualquier heurística:
son baratos, fijan el contrato de privacidad y dan un **oráculo** contra el que medir todo
lo demás. Después, un bot por bando en este orden: **España primero** (parte con menos
información oculta: no divide, y su paquete es único por grupo), y Francia después
(asignación + entradas + condicionales).

Sin autorización explícita no se escribe código en `src/`; este documento solo planifica.

---

## 15. Estado del Hito 2 (implementado, con resultado negativo medido)

Rama `feat/bots-h2`. Infraestructura de búsqueda completa y medida.

| Fichero | Contenido |
|---|---|
| `src/bots/evaluator.js` | `score(observation, weights)`, `DEFAULT_WEIGHTS` justificados, `estimateStrength()`, `estimateCasualties()`, `frenchWins()`, `frenchReach()`, `cardValue()` |
| `src/bots/legal-moves.js` | `candidateOrders()` (filtra salidas de zona contestada, no-división española, bloqueo de Artillería, cupo francés) y `candidatePackages()` (Top-K sin repetir origen/destino) |
| `src/bots/planner.js` | `planOrders()`: enumera → simula con el MOTOR real → puntúa → elige; penaliza fuerte los paquetes cancelados |
| `src/bots/policies/search.js` | `searchPolicy()`: búsqueda en Órdenes, delega en `scripted` para el resto |
| `test/bots-search.test.js` | 23 pruebas del evaluador, la enumeración, el planificador y la política |

Verificación: `npm test` → **272 pruebas, 272 pasan** (249 previas intactas + 23 nuevas).

### Resultado medido (20 partidas por configuración)

| Métrica (Francia con cada política) | `scripted` | `search` |
|---|---|---|
| Españoles eliminados | **85** | 79 |
| Bajas francesas sufridas | 0 | 13 |
| Españoles vivos al final | **84** | 90 |
| Puertas controladas | **80** | 79 |
| Veces que «pasa» en Órdenes | **1** | 8 |
| Victorias francesas | 0/20 | 0/20 |

**Conclusión honesta: `search` NO supera a `scripted` con estos pesos.** Juega
ligeramente peor y pasa demasiadas veces. El planificador y el evaluador son
correctos (lo demuestran 23 pruebas), pero el modelo de 1 paso con estos pesos no
aporta ventaja en este juego.

### Causa raíz identificada

1. **El evaluador puntúa el estado, no el progreso.** Casi ningún movimiento
   mejora el estado *inmediato*: mover cubos a una zona propia no cambia ninguna
   condición de victoria hasta que se resuelve. Resultado: `pass` gana por defecto
   (8 veces contra 1 de `scripted`).
2. **`frenchReach` y `contactPressure` no compensan**: mover aleja cubos de un
   frente y acerca a otro, con saldo ~0.
3. **El bando español está estructuralmente favorecido** en esta implementación:
   recluta (Velarde, Soldados) y Francia solo puede eliminar por Resolución.

### Bugs reales encontrados y corregidos en el proceso

- `guarded()` **descartaba el contexto** y `searchPolicy` nunca recibía la
  sesión: delegaba siempre en `scripted` sin que se notara. Corregido en
  `fairness.js`.
- `candidateOrders()` generaba **varias órdenes españolas desde el mismo
  origen** (una por destino); el motor las rechaza. Ahora se conserva solo el
  mejor destino por origen.
- El evaluador **no tenía término de bajas españolas**, pese a que la condición
  francesa es «cero cubos españoles».
- Verificado contra el motor que la **inmunidad de Artillería protege los cubos
  franceses**, no los españoles (tres hipótesis erróneas de test descartadas
  comparando con `resolve()` real).

### Qué haría falta para que la búsqueda gane

1. **Evaluar el DELTA**, no el estado: recompensar la variación de la
   probabilidad de victoria francesa (p. ej. `Δ(cubos españoles vivos)` y
   `Δ(puertas)`), no el valor absoluto.
2. **Búsqueda de 2 pasos** (mi movimiento → respuesta rival más probable) para
   no pasar cuando el rival capitaliza.
3. **Presupuesto por fase** y `limit` adaptativo; hoy `considered` cae a 3 en
   posiciones con pocos candidatos.
4. Recalibrar `spanishCubeEliminatedValue` frente a `estimateCasualties`, que
   solo estima una pasada de Resolución.

Estas cuatro líneas son el trabajo del **Hito 2b**, no un ajuste cosmético: sin
el delta y sin profundidad 2, la búsqueda seguirá por detrás de la heurística
manual.

---

## 16. Estado del Hito 2b (implementado, mejora no demostrada)

Rama `feat/bots-h2b`. Se añaden las cuatro piezas previstas en §15 y se
**mide** su efecto con un banco reproducible.

| Fichero | Añadido en 2b |
|---|---|
| `src/bots/evaluator.js` | `progressSnapshot()`, `deltaScore()`, `DELTA_WEIGHTS` |
| `src/bots/planner.js` | Evaluación por delta, profundidad 2, `adaptiveLimit()`, presupuesto `budgetMs` |
| `src/bots/bench.js` | **Nuevo**: banco reproducible (`playOne`, `arena`, `frenchProgressScore`) |
| `src/bots/policies/search.js` | Propaga `depth`, `weights` y `budgetMs` |
| `test/bots-delta.test.js` | 20 pruebas: delta, NaN, planificador 2b, banco y `search` |

Verificación: `npm test` → **292 pruebas, 292 pasan** (272 previas + 20 nuevas).

### Medición (Francia con cada política, 20 partidas, semillas fijas)

| Política | Victorias FR | Españoles eliminados | Españoles vivos | Puertas | Bajas FR | `frenchProgressScore` |
|---|---|---|---|---|---|---|
| `scripted` | 0 | 4,3 | 4,2 | 4,0 | 0,0 | **33** |
| `search` (Hito 2) | 0 | 4,0 | 4,5 | 4,0 | 0,7 | 25 |
| `search` (2b: delta + prof. 2) | 0 | 4,3 | 4,2 | 4,0 | 0,0 | **33** |
| `scripted` como España | — | — | — | — | — | (España gana 20/20) |

**Conclusión:** el 2b **recupera** el rendimiento perdido del Hito 2 (vuelve a
33 desde 25) pero **no supera** a `scripted`. No hay mejora demostrable.

### Qué falló en el diseño del delta

1. **No transformó el problema**: `deltaScore` sigue siendo `score()` absoluto
   más un sumando de progreso. Como `score()` domina y casi ningún movimiento
   mejora el estado inmediato, «pasar» sigue ganando en la mayoría de turnos.
2. **Las puertas pesan más que atacar**: abandonar una puerta cuesta ~2.260
   puntos en el turno 2, más que cualquier mejora posible. La búsqueda nunca
   elige movimientos que expongan una puerta, y `scripted` tampoco los necesita.
3. **Profundidad 2 apenas cambia decisiones** porque el rival (España) tiene un
   frente limitado: su mejor respuesta suele ser la misma sin importar lo que
   haga Francia.
4. Medido aparte: `search` **sí juega distinto** de `scripted` (tableros finales
   distintos en 8/8 semillas). La coincidencia es en las **métricas agregadas**,
   no en las partidas.

### Bugs reales encontrados en el 2b (corregidos)

- **`deltaScore` devolvía `NaN`** en algunas posiciones. Con `NaN`, toda
  comparación `value > best.value` es falsa y el planificador elegía "pasar"
  siempre. Es el mismo patrón de fallo silencioso que `B0.1`. Hay prueba de
  regresión.
- **`searchPolicy` no propagaba `depth`/`weights`** al planificador, así que el
  2b medía inicialmente el bot del Hito 2.

### Lección para el Hito 2c

Ajustar pesos no resolverá esto: hacen falta **búsqueda de más profundidad**
(3) o un evaluador entrenado por autojuego, no más heurística manual. Ver
`HALLAZGOS.md` `B2.2` y `B2.3`.

---

## 17. Estado del Hito 3 (implementado — primera mejora real demostrada)

Rama `feat/bots-h3`. El bot empieza a **ganar**: 35 % de victorias francesas
frente al 0 % de todos los hitos anteriores.

| Fichero | Añadido en Hito 3 |
|---|---|
| `src/bots/cards.js` | `playableCards()`, `movementCardActions()`, `resolutionCardActions()`: cada carta se juega sobre el **objetivo simulado** que más mejora la posición, no sobre «la primera zona contestada» |
| `src/bots/allocations.js` | `candidateAllocations()` y `planAllocations()`: reparto de cubos francés por orden (completo / mínimo / equilibrado / grupo−1 si hay Tiesto) elegido por simulación |
| `src/bots/policies/smart.js` | Política que combina órdenes (2b), cartas de Movimiento, asignación elegida y cartas de Resolución |
| `test/bots-cards.test.js` | 20 pruebas de cartas, asignación y política smart |

Verificación: `npm test` → **312 pruebas, 312 pasan** (292 previas + 20 nuevas).

### Medición (Francia con cada política, 20 partidas)

| Política | Victorias FR | Españoles eliminados | Españoles vivos | Bajas FR |
|---|---|---|---|---|
| `scripted` | 0/20 | 4,3 | 4,2 | 0,0 |
| `search` (2b) | 0/20 | 4,3 | 4,2 | 0,0 |
| **`smart`** (Hito 3) | **7/20** | **6,3** | **2,2** | 0,0 |

Con 40 partidas: **14/40 (35 %)** de victorias francesas, 0 errores, 6,0
españoles eliminados de media. Cada victoria se verificó contra la condición
real del motor (0 cubos españoles, 4/4 puertas, < 4 bajas francesas): no hay
falsos positivos.

### Por qué funcionó donde la búsqueda de órdenes no

El Hito 3 no cambia el evaluador: **cambia qué se decide**. El cuello de
botella no estaba en elegir mejor entre paquetes de órdenes, sino en:

1. **Las cartas se desperdiciaban.** Al final de 10 partidas el bot acumulaba
   19 Murat, 9 Órdenes de Napoleón y 9 Daoiz en la mano. Ahora juega las
   cartas con el objetivo que el motor demuestra mejor.
2. **La asignación era trivial** (grupo completo en todas las órdenes). Ahora
   se prueban repartos.
3. **El objetivo de las cartas era «la primera zona contestada»**; ahora se
   simula la Resolución con cada zona y se elige la que cambia las bajas.

Dato clave: eliminar españoles sube de 4,3 a 6,3 y los supervivientes bajan de
4,2 a 2,2. Francia pierde el turno 10 **solo** si queda 1 español vivo, así
que ese margen es lo que convierte derrotas en victorias.

### Bugs corregidos en el hito

- `playableCards()` no filtraba `playImmediately`: la política intentaba jugar
  Colaboración y La turba fuera de la Preparación, donde el motor las rechaza.
- **Orden de la decisión pendiente**: tanto `smart` como `scripted` miraban
  `movement.confirmed` antes que `pendingDecision`. Si España jugaba Tiesto
  después de que Francia confirmara, nadie resolvía la elección y la partida se
  quedaba atascada en Movimiento.
- **Tiesto + asignación**: la carta valida la elección *contra* las
  asignaciones, así que primero hay que asignar grupo−1 y después elegir la
  agrupación. Además, `pendingDecision` no publica `origin`; el origen se
  deduce de `eligibleOrderIds`.

### Pendiente

`P1.1` sigue abierto: `smart` mejora a **ambos** bandos (España también gana
20/20), así que la ventaja española estructural continúa sin explicar. Ver
`HALLAZGOS.md`.

---

## 18. Estado del Hito 4 (implementado)

Rama `feat/bots-h4`. Los bots se integran en el acompañante web.

| Fichero | Añadido |
|---|---|
| `src/web/bot-controller.js` | **Nuevo**: `createBotController()`, `BOT_PROFILES`, `sideLabel()`. Lógica de bots sin DOM, testeable sin navegador |
| `public/app.js` | Panel «Jugadores» con selector de bot por bando, semilla y botón de avance |
| `test/bot-controller.test.js` | 19 pruebas: configuración, partidas, etiquetas y contrato con la UI |

Verificación: `npm test` → **347 pruebas, 347 pasan** (328 previas + 19 nuevas).

### Funcionalidad

- **Selector por bando**: Persona / Bot listo (simula) / Bot básico, para
  Francia y España por separado.
- **Humano vs bot**: el bot juega su preparación, su paquete y sus
  confirmaciones, y se detiene en cuanto toca a una persona
  (`stopped: 'human'`). Nunca toca el borrador del bando humano (hay prueba).
- **Bot vs bot**: completa la partida en una sola pulsación. La mesa física
  se considera sincronizada; el aviso se muestra en el panel.
- **Semilla fija**: la misma semilla produce exactamente la misma partida.

### Privacidad

La etiqueta pública es `Francia · Bot` / `España · Bot`: indica **quién** juega,
no qué cartas tiene. La zona privada de un bando con bot **no se renderiza**
(se sustituye por un aviso), así que ni la mano ni el borrador del bot llegan
al DOM. Hay pruebas de ambas cosas, incluida la de que la etiqueta no contiene
identificadores de cartas.

### Bugs encontrados en el hito

- **El avance de mesa iba después del corte por «sin progreso»**: tras aplicar
  la Resolución las políticas ya no tienen acciones, así que `run()` devolvía
  `done` y la partida se quedaba parada en el turno 1. Ahora la sincronización
  y el `resolve()` cuentan como progreso.
- **Bot vs bot cambiaba `activeSide` al otro bando**, que también era bot, y
  dejaba la vista sin personas ni selector útil. Ahora solo se cambia de bando
  si el nuevo lo juega una persona.

### Limitación conocida

El bot aún **no gestiona la corrección bilateral** (`requestMovementCorrection`)
ni el arnés de rechazo de Movimiento en modo humano vs bot: si un Movimiento se
rechaza, `run()` devuelve `stopped: 'error'` y la interfaz lo muestra. No se
resuelve aquí porque requiere decidir la política de mesa (¿la acepta la
persona o se reintenta sola?). Registrado en `HALLAZGOS.md` `B4.1`.

### Sin verificar

El aspecto visual del panel en un navegador real: en este entorno no hay DOM.
Lo verificado es la lógica (19 pruebas) y la sintaxis de `public/app.js`.

---

## 19. Estado del Hito 5 (endurecimiento, herramientas y documentación)

Rama `feat/bots-h5`. Cierra el plan con las herramientas prometidas y
documentación al día.

| Fichero | Añadido |
|---|---|
| `src/bots/cli.js` | **Nuevo**: arena por línea de órdenes (`npm run bots:autoplay`) |
| `src/bots/personalities.js` | **Nuevo**: `balanced`, `aggressive`, `defensive` |
| `test/bots-hito5.test.js` | 22 pruebas: personalidades, CLI, privacidad y documentación |
| `README.md` | Sección de bots y comandos de medida (decía «sin bot») |
| `DEVELOPMENT.md` | §6b sobre los bots en el acompañante web |
| `package.json` | script `bots:autoplay` |

Verificación: `npm test` → **387 pruebas, 387 pasan** (365 previas + 22 nuevas).

### Medida con 200 partidas (la cifra honesta)

| Métrica (Francia `smart` contra España `scripted`) | 20 partidas | **200 partidas** |
|---|---|---|
| Victorias francesas | 7 (35 %) | **44 (22 %)** |
| Españoles eliminados (media) | 6,3 | **5,2** |
| Españoles vivos (media) | 2,2 | **3,3** |
| Bajas francesas (media) | 0,0 | 0,5 |
| Errores | 0 | **0** |
| Tiempo total | ~0,6 s | **6 s** |

**Las 20 semillas daban una impresión optimista.** Con 200 el bot francés gana
el 22 %, no el 35 %. La conclusión (Francia puede ganar; era política, no
motor) se mantiene, pero la tasa real es menor. Se corrige en la documentación
de todos los hitos que citaban 7/20.

### Personalidades: no cambian las partidas

`balanced`, `aggressive` y `defensive` producen valoraciones distintas de una
posición (−614, −574, −1254 en el turno 1) pero **la misma decisión**: el mismo
tablero final, las mismas victorias (7/20 cada una). El bot elige por
simulación y el orden relativo de las acciones no cambia con estos pesos.

No se presentan como una mejora: son un punto de partida para experimentar. Si
se añaden variantes, debe hacerse midiendo con `bots:autoplay --profile`.

### Bug encontrado por la CLI (HALLAZGOS B5.1)

`npm run bots:autoplay -- --french scripted --spanish smart` fallaba con
`Un tiesto: la asignación elegida debe mover exactamente grupo−1`. `scripted`
asignaba el grupo completo y elegía la agrupación sin asignar antes, pero el
motor valida la elección contra las asignaciones ya fijadas. **La combinación
nunca se había probado**: todos los hitos anteriores usaban `smart` como
Francia. Corregido, con prueba de las seis combinaciones de políticas.

### Cierre del plan

Los hitos 0–5 están implementados. Lo que queda en `HALLAZGOS.md` son tres
puntos que **no se cierran con código**: `P1.1` (por qué España gana más, que
requiere una partida manual contra el tablero físico), `D3.1` (fórmula de
bajas, requiere el reglamento físico) y `B2.2`/`B2.3` (decisiones de diseño del
evaluador, con efecto medido).