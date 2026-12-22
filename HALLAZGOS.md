# Hallazgos pendientes de corrección

Registro consolidado de todo lo detectado durante el desarrollo de `src/bots/`
(Hitos 0–2). Cada entrada incluye **dónde** está, **cómo** se verificó, **por
qué** importa y **qué** propone. Nada de esto está corregido salvo lo marcado
como tal; es una lista de trabajo, no un informe de errores cerrado.

Fecha: tras el commit `50b00af` (`feat/bots-h2`, fusionado en `main`).
Estado de la suite en ese punto: `npm test` → **272/272**.

**Cómo leerlo:** cada hallazgo tiene un identificador (`H1.1`, `E2.3`…) para
poder referenciarlo en commits y mensajes. La columna «Alcance» dice si toca el
motor (`src/engine/`), la sesión web (`src/web/`), la UI (`public/`) o solo los
bots (`src/bots/`).

---

## Resumen por prioridad

| ID | Hallazgo | Alcance | Riesgo | Corregido |
|---|---|---|---|---|
| `H1.1` | `addDraft()` no puede crear órdenes de entrada de reservas | `src/web/` | Alto (bloquea a la UI) | **Sí** |
| `H1.2` | `commitFrenchAllocations()` no invalida asignaciones obsoletas | `src/engine/` | Medio | **Sí** |
| `H0.1` | `movementExecuted` / `resolutionApplied` no son observables | `src/web/` | Medio | **Sí** |
| `E2.3` | `tropas_elite` acepta zonas sin contienda | `src/engine/` | Bajo | **Sí** |
| `B0.1` | `guarded()` descartaba el contexto de la política | `src/bots/` | Alto (silencioso) | **Sí** |
| `B2.1` | `candidateOrders()` generaba órdenes españolas duplicadas | `src/bots/` | Alto | **Sí** |
| `B2.2` | El evaluador puntúa el estado, no el progreso | `src/bots/` | Alto (decisión de diseño) | No |
| `B2.3` | El castigo por puerta vacía no crece con el turno en la práctica | `src/bots/` | Medio | No |
| `B4.1` | El bot no gestiona la corrección bilateral ni el rechazo de Movimiento | `src/web/` | Medio | **Sí** |
| `P1.1` | España está estructuralmente favorecida | Diseño | Medio | No |
| `D3.1` | Fórmula de bajas sigue siendo una hipótesis | `src/engine/` | Medio | **Confirmada** |
| `E3.2` | Un cubo puede moverse dos veces en el mismo turno | `src/engine/` | Medio | No |

---

## A. Sesión web (`src/web/game-session.js`)

### `H1.1` — `addDraft()` no puede crear órdenes de entrada de reservas  *(CORREGIDO)*

> **Corregido en la rama `fix/entradas-reserva`.** `addDraft` acepta ahora
> `from: null` / `undefined` / `''` y construye la orden con `enterOrder()`.
> La UI incluye el control «Entrar desde fuera de Madrid (reservas)», visible
> solo para Francia, desde el turno 3, por las puertas y si quedan reservas.
> El driver de bots ya no duplica la validación (`addEnterDraft` eliminado).
> 16 pruebas nuevas en `test/entradas-reserva.test.js`, incluida la que evalúa
> el helper real de `public/app.js` y la que recorre
> escribir → confirmar → revelar → ejecutar comprobando el consumo de reserva.
> Se deja el texto original debajo como registro.

**Dónde:** `addDraft(side, from, to, cubes, options)`, línea ~101.

```js
const parsedFrom = Number(from);   // null → 0
```

**Cómo se verificó:** `session.addDraft('french', null, 1)` lanza
`Orden inválida (0→1): área origen 0 inexistente`. Con `undefined` lanza
`NaN→1`.

**Por qué importa:** las entradas de reservas francesas (desde el turno 3, por
las puertas 1/6/16/20) son una mecánica central de la victoria francesa y
**cuentan como orden**. Hoy no hay forma de crearlas desde la API pública.
Los bots lo sortean construyendo la orden con `enterOrder()` y replicando la
validación en `addEnterDraft()` (`src/bots/driver.js`), lo que es duplicación
indeseada.

