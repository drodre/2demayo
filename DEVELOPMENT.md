# Desarrollo — Motor "2 de Mayo"

Estado: **esqueleto del motor funcional**. El catálogo físico de cartas está
verificado; queda completar la compatibilidad de los efectos pendientes (ver §5).

## 1. Estructura del proyecto

```
2demayo/
├── 2_de_Mayo_Rulebook_English.pdf   # reglamento original
├── REGLAS-EXTRAIDAS.md              # reglas extraídas y estructuradas (con huecos marcados)
├── DEVELOPMENT.md                   # este fichero
├── assets/                          # imágenes descargadas (caja del juego)
├── package.json                     # sin dependencias; npm test → node --test
├── src/engine/
│   ├── index.js                     # punto de entrada (reexporta todo)
│   ├── constants.js                 # constantes del juego (turnos, límites, despliegue…)
│   ├── board.js                     # tablero físico: 21 áreas, adyacencias y referencias visuales
│   ├── cards.js                     # catálogo verificado: datos impresos + compatibilidad
│   ├── orders.js                    # constructores de órdenes (order, enterOrder)
│   ├── rng.js                       # PRNG con semilla (partidas reproducibles)
│   └── game.js                      # clase Game: máquina de estados + reglas
└── test/
    ├── rules.test.js                # tests unitarios por regla del rulebook
    └── example-of-play.test.js      # reproduce los turnos 1-2 del "Example of Play"
```

**Diseño data-driven:** el motor (máquina de estados) está separado de los datos
(tablero/adyacencias en `board.js`, cartas en `cards.js`). Cuando lleguen las fotos
del juego físico, se actualizan esos dos ficheros sin tocar la lógica del juego.

El estado del juego (`game.state`) es un POJO serializable (`toJSON`/`fromJSON`)
para poder guardar partidas y montar luego una UI (web/móvil) encima.

## 2. Qué reglas están implementadas

- [x] Despliegue inicial (francés, español, reservas por puerta, cubos de reclutamiento).
- [x] Cartas iniciales del turno 1 (José Blas para España; elección Artillería/Murat
      para Francia, con juego inmediato opcional).
- [x] Fase de Preparación: robadura + regla de denegar la robadura (≥3 cartas menos).
- [x] Fase de Órdenes: escritura/validación de órdenes
      (adyacencia, límite de 2 órdenes francesas con excepción 14/15/16,
      entradas de reservas desde turno 3 que cuentan como orden,
      órdenes C explícitas de Caballería con intermedia y doble adyacencia,
      indivisibilidad española salvo La Turba, prohibición francesa de salir
      de zona contestada). Las órdenes francesas adicionales pueden marcarse
      explícitamente `conditionedOn: 'murat'`; no revelan la carta ni alteran
      el límite ordinario si Murat no se juega.
- [x] Fase de Movimiento: revelación simultánea → ejecución.
      - El español ejecuta primero y puede "congelar" grupos franceses
        (zona contestada dinámicamente).
      - Salir de zona contestada: español deja la mitad (redondeo arriba);
        francés nunca. José Blas Molina exime de ambas.
      - Choques cara a cara (swaps): gana el que compromete más cubos;
        empate → iniciativa (español por defecto).
      - Asignación de cubos franceses por orden (≥1 por orden, todas se cumplen,
        total ≤ grupo; si no → se cancela el paquete entero).
      - Artillería dinámica: si Francia controla 15 y 16 bloquea entradas españolas a ambas y 9↔17; Presos solo exime una orden anunciada.
      - Reservas francesas: entrada, consumo y límite.
- [x] Fase de Resolución: fuerza = cubos + cartas; Artillería da +2 e inmunidad
      de bajas francesas en 10; bajas por relación de fuerzas (floor(fuerte/débil),
      limitado a los cubos del grupo débil); zonas contestadas se resuelven aunque
      nadie se haya movido; protección José Blas.
