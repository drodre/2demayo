# 2demayo
Acompañante local para jugar **2 de Mayo** con el tablero físico.

## Arranque web

Requiere Node.js 20 o posterior. Desde la raíz:

```sh
npm start
# abrir http://localhost:4173
```

La aplicación está pensada para dos personas en un único dispositivo. Cada persona
elige su vista privada, prepara órdenes con selectores (sin escribirlas), corrige el
borrador y confirma. La pantalla de relevo no muestra el borrador rival; los dos
paquetes solo se revelan después de ambas confirmaciones.

## Alcance de esta primera iteración

- Mesa pública con turno, fase, iniciativa, contadores y mapa esquemático.
- Órdenes origen → destino validadas por el motor existente.
- Revelación simultánea, asignación francesa propuesta con el grupo completo,
  ejecución real del Movimiento y resolución real del motor.
- Instrucciones derivadas del registro del motor para trasladar cubos al tablero,
  con confirmación explícita antes de continuar.
- Tras resolver, la siguiente Preparación queda explícita: la iteración no automatiza
  robaduras/cartas y solo abre Órdenes cuando se pulsa continuar.

Limitaciones deliberadas: privacidad visual (no protección contra DevTools), sin
online, mapa definitivo ni todas las cartas. Las decisiones físicas siguen siendo
manuales; la UI no inventa una resolución de cartas no implementadas.

## Bots

Cada bando puede ser jugado por una persona o por un bot, por separado:

- **Persona vs bot**: el bot juega su preparación, su paquete y sus
  confirmaciones, y se detiene en cuanto toca a una persona.
- **Bot vs bot**: completa la partida en una sola pulsación.
- **Semilla fija**: la misma semilla produce exactamente la misma partida.

El panel «Jugadores» de la zona privada permite elegir el perfil de cada bando
(*Bot listo (simula)* o *Bot básico*) y la semilla. La etiqueta pública es
`Francia · Bot` / `España · Bot`: indica **quién** juega, no qué cartas tiene. La
zona privada de un bando con bot **no se muestra** (ni su mano ni su borrador
llegan al DOM).

### Medir los bots

```sh
npm run bots:autoplay -- --games 200
npm run bots:autoplay -- --games 50 --french smart --spanish scripted
npm run bots:autoplay -- --games 20 --profile aggressive
```

Resume victorias, españoles eliminados/vivos, puertas controladas, bajas
francesas y errores. Toda partida es reproducible por semilla. La referencia
actual (200 partidas, Francia `smart` contra España `scripted`): **44/200
victorias francesas (22 %)** en unos 6 segundos. Con solo 20 partidas el
resultado sube al 35 %: son pocas muestras.

Las personalidades (`balanced`, `aggressive`, `defensive`) son variantes de los
pesos del evaluador; con el juego actual cambian la valoración de una posición
pero no las decisiones que toma el bot.

### Documentación relacionada

- `BOTS-PLAN.md` — plan por hitos y resultados medidos de cada uno.
- `HALLAZGOS.md` — defectos encontrados y su estado (corregidos o abiertos).
- `DEVELOPMENT.md` — reglas implementadas, interpretaciones e hipótesis.