**Verificado además:** la UI **tampoco** ofrece entradas. El `<select id="from">`
solo lista áreas con cubos propios del bando (`<option value="">elige un área</option>`
seguido de las áreas con cubos) y el botón `#add` exige `selectedFrom`, así que
nunca se envía `null`. Es decir: **hoy es imposible jugar la partida completa por
la interfaz**, aunque el motor sí lo permita.

**Propuesta:** aceptar `from: null` explícitamente (orden de entrada), o añadir
`session.addEnterDraft(side, gate)`, y un control en `public/app.js` para
«entrar desde fuera de Madrid» cuando `turn >= 3` y el bando es Francia.

**Prueba recomendada:** una orden de entrada debe escribirse, confirmarse,
ejecutarse y consumir la reserva de la puerta, igual que en
`test/bots-scripted.test.js` para el caso de entrada por el driver.

---

### `H1.2` — `commitFrenchAllocations()` no invalida asignaciones obsoletas  *(CORREGIDO)*

> **Corregido.** Ahora, al jugar una carta en Movimiento, se compara el número
> de cubos franceses de los orígenes ya asignados; si cambió, las asignaciones
> se descartan con un aviso claro («Asignaciones francesas descartadas: …»).
> Se comparan cubos **a propósito**: una primera versión las invalidaba
> siempre y rompió el flujo de cancelaciones, que remapea por `orderId` (5
> tests del motor en rojo). Verificado ahora que reclutar en un origen asignado
> las descarta, reclutar en otro las conserva y una cancelación también.


**Dónde:** `commitFrenchAllocations()` (línea ~288) y
`Game.commitFrenchAllocations()`.

**Cómo se verificó:** jugar `ordenes_napoleon` **después** de
`commitFrenchAllocations` es aceptado por el motor; la asignación guardada deja
de corresponder al tablero y `executeMovement()` falla después
(`Asignaciones francesas inválidas: origen 6: se asignan 1 cubos…`).

**Por qué importa:** cualquier cliente que no sea la UI (bots, scripts,
integraciones futuras) puede crear un estado que la interfaz nunca produce.
El fallo es atómico y no corrompe nada, pero el diagnóstico aparece tardío y
lejos de la causa.

**Propuesta:** al mutar el tablero en fase Movimiento (reclutamiento,
reducciones), invalidar `state.allocations` y repoblarlas con
`defaultAllocations()`, o rechazar la carta con un mensaje que indique que hay
que reasignar.

**Nota de diseño:** los bots ya trabajan siempre en el orden
cartas → asignación → confirmar → ejecutar, que evita el problema. Documentarlo
en `DEVELOPMENT.md` sería suficiente si se opta por no tocar el motor.

---

### `H0.1` — `movementExecuted` y `resolutionApplied` no son observables  *(CORREGIDO)*

> **Corregido.** `publicModel()` publica ambos como booleanos. La observación
> de los bots los usa directamente y solo mantiene la inferencia como respaldo
> para sesiones antiguas. «Movimiento abierto» y «Movimiento ya ejecutado» ya
> no son estados públicos idénticos; dos tests que documentaban la ambigüedad
> se actualizaron para afirmar el comportamiento nuevo.


**Dónde:** `publicModel()` y `privateModel(side)`.

**Cómo se verificó:** ejecutar un Movimiento **sin movimientos** no escribe
ninguna entrada pública. Tras él, `movementRecovery` es `null`,
`movementConfirmed` vuelve a `false` en ambos bandos y `phase` sigue siendo
`'movement'`. Sin embargo, `commitFrenchAllocations()` distingue los dos
estados (acepta antes, rechaza después).

**Por qué importa:** «Movimiento abierto» y «Movimiento ya ejecutado» son
**estados públicos idénticos** que solo el motor distingue. La observación de
los bots lo declara como ambigüedad
(`movement.state = 'awaiting_cards_or_executed'`, `movement.executed = null`)
en lugar de leer `game.state`, que sería información privilegiada.

**Propuesta:** publicar `movementExecuted` y `resolutionApplied` en
`publicModel()`. Son hechos de mesa sin información oculta, y además permiten
eliminar la inferencia de `RESOLUTION_STATE` en `src/bots/observation.js`.