- [x] Fuego Cerrado: Francia elige una zona en contienda durante la ventana de
      Resolución (`playCard(..., { area })`). Tras la pasada normal, solo repite
      esa zona si conserva ambos bandos efectivos; no repite Movimiento, turno ni
      cartas. Presos sigue omitiendo la zona, Artillería/inmunidades y bonus de
      fase se aplican también en la segunda pasada, y las bajas de ambas pasadas
      alimentan iniciativa/Ruiz sin consumir efectos dos veces.
- [x] Iniciativa (quién eliminó más; empate → español) y su efecto en empates.
- [x] Expiración de efectos por turno (José Blas Molina y Soriano, La turba se dispersa, Presos de la Cárcel Real y bonus de Resolución).
- [x] Victoria al final del turno 10 (3 condiciones) + umbral modificable por cartas.
- [x] Cartas implementadas: José Blas Molina y Soriano (protección), Colaboración (descarto),
      La turba se dispersa (división española), Presos de la Cárcel Real (exención selectiva en
      Movimiento), Capitán Luis Daoiz y Tropas de élite (+1 a agrupación elegida en Resolución),
      Órdenes de Napoleón (reclutamiento francés exacto en Movimiento), Mariscal
      Murat (hasta 5 agrupaciones francesas en Movimiento), Capitán Pedro Velarde y Los soldados
      se escapan de los cuarteles (reclutamiento español exacto), Jacinto Ruiz/Alcalde (umbral, hipótesis),
      y las cuatro cancelaciones autorizadas: Las Heroínas del 2 de Mayo, Órdenes interceptadas,
      Desorden y Paz, paz... que todo esta compuesto; Un tiesto mata al hijo del General Legrand (elección francesa y conservación de 1 unidad);
      Caballería (una C de hasta 3, ruta explícita de dos tramos, fuera del cupo).

## 3. Interpretaciones e hipótesis (VERIFICAR con el juego físico)

1. **Tablero físico** (`board.js`): contiene las 21 áreas y los pares de borde
   compartido extraídos de `tablero-1.png`. El enlace de juego 7↔9 se conserva
   porque aparece como movimiento legal en `rulebook.txt` (líneas 601 y 644),
   aunque no se identificó un borde visual equivalente. `BOARD_LOCATIONS` expone
   referencias visuales y rótulos exteriores para una futura representación
   digital; no sustituye los nombres oficiales ni las puertas reglamentarias.
2. **Artillería**: se juega en Preparación y queda visible permanentemente. Da
   +2 de fuerza francesa en 10, hace inmunes a las bajas los cubos franceses de
   10, y solo bloquea mientras Francia controla simultáneamente 15 y 16: entradas
   españolas a 15/16 y el enlace 9↔17 en ambos sentidos. Se evalúa al ejecutar
   Movimiento, no al escribir órdenes, y no afecta rutas ni órdenes francesas.
3. **Mariscal Murat**: la elección inicial del turno 1 puede guardarse, pero
   solo Artillería admite juego inmediato. Murat se juega en Movimiento desde
   el turno 3 inclusive y antes de ejecutar. Una orden adicional debe declararse
   al escribir órdenes como `conditionedOn: 'murat'`; queda preparada pero no
   revela mano ni efecto. Si Murat no se juega, esas órdenes se eliminan
   atómicamente sin mover cubos, consumir reservas, afectar swaps, Presos,
   cancelaciones o Tiesto. Si se juega, se cuentan agrupaciones por origen
   francés interior distinto: múltiples órdenes de un grupo cuentan una vez,
   y un destino no crea otro grupo; las entradas externas siguen siendo órdenes
   y consumen sus reservas, pero no son agrupaciones. El límite de 5 convive
   con las validaciones ordinarias (adyacencia, no salir de zona contestada,
   mínimo por asignación, reservas y excepciones de 14/15/16). Una jugada
   inválida por turno, objetivo o sexto origen no consume Murat ni muta estado.
