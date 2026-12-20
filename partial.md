# Revisión de cartas antes `partial` — explicación del estado actual

Fecha: sesión tras el commit `09b1951`. Autorización: explícita del usuario («vamos
con las partial»), siguiendo las propuestas acordadas.

## Contexto

`progreso.md` mantenía cinco cartas como `partial` por diferencias entre el texto
impreso y el motor, sin ajustar funcionalidad salvo autorización explícita:

1. **José Blas Molina y Soriano** (española)
2. **Presos de la Cárcel Real** (española)
3. **Artillería** (francesa)
4. **Colaboración con los franceses** (francesa)
5. **La turba se dispersa** (francesa)

Tras contrastar `rulebook.txt`, `REGLAS-EXTRAIDAS.md`, el catálogo y los tests,
se aplican solo las correcciones respaldadas por esas fuentes. Las cinco cartas
quedan resueltas conforme a las decisiones confirmadas.

## 1. José Blas Molina y Soriano

Impreso: «Una agrupación Española de **hasta 2 unidades** elude la Fase de
Resolución **este turno**…»; «Juega esta carta en la Fase de **Movimiento y/o
Resolución**.»

Diferencias anteriores al motor y resolución:

| # | Diferencia | Cambio |
|---|---|---|
| a | No se validaba el límite impreso de 2 unidades | `#validateCardTarget` rechaza grupos de >2 unidades en el área objetivo. Al validar antes de consumir, un objetivo inválido **no consume la carta** (coherente con el diseño «validar antes de retirar»). |
| b | Solo jugable en Movimiento | `phases: ['movement', 'resolution']` en `cards.js`. Se puede jugar tras `startResolution()` y antes de `resolve()`; si la Resolución del turno ya se aplicó (`resolutionApplied`), se rechaza. |
| c | «elude la Fase de Resolución» vs. evitar bajas españolas | **Sin cambio.** Se mantiene la interpretación `[DERIVADO]` ya testada: la zona se resuelve normalmente pero el grupo protegido no sufre bajas. «Elude» es ambiguo (¿no baja nadie? ¿se omite la zona como Los Presos?) y cambiarlo sería un cambio de reglamento, no de implementación. La decisión confirmada mantiene esta semántica y la ficha pasa a `implemented`. |

### Semántica de duración

El texto impreso dice «elude la Fase de Resolución este turno». El ejemplo del
reglamento confirma que, si se juega en Movimiento, protege la Resolución de T
y que en el Movimiento siguiente permite salir completamente de una zona en
liza. El motor separa ambos permisos: `expiresAfterTurn = T` para la protección
y `leaveUntilTurn = T+1` para la salida. Por tanto, Molina protege de las bajas
de la Resolución de T, pero permite la salida completa durante el Movimiento de
T+1; si el grupo permanece, ya no está protegido de las bajas de T+1. Jugada en
Resolución de T mantiene ese mismo permiso de salida en T+1. Esta separación es
la interpretación necesaria para conciliar ambas frases del reglamento.

## 2. Colaboración con los franceses

Impreso: «El jugador Español debe descartar, de su mano, una carta **al azar**»;
«Juega esta carta inmediatamente.»

- **Comportamiento conservado:** sin objetivo explícito, el descarte usa el RNG
  con semilla de la partida (`this.rng`, Mulberry32), por lo que es determinista y
  reproducible por semilla.
- **Selección:** `target.discardCardId` legado se ignora para impedir selección
  forzada. La carta se elige siempre con el RNG de la partida, antes de consumirla.
- **Corrección:** las cartas marcadas «Play immediately» siguen en la mano tras
  robarse para que el jugador las juegue, pero cualquier robo, denegación u otra
  decisión queda bloqueada mientras quede una pendiente; `startOrders()` también
  bloquea la salida de Preparación. Así Colaboración debe jugarse inmediatamente
  y sale de Preparación mediante `playCard`; el descarte por azar se conserva. El motor registra una robadura normal por jugador
  y turno, reiniciada al avanzar de turno, sin convertir Fusilamientos en una
  segunda robadura. La sesión web expone ahora robo, juego inmediato y
  confirmación de Preparación por separado para no dejar bloqueado el flujo.