**Riesgo de no corregirlo:** bajo (los bots lo toleran releyendo la sesión),
pero la UI no puede deshabilitar botones con precisión en ese tramo.

---

## B. Motor (`src/engine/`)

### `E2.3` — `tropas_elite` acepta zonas sin contienda  *(CORREGIDO)*

> **Corregido.** `tropas_elite` exige ahora contienda, igual que
> `fuego_cerrado`. Una carta rechazada no se consume. Dos tests de bots se
> apoyaban en el comportamiento anterior (jugaban el bonus fuera de contienda)
> y se ajustaron.


**Dónde:** `#validateCardTarget`, rama `resolution_strength_bonus`.

**Cómo se verificó:** `playCard('french', 'tropas_elite', { area: 7 })` con el
área 7 sin españoles se acepta y guarda
`{ area: 7, value: 1, cardId: 'tropas_elite' }`. La carta se gasta sin efecto
útil. En cambio, `fuego_cerrado` **sí** valida contienda
(`la zona 7 debe estar en contienda`).

**Por qué importa:** asimetría entre dos cartas de la misma fase; permite
malgastar una carta por error. Y el bot debe conocer la asimetría para no
candidatear un objetivo inútil.

**Propuesta:** decidir si es intencionado. Si no, exigir contienda en
`tropas_elite` como en `fuego_cerrado`. Si se mantiene, documentar la razón en
`CARD-CATALOG.md`.

**Cuidado:** no confundir con `jose_blas_molina`, que **sí** valida (exige un
área con grupo español, y ≤ 2 unidades). La asimetría real está entre
`tropas_elite` (no valida nada sobre la mesa) y `fuego_cerrado` (exige
contienda). Conviene revisar las tres para dejar un criterio común.

---

### `D3.1` — La fórmula de bajas sigue siendo una hipótesis  *(CONFIRMADA)*

> **Confirmada con `2_mayo_rules.pdf`** (Phase 4 «Resolution»). El reglamento
> dice literalmente:
>
> - «one more Strength Point … but less than twice as many … a cube is subtracted»
> - «twice the strength … two cubes are removed»
> - «three times the number of cubes, then three cubes are removed and so on»
> - «the same number of cubes, neither group suffers elimination»
>
> La fórmula `min(floor(fuerte/débil), cubos_del_debil)` replica los cuatro
> casos y el «and so on». El límite por cubos del débil no está en el texto pero
> es necesario porque la fuerza incluye bonificaciones de cartas y no pueden
> eliminarse más cubos de los que hay. **No hay cambio en el motor.**
> Actualizado `DEVELOPMENT.md` §3.4.

**Dónde:** `DEVELOPMENT.md` §3.4; `#resolveArea()`.

```js
let removed = Math.min(Math.floor(strongerStr / weakerStr), weakerCubes);
```

**Cómo se verificó:** coherente con los ejemplos del reglamento (3v1→1, 2v1→1,
2×→2, 3×→3) y con todos los tests existentes. **No** está confirmada contra la
carta de reglas física.

**Por qué importa:** `src/bots/evaluator.js::estimateCasualties()` la replica
para valorar acciones sin ejecutar la Resolución. Si la fórmula real difiere,
el bot planifica sobre una estimación incorrecta.

**Propuesta:** confirmar con el reglamento o el vídeo de BGG. Al ser un punto
único en el motor, un cambio se propaga a los tests; en los bots, hay que
actualizar `estimateCasualties()` a la par.

---

## C. Bots (`src/bots/`) — defectos de diseño pendientes

### `B2.2` — El evaluador puntúa el estado, no el progreso  *(el importante)*

**Dónde:** `src/bots/evaluator.js::score()`.

**Cómo se verificó:** 20 partidas por configuración, `search` como Francia:

| Métrica | `scripted` | `search` |
|---|---|---|
| Españoles eliminados | **85** | 79 |
| Españoles vivos al final | **84** | 90 |
| Puertas controladas | **80** | 79 |
| Veces que «pasa» en Órdenes | **1** | 8 |
| Victorias francesas | 0/20 | 0/20 |