3. **Caballería**: `cavalryOrder(from, via, to)` es la forma canónica y conserva
   la ruta explícita; también se acepta `order(..., { cavalry: true, via,
   conditionedOn: 'caballeria' })`. La intermedia no es destino: debe estar libre
   de españoles al ejecutar y ambas adyacencias se validan al escribir. La carta
   se juega tras revelar, elige una sola C/grupo, exige grupo efectivo completo de
   1–3 y no cuenta para el límite francés. Si no se juega, la orden condicionada
   se poda atómicamente; si el español contesta el origen u ocupa la intermedia
   durante la proyección dinámica, falla el paquete francés sin mutación parcial.
   No se permiten rutas inferidas, divisiones ni duplicados; la selección y las
   asignaciones se conservan por `orderId` al cancelar/restaurar.
4. **Presos**: se anuncia en Movimiento antes de ejecutar, antes del turno 9,
   con `{ area: 15|16, groupArea, omitResolution? }` (o `order` explícito).
   `groupArea` debe identificar una única orden española existente hacia ese
   destino; la agrupación seleccionada debe tener como máximo 2 efectivos tanto
   al anunciar como al ejecutar la orden. Si una orden previa la hace crecer a
   3+, se cancela el paquete español: no se divide automáticamente y Presos no
   habilita un swap ni `omitResolution`; si no había bloqueo de Artillería, se
   conserva la semántica normal de cancelación de órdenes inválidas. Un anuncio
   inválido no consume la carta. La exención es solo para esa orden/destino; no
   desbloquea la otra zona ni 9↔17. La validación española sigue impidiendo
   dividir implícitamente un grupo salvo La Turba.
   `omitResolution` es opcional y solo salta la Resolución de la zona elegida en ese turno cuando la exención se ejecuta válidamente. La carta queda anunciada pero no activa hasta entonces: un paquete cancelado o un swap perdido no omite Resolución. El límite de 1–2 se calcula con efectivos proyectados en el orden de ejecución (por eso 1→2 entra y 1→3 cancela el paquete), sin dividir implícitamente.
4. **Fórmula de bajas** (CONFIRMADA con `2_mayo_rules.pdf`, Phase 4 «Resolution»):
   `min(floor(fuerte/débil), cubos_del_debil)` cuando hay diferencia. El texto
   del reglamento dice, literalmente:
   - «If a group has one more Strength Point than his opponent's group, but less
     than twice as many Strength Points than his opponent's group in a contested
     area, a cube is subtracted from the weakest group.»
   - «If a group has twice the strength of an opponent's, two cubes are removed
     from the weakest group.»
   - «If a group has three times the number of cubes, then three cubes are
     removed and so on.»
   - «If the groups have the same number of cubes, neither group suffers
     elimination of any cubes.»

   Es decir: `floor(fuerte/débil)` replicado a todos los casos (uno → 1, el
   doble → 2, el triple → 3, «and so on»). El límite `cubos_del_debil` no lo
   cita el texto, pero es necesario porque la fuerza incluye bonificaciones de
   cartas y no pueden eliminarse más cubos de los que hay («cubes are removed
   from the weakest group»).

   **La hipótesis previa queda confirmada; no hay cambio en el motor.**
