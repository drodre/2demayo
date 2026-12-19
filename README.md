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
online, bot, mapa definitivo ni todas las cartas. Las decisiones físicas siguen
siendo manuales; la UI no inventa una resolución de cartas no implementadas.