**Causa raíz:** casi ningún movimiento cambia una condición de victoria en el
estado *inmediato* (los cambios se materializan en la Resolución). Como el
evaluador compara estados absolutos, «pasar» gana por defecto. El síntoma
medible es 8 `pass` frente a 1.

**Estado tras el Hito 3:** el cuello de botella no era el evaluador sino **qué
se decidía**. Con la política `smart` (cartas con objetivo simulado + asignación
elegida) Francia pasa de 0/20 a **7/20** victorias (14/40), sin tocar el
evaluador. Ver `BOTS-PLAN.md` §17.

**Estado tras el Hito 2b:** el delta y la profundidad 2 se implementaron y
**recuperan** el rendimiento (25 → 33) pero **no superan** a `scripted` (33).
La causa: `deltaScore` es `score()` absoluto más un sumando de progreso, y
`score()` domina. Ajustar más pesos no es el camino.

**Propuesta (Hito 2b del plan), por orden de impacto:**
1. Puntuar el **delta** respecto a la posición inicial del turno
   (`Δ cubos españoles vivos`, `Δ puertas`, `Δ bajas`), no el valor absoluto.
2. **Profundidad 2**: mi movimiento → mejor respuesta rival estimada, para no
   pasar cuando el rival capitaliza.
3. `limit` adaptativo: hoy cae a 3 en posiciones con pocos candidatos.
4. Recalibrar `spanishCubeEliminatedValue` contra `estimateCasualties`, que
   solo modela una pasada de Resolución.

**Nota:** añadir más pesos sin estos cuatro puntos es ajustar a ciegas; ya se
intentó varias veces durante el Hito 2 sin mejorar la métrica.

---

### `B2.3` — El castigo por puerta vacía no crece con el turno (intención incumplida)

**Dónde:** `src/bots/evaluator.js::score()`, bloque «3. Puertas».

**Intención del diseño:** que el castigo por puerta vacía creciera
cuadráticamente hacia el turno 10, para no penalizar a Francia por abandonar una
puerta a mitad de partida.

**Cómo se verificó:** medido con `score()` real sobre el mismo tablero con una
puerta vaciada: en turno 1 la penalización es **+1.130** y en turno 10 es
**−983** (negativa, es decir el estado vaciado puntúa *mejor*). Otros
componentes (tempo, umbral de Ruiz, contiendas) cambian más que el término de
puertas y el efecto buscado no se produce.

**Por qué importa:** el test que documentaba esta propiedad falló. En lugar de
afirmar algo falso, se sustituyó por una comprobación de finitud y se registra
aquí. Es un ejemplo de peso mal calibrado, no de bug funcional.

**Propuesta:** separar de verdad los componentes (evaluar contiendas, tempo y
puertas en funciones independientes con tests propios) antes de volver a
afinar pesos. Mientras unos dominen a otros de forma opaca, calibrar es prueba
y error.

**Relacionado:** `B2.2`.

---

### `P1.1` — España está estructuralmente favorecida en esta implementación

**Cómo se verificó:** 100 % de victorias españolas en **todas** las
configuraciones probadas (>200 partidas entre `scripted`, `search` y mixtas).
Nunca hubo una victoria francesa.

**Causa observada:** España recluta (Velarde, Soldados se escapan) y conserva
cubos en el tablero; Francia solo puede eliminar cubos por Resolución y pierde
el turno 10 si queda un solo español vivo. En las partidas analizadas quedan
típicamente 4 españoles concentrados en el área 10 (donde Artillería protege a
Francia pero la bloquea).

**Por qué importa:** puede ser (a) un desequilibrio real del juego con estos
bots, (b) una política francesa demasiado pasiva, o (c) una regla mal
interpretada. **No está determinado cuál.**

**Actualización (Hito 3):** Francia **sí puede ganar**: `smart` vence en 14/40
partidas y todas las victorias cumplen la condición real del motor. Por tanto
no era un bug del motor, era la política. Queda pendiente explicar por qué
`smart` como **España** también gana 20/20 y por qué en `smart vs smart` gana
España: la ventaja puede ser legítima (iniciativa inicial española, regla de
empate) o un desequilibrio a revisar con el reglamento. Sin determinar.