5. **Asignación francesa** (revisado con `2_mayo_rules.pdf`, Phase 3): el
   reglamento dice literalmente «The French player chooses the number of cubes
   executing each individual order **after the Spanish movement orders are
   complete**». La implementación elige antes de ejecutar (ver `game.js`), lo que
   es una **desviación deliberada** para poder resolver los choques (swaps). El
   texto también confirma que el choque lo gana «el que ejecuta el movimiento
   **con más cubos**» (no el grupo entero), y así está implementado
   (`moving > fC` → español, `fC > moving` → francés, empate → iniciativa). Como los compromisos españoles son deterministas
   (grupo completo, o nº explícito con La Turba), se resuelven los swaps con esos
   compromisos y el resto se valida contra el tablero post-español. Las cartas de
   Movimiento se anuncian después de revelar órdenes y antes de `executeMovement()`;
   así Órdenes de Napoleón no altera retroactivamente órdenes ya reveladas.
   Consecuencia: un español que entre en el área de un grupo francés con orden
   cancela el paquete francés entero ("se cancela el paquete de órdenes"). Si
   una orden resulta imposible durante la ejecución web de Movimiento, la
   sesión hace rollback atómico al snapshot inmediatamente anterior a ejecutar
   Movimiento: revierte los cambios de ese intento (tablero, reservas, órdenes,
   RNG y marcas de confirmación recuperables), pero conserva las cartas ya
   jugadas, sus efectos y las decisiones previas. El diagnóstico se conserva
   sin dejar movimientos ni eventos públicos fantasma; el motor no web mantiene su
   semántica propia.

   Hay dos transiciones distintas. El rollback del intento es automático y
   solo deshace los cambios de la ejecución fallida. Volver a Órdenes con
   consentimiento exige aceptación bilateral y restaura el snapshot anterior a
   revelar/jugar: repone las cartas y los efectos según ese snapshot, sin borrar
   el conocimiento ya adquirido. En ambos casos los dos bandos deciden de
   nuevo; nunca se pierde nada silenciosamente.
6. **Denegar la robadura** (CONFIRMADA con `2_mayo_rules.pdf`, Phase 1): el texto
   dice literalmente «If a player has exactly three less cards than his opponent,
   he **either draws a card (and his opponent can draw a card) or denies his
   opponent the benefit of drawing a card**». Es exactamente la elección
   excluyente implementada: quien deniega no roba en esa Preparación y el rival
   tampoco. La condición «three less (or four, or five less, etc.)» coincide con
   `canDenyDraw` (`mano rival − propia ≥ 3`).
7. **Jacinto Ruiz / El Alcalde de Móstoles / Fusilamientos**: Ruiz no habilita
   nada solo y Alcalde no es una jugada independiente. La API atómica
   `activateSpanishVictory(['jacinto_ruiz', 'alcalde_mostoles'])` consume ambas
   cartas de la mano; si Fusilamientos ya fue revelada, también admite
   `activateSpanishVictory(['jacinto_ruiz'])`. Se permite la activación en
   cualquier fase activa porque ninguna de estas cartas imprime fase. La
   activación gana inmediatamente con 3 bajas francesas acumuladas; si todavía
   no hay 3, la tercera baja contabilizada por Resolución gana inmediatamente,
   sin avanzar fase/turno ni reemplazar el resultado. Fusilamientos se revela
   automáticamente al robar, queda en `inPlay.french` de forma permanente y no
   entra en mano ni se descarta.
8. **Reclutamiento autorizado**: en Preparación, **Capitán Pedro Velarde** exige elegir 2,
   3 o 4 con al menos una unidad española y coloca exactamente 1 unidad,
   consumiendo 1 reserva roja. **Los soldados se escapan de los cuarteles** exige
   elegir cualquier zona (incluida una vacía), coloca exactamente 1 unidad y
   consume 1 reserva roja; ambas cartas se validan antes de consumir la carta y
   solo Soldados tiene límite, hasta el turno 6 inclusive. **Órdenes de Napoleón**
   se anuncia en Movimiento, después de revelar las órdenes y antes de ejecutarlas:
   exige una zona explícita válida, incluso vacía, coloca exactamente 1 unidad
   francesa y consume la única reserva azul. No consume reservas de puertas ni
   cupo de órdenes francés. No existe fallback de destino: la elección es
   obligatoria; los IDs, mazos, selección inicial y restauración se conservan.
