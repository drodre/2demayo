# Catálogo físico verificado de cartas

Fuente común: `bando_español.pdf`, `bando_frances.pdf` y PNG revisados en
`assets/`. La transcripción de contenido está en `CARDS[id].printed` en
`src/engine/cards.js`; el campo `catalogStatus` compara ese texto con lo que
consume hoy el motor. `implemented` significa compatible con la representación
actual; `partial` significa que solo parte del texto está modelada; `pending`
significa que el texto está catalogado pero no se ha añadido una nueva regla.
Actualmente hay 22 cartas `implemented`, ninguna `partial` y ninguna `pending`;  los
estados describen cobertura del motor, no el grado de automatización de cartas.
La implementación autorizada incluye también el reclutamiento español de
Capitán Pedro Velarde y Los soldados se escapan de los cuarteles, sin alterar IDs, mazos ni el flujo de Preparación.

## España

| ID | Estado | Comparación, diferencia o ambigüedad |
|---|---|---|
| `jose_blas_molina` | implemented | Impreso: «Una agrupación Española de hasta 2 unidades elude la Fase de Resolución este turno, y puede, en la siguiente Fase de Movimiento abandonar una zona en liza sin dejar atrás unidades.»; «Juega esta carta en la Fase de Movimiento y/o Resolución.» El motor permite jugarla en Movimiento y/o Resolución y comprueba el límite impreso de 2 unidades (un objetivo inválido no consume la carta). No omite la Resolución: evita las bajas españolas en la zona protegida. Jugada en el Movimiento o en la Resolución del turno T: protege la Resolución de T y conserva hasta el Movimiento de T+1 el permiso para salir completa; no protege la Resolución de T+1. Si el grupo permanece, puede sufrir bajas en T+1. |
| `daoiz` | implemented | En Resolución, `playCard('spanish', 'daoiz', { area })` aplica +1 a la agrupación española elegida solo en las zonas 2, 3 o 4. La carta se valida antes de consumirse y el bonus se limpia al cerrar la Resolución. |
| `velarde` | implemented | Preparación: exige elegir 2, 3 o 4 con al menos una unidad española; coloca exactamente 1 unidad, consume exactamente 1 reserva roja y descarta la carta. |
| `jacinto_ruiz` | implemented | No se juega solo: `activateSpanishVictory(['jacinto_ruiz', 'alcalde_mostoles'])` consume la pareja de la mano, o `activateSpanishVictory(['jacinto_ruiz'])` si `fusilamientos` ya está revelada. Habilita victoria española inmediata con 3 bajas francesas acumuladas o al alcanzar la tercera. |
| `alcalde_mostoles` | implemented | Solo se consume dentro de la combinación atómica con Ruiz; no gana ni se juega de forma independiente. |
| `presos_carcel` | implemented | Movimiento antes del turno 9: exige una orden española existente hacia una única zona 15/16 y una agrupación efectiva de hasta 2 al anunciar y al ejecutar; un crecimiento a 3+ invalida el paquete sin división automática, swap ni omisión de Resolución, y el anuncio inválido no consume la carta. Exime solo esa entrada y permite omitir Resolución de esa zona cuando se ejecuta válidamente. |
| `soldados_cuarteles` | implemented | Preparación hasta el turno 6 inclusive: exige elegir cualquier zona (también vacía), coloca exactamente 1 unidad, consume exactamente 1 reserva roja y descarta la carta. |
| `manolas` | implemented | Movimiento, tras revelar y antes de ejecutar: `playCard('spanish', 'manolas', { orderId, spanishArea })` cancela exactamente una entrada francesa externa (`enter: true`) a la zona 20, identificada por `orderId` estable. Exige seleccionar una zona con unidad/agrupación española, pero no exige que esté en 20 porque el impreso y el rulebook no fijan esa ubicación; no consume reservas de puertas ni cubos al cancelarse. |
| `tiesto_legrand` | implemented | Movimiento, tras revelar y antes de ejecutar: España juega `playCard('spanish', 'tiesto_legrand')`; Francia debe resolver `chooseTiestoLegrandGroup('french', { orderId })`. `orderId` identifica inequívocamente una orden de una agrupación francesa interior (no `enter: true`) cuyo grupo tiene al menos 2 unidades y suficientes efectivos para cumplir el mínimo de 1 por orden; la asignación debe mover exactamente grupo−1 y dejar 1 en el origen. Una elección pendiente bloquea ejecutar/resolver y se serializa; los intentos inválidos de jugarla no consumen la carta, y una restauración con elección obsoleta se rechaza. No elimina unidades ni consume reservas. |
| `ordenes_interceptadas` | implemented | Movimiento, antes del turno 10: `playCard('spanish', 'ordenes_interceptadas', { orderId })` cancela exactamente una orden de agrupación francesa ya revelada. Las entradas externas (`enter: true`) no son elegibles: el impreso habla de una agrupación y el reglamento las distingue como fuerzas fuera de Madrid. Se valida antes de consumir y solo se puede jugar antes de ejecutar Movimiento. |
| `heroinas` | implemented | Movimiento: `playCard('spanish', 'heroinas', { orderId })` cancela exactamente una orden española de agrupación ya revelada. `orderId` es estable; no se aceptan índices mutables. |