**Propuesta:** antes de tocar nada, comprobar con una partida manual contra el
tablero físico si Francia puede ganar. Si el motor lo impide, es un bug; si no,
es que los bots juegan mal.

---

## D. Integración web

### `B4.1` — El bot no gestiona la corrección bilateral ni el rechazo de Movimiento  *(CORREGIDO)*

> **Corregido.** `createBotController().acceptCorrection()` hace que los bandos
> con bot acepten la corrección por sí solos. En bot vs bot la partida continúa
> sin intervención; con una persona, el bot acepta y la sesión espera a que la
> persona pulse «Solicitar corrección bilateral», que a su vez hace aceptar al
> bot. La interfaz muestra quién ha aceptado ya (`botAcceptedHint`).
> Al reabrirse Órdenes, `smart` retira primero su borrador restaurado antes de
> proponer otro paquete: sin eso chocaba con el cupo francés.


**Dónde:** `src/web/bot-controller.js`, `run()`.

**Cómo se verificó:** en humano vs bot, si un Movimiento se rechaza (p. ej.
España contesta un origen francés), `step()` devuelve error y `run()` sale con
`stopped: 'error'`. La sesión deja `movementRecovery` disponible, pero el
controlador no lo usa.

**Por qué importa:** la partida humana vs bot puede quedar bloqueada en un
Movimiento rechazado sin una vía clara para continuar. En el arnés de tests
(`src/bots/autoplay.js`) sí se resuelve, porque ahí la «mesa» decide sola; en la
UI esa decisión es de una persona.

**Propuesta:** exponer en la interfaz el estado `movementRecovery` (la sesión ya
lo publica) y ofrecer «Solicitar corrección bilateral» a ambos bandos,
aceptando la del bot automáticamente. Requiere decidir si el bot acepta por sí
solo — parece razonable, porque no revela información nueva.

**No corregido:** depende de una decisión de producto sobre la política de mesa,
no solo de código.

---

### `B5.1` — `scripted` no cumplía la regla del Tiesto al asignar  *(CORREGIDO)*

**Dónde:** `src/bots/policies/scripted.js`, `frenchAllocations()` y
`movementActions()`.

**Cómo se verificó:** la CLI del Hito 5 encontró que la combinación
`--french scripted --spanish smart` fallaba con `Un tiesto: la asignación
elegida debe mover exactamente grupo−1 cubos`. Nunca se había probado: los
hitos anteriores solo usaban `smart` como Francia.

**Por qué importa:** cuando España juega Tiesto, Francia debe (a) asignar
grupo−1 a la agrupación afectada y (b) elegirla **después**, porque el motor
valida la elección contra las asignaciones ya fijadas. `scripted` asignaba el
grupo completo y elegía sin asignar antes. `smart` sí lo hacía.

**Corregido:** `frenchAllocations` aplica grupo−1 a la agrupación elegida y
`movementActions` emite `allocate` + `choosePending` en ese orden. Hay prueba de
regresión con las seis combinaciones de políticas.

**Lección:** casi todo el trabajo de bots se probó solo con `smart` como
Francia. La CLI del Hito 5 hizo visible el resto de combinaciones.

---

### `E3.2` — Un cubo puede moverse dos veces en el mismo turno

**Dónde:** `src/engine/game.js`, ejecución de órdenes españolas.

**Cómo se verificó:** con españoles en 4 y 5, las órdenes `4→5` y `5→7` se
ejecutan y los cubos de 4 acaban en 7:
`board[5]=1, board[4]=1` → `addOrder(4→5); addOrder(5→7); executeMovement()` →
`board[7]=2, board[5]=0, board[4]=0`. El mismo cubo se movió dos veces.

**Qué dice el reglamento** (`2_mayo_rules.pdf`, Phase 3 «Movement»):
> «Cubes may not move more than once per turn (exception: the French card
> Caballeria). In other words, the orders 4-5, 5-7 could not move two cubes
> from Area 4 to 5 and then move the same two cubes from Area 5 to Area 7.»