9. **Inconsistencia del Example of Play (turno 5)**: el francés mueve 6 cubos
   desde el área 15 cuando solo tenía 5 disponibles. Por eso el test de
   integración solo reproduce los turnos 1-2 (consistentes).
10. **Barajado**: el rulebook dice "Each player shuffles the opponent's deck"
   (cada baraja el mazo del rival). Implementado así (mazo propio barajado al
   inicio por el propio motor con semilla). Verificar si es errata.
11. **Un cubo no puede moverse dos veces por turno** (texto del reglamento,
    Phase 3): «Cubes may not move more than once per turn (exception: the
    French card Caballeria). In other words, the orders 4-5, 5-7 could not
    move two cubes from Area 4 to 5 and then move the same two cubes from
    Area 5 to Area 7.» **La implementación permite la cadena** (ver
    `game.js`: «Las órdenes españolas se proyectan secuencialmente; por eso una
    misma agrupación puede recorrer una cadena de órdenes en este turno»), y hay
    tests que dependen de ello (Presos). Es una **discrepancia abierta**
    registrada como `HALLAZGOS.md` `E3.2`: no se corrige sin decidir primero si
    se aplica la letra del reglamento.

12. **Cancelaciones autorizadas**: se juegan en Movimiento después de revelar y
   antes de ejecutar. Las órdenes reciben `orderId` estable. Las "Manolas" de la Puerta de Toledo exigen
   `{ orderId, spanishArea }` y cancela solo una entrada francesa externa
   (`enter: true`) a la zona 20; Las Heroínas del 2 de Mayo cancela una española,
   Órdenes interceptadas una francesa antes del turno 10, y Paz, paz... que todo esta compuesto una española solo en el turno 10.
   Desorden se juega por Francia pero deja una decisión pendiente para España:
   `chooseDisorderOrder('spanish', { orderId })`; mientras exista,
   `executeMovement()` y `resolve()` lanzan error. El silencio no elige y
   Francia no puede suministrar el objetivo. Durante esa ventana se bloquean
   las otras cancelaciones antes de consumir la carta, para que la lista de
   candidatas no quede obsoleta.
12. **Las "Manolas" de la Puerta de Toledo y ubicación española**: el texto impreso y el rulebook no dicen
   que la unidad o agrupación española tenga que estar en la zona 20. El ejemplo
   de juego solo señala que Phil mantuvo un cubo en la zona 20 y no especifica
   una ubicación de Manolas. Se exige, no obstante, seleccionar explícitamente
   una zona con presencia española (`spanishArea`) para representar la
   “unidad/agrupación española”, sin inventar una restricción de ubicación. La entrada cancelada se elimina
   antes de ejecutar; no coloca cubos ni consume reservas de la puerta, y las
   órdenes/asignaciones supervivientes se conservan por identidad estable.
14. **Un tiesto mata al hijo del General Legrand**: España lo juega en Movimiento después de revelar y antes de ejecutar. Solo son elegibles grupos franceses del tablero (`enter: false`) con una orden de movimiento y al menos 2 unidades; Francia elige por un `orderId` de esa agrupación. La elección se guarda como `effects.tiestoPending` y bloquea Movimiento/Resolución hasta resolverse. Para evitar eludirlo con división o reasignación, todas las órdenes del origen deben recibir exactamente grupo−1 cubos en conjunto (cada orden sigue necesitando al menos 1), de modo que queda exactamente 1 en el origen. Una sola unidad, una doble orden imposible o una asignación incompatible no es elegible/puede ejecutar. La carta no elimina cubos, no consume reservas y no se aplica retroactivamente; el estado pendiente se valida al restaurar.

14. **Caballería e interacción simultánea**: la intermedia se comprueba sobre
    el tablero posterior al movimiento español, pero no se convierte en una parada
    ni en un combate separado. El destino participa en swaps como una llegada normal.
    La carta no abre un bypass de Artillería/Presos, no autoriza entradas externas
    y se limpia al cerrar el turno. Una partida guardada conserva `caballeriaPending`;
    una selección obsoleta se rechaza.

