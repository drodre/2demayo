# Progreso del motor — 2 de Mayo

## Estado confirmado

- El mapa de `tablero.pdf` está incorporado en `src/engine/board.js`: 21 áreas, referencias visuales y adyacencias digitales. Se conserva `7↔9` por reglamento. La Puerta de Atocha aparece como referencia visual a la derecha del área 13 y fuera del recinto; la entrada reglamentaria sigue siendo la 16. La leyenda recortada no se reconstruyó.
- Se catalogaron 22 cartas impresas, 11 por bando, a partir de `bando_español.pdf` y `bando_frances.pdf`. La transcripción y comparación permanecen en `src/engine/cards.js` y `CARD-CATALOG.md`.
- Última validación reportada (no ejecutada ahora): `npm test` terminó con código 0 y registró 166 pruebas; `node --test test/cards.test.js` terminó con código 0, `3/3`.

## Tandas aprobadas e implementadas

- Capitán Luis Daoiz y Tropas de élite: bonus de Resolución con objetivo y limpieza al cerrar la fase.
- Artillería y Presos de la Cárcel Real: bloqueo dinámico/inmunidad y exención selectiva, incluida la protección del flujo de Movimiento y Resolución.
- Capitán Pedro Velarde y Los soldados se escapan de los cuarteles: reclutamiento español exacto, con reservas y límites vigentes.
- Órdenes de Napoleón: reclutamiento francés exacto durante Movimiento, sin alterar órdenes ni reservas de puertas.
- Cancelaciones y compatibilidad legacy: Las Heroínas del 2 de Mayo, Órdenes interceptadas, Desorden y Paz, paz... que todo esta compuesto; `orderId` estable, decisiones pendientes obligatorias y restauración conservadora de partidas antiguas.
- Las "Manolas" de la Puerta de Toledo: cancelación de una entrada francesa externa a la zona 20.
- Un tiesto mata al hijo del General Legrand: elección francesa obligatoria, conservación de una unidad en el origen y estado serializable.
- Teniente Jacinto Ruiz, El Alcalde de Móstoles y Fusilamientos: combinación atómica, revelación automática de Fusilamientos y victoria inmediata al umbral.
- Mariscal Murat: hasta cinco agrupaciones francesas por origen, con órdenes condicionadas y poda atómica si no se juega.
- Caballería: ruta explícita origen→intermedia→destino, una orden/grupo de hasta 3 unidades, validación dinámica y restauración.
- Fuego cerrado: segunda Resolución solo de la zona elegida, sin repetir Movimiento ni consumos duplicados.

El flujo protege las operaciones de Movimiento/Resolución: las elecciones pendientes bloquean el avance, las mutaciones relevantes son atómicas y `toJSON`/`fromJSON` conserva o rechaza estados ambiguos sin inferencias silenciosas.

## Implementación web confirmada

- El acompañante web local para el tablero físico permite a dos personas jugar en modo hot-seat desde un único dispositivo, con un mapa esquemático, edición y confirmación privada de órdenes, y revelación solo después de que ambas personas confirman. El movimiento y las bajas los calcula el motor.
- Incluye instrucciones completas en orden por turno y fase, además de la confirmación física. Se arranca con `npm start` y se accede en `http://localhost:4173`.
- La privacidad es visual para el uso compartido del dispositivo; no es una medida de seguridad frente a DevTools. Las cartas no están automatizadas por completo. El bot queda para el futuro y el juego online queda fuera del alcance actual.
- La implementación corresponde al commit `b70acc9`, ya subido a `origin/main` en GitHub (`drodre/2demayo`). Esta actualización documental no implica subir cambios.

## Deuda y pendientes confirmados

1. ~~Prioridad documental~~ Corregido: el catálogo refleja que Molina protege solo la Resolución de T y conserva el permiso de salida completa para el Movimiento de T+1, también si se juega en Resolución de T; un grupo que permanezca puede sufrir bajas en T+1.
2. Revisión de las cinco cartas confirmadas:
   - **Molina:** protege de bajas en la Resolución de T y conserva la salida completa de zona contestada para el Movimiento de T+1, sin omitir la zona.
   - **Presos, Artillería y La turba se dispersa:** efectos acordados implementados y reflejados en el catálogo.
   - **Colaboración:** descarte siempre aleatorio con RNG sembrado, incluida la mano vacía; `discardCardId` legado se ignora para impedir selección forzada.
3. El catálogo queda en 22 `implemented`, 0 `partial` y 0 `pending`. Los pendientes de reglamento y las mejoras ya existentes se mantienen diferenciados; no se automatizan cartas nuevas ni se reescribe el historial de pruebas.

## Próximos opcionales (no comprometidos)

- Recorrido interactivo en navegador de la implementación web.
- Verificación adicional del reglamento físico y de hipótesis aún señaladas en `DEVELOPMENT.md`.
- Revisar, si aparece una fuente más precisa, cualquier detalle restante de Colaboración/Turba y la interpretación de «elude» de Molina. No se amplía a verificaciones opcionales de `DEVELOPMENT.md`.

## Evidencia de corrección

- `npm test`: 172 pruebas, 172 pasadas (incluye regresiones de Molina, Turba, cartas inmediatas y flujo web de Preparación).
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