## Francia

| ID | Estado | Comparación, diferencia o ambigüedad |
|---|---|---|
| `murat` | implemented | Movimiento, turnos 3–10 inclusive. Se juega después de revelar y antes de ejecutar; permite ejecutar órdenes de hasta 5 agrupaciones francesas, contadas por origen interior distinto (varias órdenes de un mismo origen cuentan una sola; destinos y entradas externas no crean agrupaciones). Las órdenes adicionales se preparan en Órdenes con `conditionedOn: 'murat'`, sin revelar la mano ni activar efectos; si no se juega, se anulan antes de ejecutar sin consumir reservas ni producir bloqueo. El límite ordinario de 2 órdenes, las excepciones de orígenes 14/15/16, reservas, asignaciones y demás validaciones permanecen vigentes para lo que no contradice la carta. En turno 1 solo puede conservarse; `playImmediately` es rechazado atómicamente para Murat. |
| `ordenes_napoleon` | implemented | Movimiento, tras revelar órdenes y antes de ejecutarlas: exige zona explícita válida (también vacía), coloca exactamente 1 unidad francesa, consume 1 reserva azul y descarta la carta. No usa reservas de puertas ni cuenta como orden francesa; no puede anunciarse después de ejecutar Movimiento. |
| `artilleria` | implemented | Preparación/permanente; +2 e inmunidad de bajas francesas en 10; bloqueo dinámico de entradas 15/16 y 9↔17 solo con control francés simultáneo. |
| `caballeria` | implemented | En Órdenes se prepara explícitamente con `cavalryOrder(from, via, to)` (o `order(..., { cavalry: true, via, conditionedOn: 'caballeria' })`, impreso como `C origen→intermedia→destino`). En Movimiento se juega tras revelar y antes de ejecutar; selecciona una sola orden/grupo por `orderId`, de 1–3 unidades, con origen no contestado, intermedia sin enemigos y ambas adyacencias válidas. La agrupación completa recorre origen→intermedia→destino; no divide, no cuenta para el cupo francés y no se infiere ninguna ruta. Una C no seleccionada o una C sin carta se poda sin efecto ni reservas. La validación dinámica usa el tablero tras el movimiento español: un origen que queda contestado o una intermedia ocupada por enemigos cancela el paquete francés, sin mutación parcial. |
| `colaboracion` | implemented | **Colaboración con los franceses**. Impreso (Afrancesados): «El jugador Español debe descartar, de su mano, una carta al azar.»; «Juega esta carta inmediatamente.» El motor elige siempre el descarte con el RNG sembrado de la partida (reproducible); `discardCardId` se acepta solo por compatibilidad y se ignora para impedir selección forzada. La carta se roba a la mano para jugarla en Preparación, pero cualquier robo, denegación u otra decisión posterior, y también `startOrders()`, quedan bloqueados si sigue pendiente: se exige jugarla inmediatamente. |
| `tropas_elite` | implemented | En Resolución, `playCard('french', 'tropas_elite', { area })` aplica +1 a la agrupación francesa elegida. Ya no recluta ni consume `reserves.blue`; exige una agrupación francesa válida, y el bonus se limpia al cerrar la Resolución. |
| `fuego_cerrado` | implemented | Resolución: `playCard('french', 'fuego_cerrado', { area })` exige una zona explícita en contienda y no omitida por Presos, antes de `resolve()`. Tras la pasada normal, repite únicamente esa zona si conserva supervivientes de ambos bandos. No repite Movimiento, turno ni cartas; Artillería, efectos permanentes y bonus de Resolución se vuelven a consultar, sin consumos duplicados. Las bajas de ambas pasadas se acumulan para iniciativa y Ruiz conserva su victoria inmediata. |
| `turba` | implemented | **La turba se dispersa**. Impreso ES: «Revela esta carta inmediatamente.» y «Una agrupación Española puede separarse en dos grupos en el próximo movimiento.»; el texto EN dice “Play this card immediately.”. El motor la juega en Preparación y activa la excepción durante el próximo Movimiento: acepta una salida parcial con remanente en origen (dos grupos), o dos salidas que agoten el grupo; dos salidas más remanente se rechazan por formar tres grupos. Solo hay una división por activación y los movimientos normales de otras agrupaciones siguen permitidos; la restricción está respaldada por «en dos grupos» y «once» del reglamento. |
| `fusilamientos` | implemented | Al robar legalmente, sale directamente de la mano y pasa a `inPlay.french`, visible permanentemente. No requiere una robadura extra, no es jugable/descartable como carta privada y habilita `activateSpanishVictory(['jacinto_ruiz'])`. |
| `desorden` | implemented | Movimiento: Francia juega `playCard('french', 'desorden')`; si hay órdenes españolas de agrupación elegibles, queda `state.effects.cancellationPending` y solo `chooseDisorderOrder('spanish', { orderId })` puede resolverla. Francia nunca elige unilateralmente; `executeMovement()`/`resolve()` bloquean mientras queda pendiente. Sin órdenes elegibles se consume sin elección. |
| `paz_paz` | implemented | **Paz, paz... que todo esta compuesto**. Solo turno 10 y en Movimiento: `playCard('french', 'paz_paz', { orderId })` permite a Francia cancelar exactamente una orden española de agrupación revelada. Las entradas externas no son agrupaciones elegibles; no se consume ante objetivo/fase inválidos. |