13. **Entradas externas y las demás cartas**: aunque el reglamento dice que
   entrar desde fuera cuenta como orden de movimiento, las otras cuatro cartas
   de cancelación hablan de órdenes de una agrupación (y España no tiene
   entradas externas). `enter: true` se excluye de sus candidatas; Manolas es
   la única carta que admite una entrada, y solo a 20.

## 4. Catálogo físico verificado

La transcripción y la comparación carta por carta están en
[`CARD-CATALOG.md`](CARD-CATALOG.md). `src/engine/cards.js` conserva separados
los datos impresos (`printed`) de los campos que consume el motor. Cada carta
está clasificada como `implemented`, `partial` o `pending`; `partial` indica que
el motor solo cubre una parte o una interpretación previa, no que falte la
referencia física.

La comparación usa `bando_español.pdf`, `bando_frances.pdf` y los PNG revisados
en `assets/`. Las diferencias bilingües explícitas y las ambigüedades están
anotadas por carta en ese catálogo.

## 5. Próximos pasos de compatibilidad

1. **Tablero**: `board.js` ya incorpora la red del tablero físico, la discrepancia
   7↔9 y los datos de ubicación. Queda pendiente cualquier transcripción de
   nombres oficiales que el tablero no permita verificar con seguridad.
2. **Cartas**: implementar únicamente los efectos clasificados como `pending` o
   completar los `partial`, después de acordar cómo representarlos en el motor.
   Las tandas autorizadas ya cubren Daoiz/Tropas de élite y Órdenes de Napoleón y,
   en esta segunda tanda, Artillería y Presos; el resto no altera órdenes ni reservas.
3. **Reglamento físico**: la **fórmula de bajas queda confirmada** con
   `2_mayo_rules.pdf` (§3.4). Queda por verificar lo demás de §3 (Artillería,
   denegación de robadura).
4. Después: UI web (mapa SVG clicable, escritura de órdenes ocultas, revelación
   simultánea), modos hot-seat / online.

## 6. Alcance web local hot-seat

La interfaz local mantiene mano y borradores en `privateModel(bando)` y solo
publica tablero, fases, órdenes ya reveladas, decisiones pendientes (actor e
`orderId`) y eventos públicos. El relevo cambia de bando sin mostrar la mano
rival ni cartas no jugadas. Tras revelar órdenes existe una ventana de
Movimiento: cada bando puede jugar sus cartas, resolver la decisión que le
corresponda y confirmar; el Movimiento no se ejecuta hasta ambas confirmaciones.
Tras abrir Resolución existe la misma ventana para Daoiz, Tropas de élite,
José Blas Molina y Fuego Cerrado; las bajas solo se aplican después de ambas
confirmaciones y de la sincronización física.

Matriz carta → control web:

| Carta/efecto | Control y objetivo |
|---|---|
| José Blas Molina y Soriano | zona con españoles (máximo 2), en Movimiento o Resolución |
| Presos de la Cárcel Real | zona 15/16 + orden española identificada |
| Las "Manolas" / cancelaciones | orden revelada por `orderId` + zona española cuando procede |
| Un tiesto / Desorden | decisión pendiente con selector solo para Francia/España respectivamente |
| Mariscal Murat / Caballería | órdenes condicionadas en borrador; carta y `orderId` después de revelar |
| Órdenes de Napoleón | zona explícita, incluso vacía |
| Capitán Luis Daoiz / Tropas de élite / Fuego Cerrado | zona contestada (Daoiz además 2, 3 o 4) durante Resolución |
| Teniente Jacinto Ruiz | acción atómica con El Alcalde de Móstoles o con Fusilamientos revelada |