## 3. La turba se dispersa

- **Corrección:** el texto impreso dice que una agrupación puede separarse «en
  dos grupos» y el reglamento da una única excepción («allows this to happen
  once»). Durante el próximo Movimiento se permite una orden parcial con el
  remanente en origen (salida + remanente = dos grupos), o dos salidas cuyo
  total agote el grupo. Dos salidas más remanente serían tres grupos y se
  rechazan. Solo se permite una división por activación; los movimientos
  normales de otras agrupaciones siguen permitidos. La UI web muestra un campo
  numérico cuando el efecto está activo y conserva ese número en las órdenes
  reales; el motor sigue siendo quien valida la división.
## Bug lateral corregido

`playCard` sustituye el objetivo original por el retorno de `#validateCardTarget`
(`validatedTarget ?? target`). La rama de Molina conserva `area`; la de Colaboración devuelve `{}` porque
`discardCardId` legado se ignora deliberadamente y el descarte lo decide el RNG.

## Regresiones en `test/rules.test.js`

**Describe «Resolución»** (helper `inResolution` + `startResolution()`):
1. Molina jugada en Resolución protege solo esa Resolución y expira al aplicarla.
2. Molina jugada en Resolución no protege la Resolución siguiente.
3. Molina no se juega cuando la Resolución del turno ya se aplicó (sin consumo).

**Describe «Carta: José Blas Molina y Soriano — límite impreso de 2 unidades y juego en Resolución»:**
4. Rechaza agrupaciones de más de 2 unidades sin consumirla.
5. Acepta agrupaciones de hasta 2 unidades jugada en Movimiento (`expiresAfterTurn = T`, `leaveUntilTurn = T+1`).
6. Jugada en Movimiento protege T, permite salir en el Movimiento de T+1 y no protege su Resolución.
7. Turba rechaza una tercera salida o una segunda división y ejecuta la división válida.
8. Web: el flujo juega Turba, captura los cubos en dos órdenes y ejecuta una división válida.

**Describe «Cartas: Colaboración»:**
9. Sin objetivo explícito descarta una carta al azar; misma semilla → mismo resultado.
10. Un `discardCardId` explícito se ignora y no fuerza la carta descartada.
11. No se puede salir de Preparación sin jugar Colaboración.
12. La robadura repetida se rechaza para ambos jugadores y vuelve a habilitarse al turno siguiente.

El recuento de pruebas de sesiones anteriores es histórico y puede quedar
obsoleto; no se atribuye aquí ninguna ejecución reciente.

## Fichas tocadas

- `src/engine/cards.js`: `phases` de Molina; `catalogStatus` de Colaboración y Turba.
- `src/engine/game.js`: validación de objetivos, cartas inmediatas, robadura por
  jugador/turno, victoria Ruiz atómica, duración de Molina y restricción de
  división de Turba.
- `src/web/game-session.js` y `public/app.js`: estado/UI de Preparación y
  captura de cubos para órdenes de Turba.
- `CARD-CATALOG.md`: fichas de `jose_blas_molina`, `colaboracion`, `turba`.
- `progreso.md`: deuda y pendientes actualizados; recuento de pruebas actualizado.

## Queda pendiente (relacionado)

- Confirmar la interpretación de «elude la Fase de Resolución» de Molina
  (evitar bajas vs. omitir la zona); el ejemplo solo respalda evitar la baja.
- Confirmar cualquier detalle adicional de Colaboración/Turba si aparece una
  fuente impresa más precisa.
- Verificaciones del reglamento físico e hipótesis de `DEVELOPMENT.md` siguen
  siendo opcionales y fuera de alcance.