## Caballería: órdenes, simultaneidad y guardado

La API no sobrecarga una orden normal ni deduce la ruta por dos adyacencias: la marca `cavalry: true`, la condición `conditionedOn: 'caballeria'` y la zona `via` deben estar presentes. `cavalryOrder(from, via, to)` es el constructor recomendado. La intermedia es solo tránsito y comprobación de ocupación; no es destino, no recibe cubos y no crea una segunda orden. El destino sí puede estar ocupado por españoles y se resuelve como cualquier llegada/choque.

La carta autoriza exactamente una C/grupo. Si hay varias candidatas se exige `playCard('french', 'caballeria', { orderId })`; la carta rechaza una selección ausente, un grupo de más de 3, una división del origen o un origen ya contestado antes de consumirse. La comprobación de origen e intermedia se repite al ejecutar, después de proyectar las órdenes españolas: swaps y ocupaciones simultáneas no se resuelven atravesando enemigos. Una C no jugada se elimina antes de simular, sin consumir reservas ni reasignar sus cubos; las asignaciones supervivientes se remapean por `orderId`. Una orden inválida o una selección inválida no consume carta ni muta el estado; si el entorno dinámico hace fallar un paquete ya anunciado, se conserva la cancelación ordinaria transaccional del paquete francés.

`caballeriaPending` forma parte del estado serializable. `fromJSON()` rechaza una selección cuyo `orderId` ya no exista, y la limpieza al cerrar el turno evita que Caballería se arrastre al siguiente. No se altera Murat, Tiesto, Artillería/Presos ni la elegibilidad de entradas externas.

## Ruiz, Alcalde y Fusilamientos