**Por qué importa:** el texto da **exactamente ese ejemplo** como ilegal, y el
motor lo permite. El comentario de `game.js` dice que la cadena es
intencionada («una misma agrupación puede recorrer una cadena de órdenes en
este turno»), así que es una decisión, no un descuido — pero **contradice el
reglamento**.

**Afecta a ambos bandos:** también Francia encadena (`4→5` y `5→7` con
franceses en 4 y 5 se acepta).

**Complicación:** hay tests que dependen de la cadena. En concreto,
`test/artilleria-presos.test.js` tiene «Presos de la Cárcel Real: una cadena
1→1→1 proyecta 3, cancela aunque pierda el swap y no omite Resolución». Cambiar
la regla rompe esa semántica y exige revisar los tests de Presos.

**No corregido:** es un cambio de regla con impacto en tests existentes. Requiere
decidir si se aplica la letra del reglamento (prohibir la cadena) o se mantiene
la semántica actual (que el propio motor documenta como intencionada).

---

## E. Ya corregidos (registro histórico, para no confundirlos)

### `B0.1` — `guarded()` descartaba el contexto  *(corregido en `50b00af`)*

`guarded(policy).decide(observation)` no reenviaba el segundo argumento, así
que `searchPolicy` **nunca recibía la sesión** y delegaba en silencio en
`scripted`. El primer benchmark del Hito 2 medía un bot que no era el
programado. Detectado contando invocaciones con sesión: **0/22**.

Arreglado propagando `context` en `fairness.js`. **Lección:** un envoltorio que
descarta argumentos produce un fallo silencioso peor que un error.

### `B2.1` — `candidateOrders()` generaba órdenes españolas duplicadas  *(corregido)*

Generaba una orden por cada destino desde el mismo origen; el motor rechaza la
segunda (`los grupos españoles no pueden dividirse…`). Ahora se conserva solo
el mejor destino por origen.

### Correcciones de conocimiento (no de código)

Tres supuestos míos sobre Artillería resultaron **falsos** al compararlos con
`resolve()` real. Quedan anotados para no repetirlos:

1. La inmunidad de Artillería protege los **cubos franceses** del área 10, no
   a los españoles.
2. Con Francia fuerte en 10 (3+2 vs 1), **el español sí sufre 1 baja**; la
   inmunidad no anula las bajas españolas.
3. `floor(3/1) = 3` pero se limita a los cubos del bando débil: con 1 cubo
   débil, la baja es 1.

---

## F. Cómo se verificó todo esto

Comandos ejecutados en `main` en `50b00af`:

```bash
npm test                                   # 272/272
node --test test/bots-search.test.js       # 23/23
```

Los hallazgos de sesión y motor se comprobaron con `node -e` contra instancias
reales de `LocalSession` y `Game` (no con mocks ni suposiciones), como queda
descrito en cada entrada.

---

## G. Orden sugerido de trabajo

**Hechos:** `H1.1`, `H1.2`, `H0.1`, `E2.3`, `B0.1`, `B2.1`, `B4.1`
(7 de 11, todos los que dependían solo de código).

**D3.1 confirmada** (con `2_mayo_rules.pdf`): la fórmula de bajas implementada
coincide con el texto del reglamento. No hubo cambio de código.

**Quedan abiertos**, y ninguno se puede cerrar escribiendo código:

1. **`P1.1`** (España favorecida) — requiere una partida manual contra el
   tablero físico para saber si es el juego o los bots. `smart` mejora a ambos
   bandos y en `smart vs smart` gana España, así que no es solo una política
   floja.
2. **`B2.2` / `B2.3`** (evaluador) — no son bugs: son decisiones de diseño con
   efecto medido. `B2.2` quedó superado en la práctica por el Hito 3 (el
   cuello de botella no era el evaluador), pero el ajuste fino sigue pendiente
   y no mejora los resultados medidos.

---

## H. Referencias

- Planificación y resultados por hito: `BOTS-PLAN.md` (§11, §13, §14, §15).
- Estado del motor y sus hipótesis: `DEVELOPMENT.md` (§3).
- Catálogo físico de cartas: `CARD-CATALOG.md`.
- Historial de progreso: `progreso.md`.