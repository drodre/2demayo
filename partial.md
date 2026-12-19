# Completion de cartas `partial` — explicación de los cambios

Fecha: sesión tras el commit `09b1951`. Autorización: explícita del usuario («vamos
con las partial»), siguiendo las propuestas acordadas.

## Contexto

`progreso.md` mantenía tres cartas como `partial` por diferencias entre el texto
impreso y el motor, sin ajustar funcionalidad salvo autorización explícita:

1. **José Blas Molina** (española)
2. **Colaboración con los franceses**
3. **La Turba se Dispersa** (francesa)

Tras el análisis, Turba resultó no tener diferencia funcional real (el catálogo ya
concluía que ES «Revela» y EN «Play» son compatibles con el comportamiento del
motor), así que el trabajo se centró en Molina y Colaboración.

## 1. José Blas Molina

Impreso: «Una agrupación Española de **hasta 2 unidades** elude la Fase de
Resolución **este turno**…»; «Juega esta carta en la Fase de **Movimiento y/o
Resolución**.»

Diferencias anteriores al motor y resolución:

| # | Diferencia | Cambio |
|---|---|---|
| a | No se validaba el límite impreso de 2 unidades | `#validateCardTarget` rechaza grupos de >2 unidades en el área objetivo. Al validar antes de consumir, un objetivo inválido **no consume la carta** (coherente con el diseño «validar antes de retirar»). |
| b | Solo jugable en Movimiento | `phases: ['movement', 'resolution']` en `cards.js`. Se puede jugar tras `startResolution()` y antes de `resolve()`; si la Resolución del turno ya se aplicó (`resolutionApplied`), se rechaza. |
| c | «elude la Fase de Resolución» vs. evitar bajas españolas | **Sin cambio.** Se mantiene la interpretación `[DERIVADO]` ya testada: la zona se resuelve normalmente pero el grupo protegido no sufre bajas. «Elude» es ambiguo (¿no baja nadie? ¿se omite la zona como Los Presos?) y cambiarlo sería un cambio de reglamento, no de implementación. Por esto Molina **sigue `partial`**. |

### Semántica de expiración (decisión de diseño)

- **Jugada en Movimiento de T** (comportamiento previo, conservado): protege la
  Resolución de T y la de T+1, con permiso de salida completa en el Movimiento de
  T+1. `expiresAfterTurn = T + 1`; el efecto se retira tras aplicar la Resolución
  de T+1.
- **Jugada en Resolución de T** (nuevo, fiel al «este turno» del impreso): protege
  solo esa Resolución. `expiresAfterTurn = T`; el efecto se retira tras aplicar esa
  misma Resolución.

## 2. Colaboración con los franceses

Impreso: «El jugador Español debe descartar, de su mano, una carta **al azar**»;
«Juega esta carta inmediatamente.»

- **Cambio de comportamiento:** sin objetivo explícito, el descarte ahora es
  aleatorio usando el RNG con semilla de la partida (`this.rng`, Mulberry32), no la
  primera carta de la mano como antes. Al usar el RNG de la partida sigue siendo
  determinista y reproducible por semilla.
- **Compatibilidad:** `target.discardCardId` se conserva como override explícito
  (tests existentes y partidas antiguas lo usan). Ahora se valida **antes de
  consumir** la carta: un `discardCardId` que no está en la mano española lanza
  error sin consumir ni Colaboración ni nada.
- Estado: pasa a `implemented` (el comportamiento por defecto cumple el impreso;
  el override es una extensión documentada).

## 3. La Turba se Dispersa

- **Sin cambios funcionales.** El motor la juega inmediatamente en Preparación y
  permite una sola división en el Movimiento de ese mismo turno, que es el
  «próximo movimiento» tras revelarla; el catálogo ya documentaba que no hay
  incompatibilidad entre ES «Revela» y EN «Play».
- Estado: pasa a `implemented`.

## Bug lateral corregido

`playCard` sustituye el objetivo original por el retorno de `#validateCardTarget`
(`validatedTarget ?? target`). Las ramas nuevas devolvían `{}`, lo que hacía perder
`area` (Molina) y `discardCardId` (Colaboración) — los tests lo destaparon al
instante. Fix: las ramas devuelven los campos preservados
(`{ area: target.area }` y `{ discardCardId: target.discardCardId ?? null }`).

## Tests nuevos (8) en `test/rules.test.js`

**Describe «Resolución»** (helper `inResolution` + `startResolution()`):
1. Molina jugada en Resolución protege solo esa Resolución y expira al aplicarla.
2. Molina jugada en Resolución no protege la Resolución siguiente.
3. Molina no se juega cuando la Resolución del turno ya se aplicó (sin consumo).

**Describe «Carta: José Blas Molina — límite impreso de 2 unidades y juego en Resolución»:**
4. Rechaza agrupaciones de más de 2 unidades sin consumirla.
5. Acepta agrupaciones de hasta 2 unidades jugada en Movimiento (`expiresAfterTurn = T+1`).
6. Jugada en Movimiento protege también la Resolución de T+1 (flujo completo T1→T2).

**Describe «Cartas: Colaboración»:**
7. Sin objetivo explícito descarta una carta al azar; misma semilla → mismo resultado.
8. Un descarte explícito inválido no consume la carta.

Validación: `npm test` → 166 pruebas, 0 fallos (antes 158);
`node --test test/cards.test.js` → 3/3.

## Fichas tocadas

- `src/engine/cards.js`: `phases` de Molina; `catalogStatus` de Colaboración y Turba.
- `src/engine/game.js`: ramas de validación, handlers `protect_group` y
  `spanish_discard`, comentario de expiración.
- `CARD-CATALOG.md`: fichas de `jose_blas_molina`, `colaboracion`, `turba`.
- `progreso.md`: deuda 2 marcada como completada; recuento de pruebas actualizado.

## Queda pendiente (relacionado)

- Confirmar la interpretación de «elude la Fase de Resolución» de Molina (evitar
  bajas vs. omitir la zona). Hasta entonces Molina permanece `partial`.
- Verificaciones del reglamento físico e hipótesis de `DEVELOPMENT.md` (siguen
  siendo opcionales no comprometidas).