Los controles construyen objetivos explícitos y delegan validación al motor;
un fallo no consume carta, confirmación ni borrador. El botón de flujo normal sin
cartas conserva el camino Preparación → Órdenes → Movimiento → Resolución.

## 7. Compatibilidad y pruebas focalizadas

Las cancelaciones eliminan la orden antes de cualquier simulación, no revierten
movimientos ya ejecutados y no cambian asignaciones ajenas. Las asignaciones
francesas se remapean por `orderId`; una orden cancelada no puede hacer que sus
cubos se asignen a otra. Las asignaciones antiguas sin `orderId` se normalizan
capturando su identidad antes del `splice`, conservando las supervivientes y
soltando la cancelada. Una selección de Presos que apunte a la orden cancelada
se invalida, evitando una restauración o una omisión de Resolución incorrecta.
Mientras Desorden está pendiente, las otras cancelaciones se rechazan antes de
consumir carta; una restauración también rechaza una elección cuyo conjunto de
IDs ya no coincida con las órdenes guardadas.

API de cancelación:
- `playCard('spanish', 'heroinas', { orderId })`.
- `playCard('spanish', 'ordenes_interceptadas', { orderId })`.
- `playCard('french', 'paz_paz', { orderId })` (turno 10).
- `playCard('french', 'desorden')`, seguido obligatoriamente por
  `chooseDisorderOrder('spanish', { orderId })` si hay candidatas.

`orderId` se obtiene de `game.state.orders[side][i].orderId` después de
`startMovement()`. Los índices siguen existiendo para compatibilidad interna,
pero no son la identidad de una orden cancelable.

`test/cards.test.js` comprueba el catálogo y helpers; `test/artilleria-presos.test.js`
cubre inmunidad/+2, bloqueo dinámico, exención selectiva, omisión, consumo e
inválidas; `test/cancellation-cards.test.js` cubre las cuatro cancelaciones,
restricciones, consumo, elección pendiente y serialización; `test/tiesto-legrand.test.js`
cubre actor/timing, elegibilidad, conservación efectiva, doble orden/asignación,
ninguna baja/reserva, interacciones y guardar/restaurar. No se ejecutó la suite
en esta fase; el tester debe hacerlo.

### Política de restauración de partidas antiguas

Las partidas nuevas incluyen `movementExecuted`. Para una partida antigua que
no tenga ese campo, `fromJSON()` solo infiere Movimiento ejecutado en
Resolución o Fin de partida cuando no conserva órdenes ni asignaciones. Si la
carga antigua está en Movimiento o Resolución y aún contiene órdenes o
asignaciones, el estado es ambiguo (no se puede saber si ya se consumieron) y
se rechaza explícitamente. No se repiten ni se omiten órdenes de forma
silenciosa. Las cargas actuales conservan el valor explícito, incluidos los
bonus de Resolución.

## 6b. Bots en el acompañante web

Los bots viven en `src/bots/` (lógica y políticas) y `src/web/bot-controller.js`
(integración con la UI). Su documentación completa está en `BOTS-PLAN.md`.

Lo esencial:

- **Privacidad**: el bot decide con una `Observation` construida a partir de
  `publicModel()` + su `privateModel(side)`. No lee `game.state`. `assertFair()`
  audita cada observación antes de decidir.
- **Decisión**: siempre por simulación real del motor sobre una copia
  (`Game.fromJSON` + `forkGame`), nunca duplicando reglas.
- **Fases**: `smartPolicy` cubre Órdenes (búsqueda con delta), Movimiento
  (cartas con objetivo simulado + asignación elegida) y Resolución (cartas
  elegidas por sus bajas). La división en módulos está en `BOTS-PLAN.md` §18.
- **UI**: panel «Jugadores» con perfil por bando y semilla. La etiqueta pública
  indica quién juega; la zona privada de un bando con bot no se renderiza.

## 7. Cómo ejecutar los tests

```bash
npm test        # node --test
```
