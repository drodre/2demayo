# Progreso del motor — 2 de Mayo

## Estado confirmado

- El mapa de `tablero.pdf` está incorporado en `src/engine/board.js`: 21 áreas, referencias visuales y adyacencias digitales. Se conserva `7↔9` por reglamento. La Puerta de Atocha aparece como referencia visual a la derecha del área 13 y fuera del recinto; la entrada reglamentaria sigue siendo la 16. La leyenda recortada no se reconstruyó.
- Se catalogaron 22 cartas impresas, 11 por bando, a partir de `bando_español.pdf` y `bando_frances.pdf`. La transcripción y comparación permanecen en `src/engine/cards.js` y `CARD-CATALOG.md`.
- Última validación reportada (no ejecutada ahora): `npm test` terminó con código 0 y registró 166 pruebas; `node --test test/cards.test.js` terminó con código 0, `3/3`.

## Tandas aprobadas e implementadas

- Daoiz y Tropas de élite: bonus de Resolución con objetivo y limpieza al cerrar la fase.
- Artillería y Presos: bloqueo dinámico/inmunidad y exención selectiva, incluida la protección del flujo de Movimiento y Resolución.
- Velarde y Soldados: reclutamiento español exacto, con reservas y límites vigentes.
- Órdenes de Napoleón: reclutamiento francés exacto durante Movimiento, sin alterar órdenes ni reservas de puertas.
- Cancelaciones y compatibilidad legacy: Heroínas, Órdenes interceptadas, Desorden y Paz…; `orderId` estable, decisiones pendientes obligatorias y restauración conservadora de partidas antiguas.
- Manolas: cancelación de una entrada francesa externa a la zona 20.
- Tiesto mortal: elección francesa obligatoria, conservación de una unidad en el origen y estado serializable.
- Ruiz, Alcalde y Fusilamientos: combinación atómica, revelación automática de Fusilamientos y victoria inmediata al umbral.
- Murat: hasta cinco agrupaciones francesas por origen, con órdenes condicionadas y poda atómica si no se juega.
- Caballería: ruta explícita origen→intermedia→destino, una orden/grupo de hasta 3 unidades, validación dinámica y restauración.
- Fuego cerrado: segunda Resolución solo de la zona elegida, sin repetir Movimiento ni consumos duplicados.

El flujo protege las operaciones de Movimiento/Resolución: las elecciones pendientes bloquean el avance, las mutaciones relevantes son atómicas y `toJSON`/`fromJSON` conserva o rechaza estados ambiguos sin inferencias silenciosas.

## Implementación web confirmada

- El acompañante web local para el tablero físico permite a dos personas jugar en modo hot-seat desde un único dispositivo, con un mapa esquemático, edición y confirmación privada de órdenes, y revelación solo después de que ambas personas confirman. El movimiento y las bajas los calcula el motor.
- Incluye instrucciones completas en orden por turno y fase, además de la confirmación física. Se arranca con `npm start` y se accede en `http://localhost:4173`.
- La privacidad es visual para el uso compartido del dispositivo; no es una medida de seguridad frente a DevTools. Las cartas no están automatizadas por completo. El bot queda para el futuro y el juego online queda fuera del alcance actual.
- La implementación corresponde al commit `b70acc9`, ya subido a `origin/main` en GitHub (`drodre/2demayo`). Esta actualización documental no implica subir cambios.

## Deuda y pendientes confirmados

1. ~~Prioridad documental~~ Corregido: `CARD-CATALOG.md` ya refleja que el motor aplica la protección de Molina también durante la Resolución del turno siguiente (T+1) y la retira después de esa Resolución.
2. Completion de cartas `partial` (autorizado e implementado):
   - **Molina:** jugable ahora en Movimiento y/o Resolución; verifica el límite impreso de 2 unidades (un objetivo inválido no consume la carta). Jugada en Movimiento protege la Resolución de T y la de T+1; jugada en Resolución protege solo esa Resolución y expira al aplicarla. Sigue `partial` solo por la interpretación de «elude la Resolución» pendiente de confirmación (el motor evita las bajas españolas en vez de omitir la zona).
   - **Colaboración:** ahora `implemented`. Descarta al azar con el RNG con semilla de la partida por defecto; `discardCardId` se conserva como override explícito de compatibilidad y se valida antes de consumir la carta.
   - **Turba:** ahora `implemented`. Sin diferencia funcional con el impreso (ES «Revela» / EN «Play»): juego inmediato en Preparación y división en el Movimiento de ese mismo turno.
3. `CARD-CATALOG.md` conserva la deuda documental restante de sus estados/comparaciones; no se corrige en esta tarea.

## Próximos opcionales (no comprometidos)

- Recorrido interactivo en navegador de la implementación web.
- Verificación adicional del reglamento físico y de hipótesis aún señaladas en `DEVELOPMENT.md`.
- ~~Completar diferencias funcionales de cartas `partial`~~ Hecho con autorización explícita (ver deuda 2); solo queda la interpretación de «elude» de Molina pendiente de confirmación.

## Evidencia de corrección

- `npm test`: 166 pruebas (158 anteriores + 8 nuevas de Molina y Colaboración).
- Regresión de instrucciones: una prueba con 13 instrucciones.
- Revisión de la corrección: aprobada.
- Recorrido interactivo en navegador: pendiente.

## Rutas de referencia

- Motor: `src/engine/`
- Tablero: `src/engine/board.js`
- Cartas: `src/engine/cards.js`
- Documentación de desarrollo: `DEVELOPMENT.md`
- Catálogo físico: `CARD-CATALOG.md`
- Pruebas relevantes: `test/cards.test.js`, `test/rules.test.js`, `test/movement-compatibility.test.js`, `test/artilleria-presos.test.js`, `test/cancellation-cards.test.js`, `test/tiesto-legrand.test.js`, `test/murat.test.js`, `test/caballeria.test.js`, `test/fuego-cerrado.test.js`
