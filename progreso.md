# Progreso del motor — 2 de Mayo

## Estado confirmado

- El mapa de `tablero.pdf` está incorporado en `src/engine/board.js`: 21 áreas, referencias visuales y adyacencias digitales. Se conserva `7↔9` por reglamento. La Puerta de Atocha aparece como referencia visual a la derecha del área 13 y fuera del recinto; la entrada reglamentaria sigue siendo la 16. La leyenda recortada no se reconstruyó.
- Se catalogaron 22 cartas impresas, 11 por bando, a partir de `bando_español.pdf` y `bando_frances.pdf`. La transcripción y comparación permanecen en `src/engine/cards.js` y `CARD-CATALOG.md`.
- Última validación reportada (no ejecutada ahora): `npm test` terminó con código 0, `152/152`; `node --test test/cards.test.js` terminó con código 0, `3/3`.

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

## Deuda y pendientes confirmados

1. **Prioridad documental:** El motor aplica la protección de Molina también durante la Resolución del turno siguiente (T+1) y la limpia después de esa Resolución; `CARD-CATALOG.md` todavía dice que expira antes y queda pendiente corregir esa frase.
2. Mantener documentadas como `partial` estas cartas, sin ajustar funcionalidad salvo autorización explícita:
   - **Molina:** el motor solo permite jugarla en Movimiento; no valida el máximo impreso de 2 unidades; no omite la Resolución, sino que evita las bajas españolas de la zona protegida. Conserva el permiso de salida completa para el Movimiento siguiente.
   - **Colaboración:** el impreso exige descartar una carta española al azar; el runtime exige juego inmediato, pero permite seleccionar qué carta descartar por compatibilidad previa.
   - **Turba:** el texto español dice «Revela esta carta inmediatamente» y el inglés «Play this card immediately»; el motor la juega en Preparación y permite una sola división en el Movimiento de ese mismo turno.
3. `CARD-CATALOG.md` conserva la deuda documental restante de sus estados/comparaciones; no se corrige en esta tarea.

## Próximos opcionales (no comprometidos)

- UI web (mapa clicable, escritura oculta de órdenes y revelación simultánea).
- Verificación adicional del reglamento físico y de hipótesis aún señaladas en `DEVELOPMENT.md`.
- Completar diferencias funcionales de cartas `partial` solo tras autorización explícita.

## Rutas de referencia

- Motor: `src/engine/`
- Tablero: `src/engine/board.js`
- Cartas: `src/engine/cards.js`
- Documentación de desarrollo: `DEVELOPMENT.md`
- Catálogo físico: `CARD-CATALOG.md`
- Pruebas relevantes: `test/cards.test.js`, `test/rules.test.js`, `test/movement-compatibility.test.js`, `test/artilleria-presos.test.js`, `test/cancellation-cards.test.js`, `test/tiesto-legrand.test.js`, `test/murat.test.js`, `test/caballeria.test.js`, `test/fuego-cerrado.test.js`