Ruiz y Alcalde no imprimen fase. La interpretación implementada permite activar su
combinación en cualquier fase activa, pero siempre mediante la API atómica
`activateSpanishVictory([...])`: no se puede jugar ninguna de las dos cartas por
separado. La combinación válida de dos cartas en mano es
`['jacinto_ruiz', 'alcalde_mostoles']`; si Fusilamientos ya está visible, también
es válida `['jacinto_ruiz']`. Una activación consume las cartas españolas solo
después de validar todo y termina inmediatamente la partida si el contador del
motor ya registra al menos 3 bajas francesas. Si no, la tercera baja posterior
termina la partida sin avanzar fase, turno ni resultado de Resolución.

Fusilamientos se revela automáticamente al resolver `draw('french')`, se guarda
en `inPlay.french` y nunca se añade a la mano. Esto cubre también la restauración
porque `inPlay` forma parte del estado serializado; no se altera el flujo de
cartas iniciales del turno 1, los IDs ni los mazos.

## Decisiones de órdenes y serialización

Las cinco cancelaciones se anuncian únicamente después de `startMovement()` (órdenes reveladas) y antes de `executeMovement()`. `tiesto_legrand` usa la misma ventana, pero no cancela una orden: deja una elección pendiente de Francia y exige que la agrupación elegida conserve exactamente 1 unidad en su origen. Los grupos del tablero son las únicas candidatas; las entradas externas no lo son. Una unidad sola, dos órdenes que no permitan cumplir el mínimo de 1 por orden, o una asignación que no deje exactamente 1 no pueden eludir el efecto: la ejecución queda bloqueada o el paquete se cancela conforme a la regla general de órdenes inválidas. `manolas` es la única excepción de elegibilidad: solo admite una entrada francesa externa a la zona 20; no admite movimientos interiores, entradas a otras puertas ni órdenes ya canceladas. Una cancelación elimina la orden antes de simular movimiento: no es retroactiva, no modifica el tablero ni las asignaciones de otras órdenes, y remapea las asignaciones francesas por `orderId` estable en vez de confiar en índices. Si una orden cancelada era la seleccionada por Presos, se invalida también esa selección para no dejar una exención huérfana.

El rulebook llama a la entrada desde fuera de Madrid una orden de movimiento, pero la distingue de mover una agrupación; las cartas de Interceptadas, Desorden y Paz, paz... que todo esta compuesto hablan de una orden de una agrupación, y Heroínas no puede afectar una entrada francesa (España no tiene reservas externas). Por esa distinción, `enter: true` nunca es elegible para estas cuatro cartas. No se inventa una excepción no impresa.

`orderId` se asigna al revelar/escribir órdenes y es el identificador público para estas APIs. Desorden expone una decisión atribuible a España mediante `chooseDisorderOrder(side, { orderId })`; Tiesto expone una decisión atribuible a Francia mediante `chooseTiestoLegrandGroup(side, { orderId })`; la partida no avanza por silencio.

## Referencias de compatibilidad

- Los IDs, nombres runtime y orden de `SPANISH_DECK`/`FRENCH_DECK` se mantienen.
- `startResolution()` abre la fase para jugar cartas con objetivo antes de `resolve()`;
  `resolve()` desde Movimiento conserva la API anterior. `fuego_cerrado` se anuncia
  en esa ventana con `{ area }`; `effects.fuegoCerrado` es serializable y se limpia
  al cerrar la Resolución. La segunda pasada solo usa la contienda superviviente de
  esa zona: no reabre otras zonas, no repite Movimiento/turno/acciones ni elude
  Presos de la Cárcel Real. Los bonus de Capitán Luis Daoiz y Tropas de élite viven en `effects.resolutionBonuses`,
  se consultan también en la segunda pasada y se limpian una sola vez al cerrar.
- `printed.phase` es descriptivo y no sustituye `phases`; una fase `null` indica
  que el impreso no aporta fase en los datos transcritos.
- Las diferencias bilingües explícitas están también en
  `CARDS[id].printed.bilingualDifference`; si es `null`, no se registró una
  diferencia bilingüe concreta en la revisión disponible.
