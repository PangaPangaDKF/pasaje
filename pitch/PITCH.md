# PITCH — Pasaje (Dev3pack Solana University Hackathon, 27–29 nov 2026)

> **Para el dueño:** aquí está el pitch hablado de 60 segundos (español e inglés) y la versión de 3 minutos. Cada número
> viene de `FUENTES.md` (columna F1…F10). Lo marcado **SUPUESTO** es una propuesta nuestra, no un dato. Los `<<...>>` son
> huecos que llenas tú (nombres del equipo, links, montos que salgan en la demo).
>
> **Regla de oro:** solo se dice que algo funciona si se ve funcionando en el video. Hoy el MVP prometido es:
> comprar plan → pagar por QR con 0 SOL → el chofer recibe el aviso. **SMS sin internet, Coco Wallet y coros de lucha
> se presentan como "lo que sigue"**, salvo que estén construidos y probados el día de la entrega.
>
> Ritmo: ~2,5 palabras por segundo (igual que `entrega/GUIONES_VIDEO.md`).

**Ojo con un dato del brief:** `PROMPT_MAESTRO.md` dice "pasaje 220 Bs" (era octubre). **Desde el 1-nov-2026 es Bs. 230**,
anclado a US$ 0,25 y se actualiza cada mes (F1). Por eso el pitch dice "230 bolívares y cambia cada mes", y la app debe
leer el monto de la configuración, nunca tenerlo fijo. Y "5 USDC = 25 pasajes" (0,20 US$/pasaje) queda por debajo de
US$ 0,25: para la demo da igual (devnet), pero en el pitch **no decimos precio del plan**; ver el modelo de negocio abajo.

---

## 1. Pitch de 60 segundos — ESPAÑOL (≈150 palabras)

> Son las siete de la mañana en Petare. El chofer frena en un semáforo, agarra el teléfono y revisa si de verdad le llegó
> el Pago Móvil del pasajero que acaba de subir. A veces no llegó. A veces era un capture falso.
>
> En Venezuela el pasaje es de 230 bolívares y sube cada mes. El efectivo escasea, y cobrar en digital obliga al chofer a
> verificar transferencias mientras maneja.
>
> Pasaje lo resuelve. El pasajero compra un plan de pasajes, con dólares digitales o con bolívares, y siempre sabe cuántos
> le quedan. Al subir, escanea el QR de la unidad y paga con un toque, sin necesitar SOL para la comisión. En segundos, el
> teléfono del chofer vibra: "Pasaje recibido, Unidad 14". Es una transacción confirmada en Solana: una captura no la
> puede imitar.
>
> Empezamos con una ruta y una cooperativa. Pasaje: el pasajero paga en dos segundos y el chofer cobra seguro.

(Fuentes: pasaje Bs. 230 y actualización mensual = F1. "Capture falso" = método documentado en F3.)

## 2. 60-second pitch — ENGLISH (≈150 words)

> It's 7 a.m. in Petare, Caracas. The bus driver stops at a red light, grabs his phone and checks whether the rider who
> just got on really sent the mobile bank transfer. Sometimes it never arrived. Sometimes it was a fake screenshot.
>
> In Venezuela the bus fare is 230 bolívars and it goes up every month. Cash is scarce, and digital fares force drivers
> to verify transfers while driving.
>
> Pasaje fixes that. Riders buy a fare plan with digital dollars or bolívars, and always see how many rides they have
> left. Getting on, they scan the bus QR and pay with one tap, with zero SOL needed for fees. Seconds later the driver's
> phone vibrates: "Fare received, Unit 14". It is a confirmed Solana transaction, and a screenshot can't fake it.
>
> We start with one route and one cooperative. Pasaje: riders pay in two seconds, drivers get paid for sure.

---

## 3. Versión de 3 minutos (para el video principal o el pitch en vivo) — ESPAÑOL

| Bloque | Tiempo | Texto hablado | En pantalla (deck) |
|---|---|---|---|
| **Gancho** | 0:00–0:20 | "Son las siete de la mañana en Petare. El chofer frena en el semáforo, agarra el teléfono y revisa si le llegó el Pago Móvil del pasajero que subió. Si no llegó, ¿lo baja? ¿Discute? ¿Y si era un capture falso? Esa escena se repite en cada parada." | Slide 1 |
| **Problema** | 0:20–0:50 | "El pasaje urbano en Venezuela cuesta 230 bolívares desde noviembre, anclado a 25 centavos de dólar, y cambia cada mes. Pago Móvil ya es el riel de todos: según Cavecom-e mueve el 63 % de las operaciones comerciales. Pero para el chofer significa verificar transferencias a mano. En Maturín, usuarios denunciaron que algunos cobradores cobran 20 bolívares extra por pagar con Pago Móvil, porque 'a veces la gente no paga'. Y la estafa del capture falso ya llegó a la policía en el Zulia." | Slide 2 |
| **Solución** | 0:50–1:20 | "Pasaje es un saldo de pasajes en tu teléfono. Compras un plan, por ejemplo 25 pasajes, con dólares digitales o con bolívares, y la app siempre te dice cuántos te quedan. Al subir, escaneas el QR de la unidad, tocas pagar, y listo: te quedan 24. No necesitas tener SOL: Pasaje paga la comisión de la red por ti." | Slide 3 |
| **Demo** | 1:20–1:50 | "Míralo en vivo. Del lado del chofer, la pantalla se pone verde y el teléfono vibra: 'Pasaje recibido, Unidad 14, hace 2 segundos'. Nadie revisó nada a mano. Y aquí está la misma transacción en el explorador de Solana devnet." | Slide 4 (capturas) |
| **Por qué Solana** | 1:50–2:15 | "¿Por qué Solana? Porque un pasaje de 25 centavos necesita una red donde la comisión sea de 5.000 lamports por firma y la confirmación llegue en segundos. Porque cada pasaje deja una prueba pública que nadie puede falsificar. Y porque Solana verifica firmas de otras cadenas dentro del programa: con Coco Wallet, Coco firma y Solana verifica." | Slides 5–6 |
| **Negocio** | 2:15–2:35 | "El chofer usa Pasaje gratis. Ganamos con un margen pequeño en cada plan de pasajes y, más adelante, con un panel para cooperativas y flotas. Empezamos con una sola ruta y una cooperativa, medimos, y crecemos ruta por ruta." | Slides 7–8 |
| **Hoja de ruta + cierre** | 2:35–3:00 | "Después del MVP viene el pago por SMS sin internet, el canal de Coco Wallet, los coros de lucha, pasajes regalados para quien no tiene ese día, y el panel de flotas. Somos <<equipo>>. Buscamos <<pedido: una cooperativa piloto / mentoría / cupo del acelerador>>. Pasaje: el pasajero paga en dos segundos y el chofer cobra seguro." | Slides 9–10 |

**Si el pago por SMS ya está construido y probado** el día de la entrega: en "Solución" añade "y si no tienes datos, mandas
un SMS desde tu teléfono" y muéstralo en el video. Si no, **solo** se nombra en la hoja de ruta.

---

## 4. Piezas del pitch (para el deck y las preguntas de los jueces)

### Problema (con fuente)
- Pasaje Bs. 230, US$ 0,25, cambia cada mes (F1) → el precio en bolívares nunca está quieto.
- Pago Móvil = 63 % de las operaciones comerciales (F4) → el chofer ya cobra en digital, pero verifica a mano.
- Recargo de Bs. 20 por pagar con Pago Móvil en Maturín por desconfianza (F2) → el pago digital hoy le cuesta al pasajero.
- Capturas falsas de Pago Móvil como método de estafa (F3, caso en comercio).
- Cuántos choferes, cuánto tiempo pierden por verificación, cuántas estafas en el transporte → `<<dato por confirmar>>`
  (proponemos medirlo en el piloto: ver `VENTA.md`).

### Solución (lo que hace el MVP)
1. **Plan de pasajes**: el pasajero compra N pasajes con stablecoin (devnet). "Te quedan 25 pasajes".
2. **Pagar con QR**: escanea el QR impreso de la unidad (una URL normal, abre en cualquier cámara) → un toque → 1 pasaje pasa
   al chofer. El pasajero tiene 0 SOL: un relayer de Pasaje paga la comisión.
3. **Aviso al chofer**: el servidor escucha los eventos `FarePaid` del programa y empuja una tarjeta verde + vibración a la
   página del chofer (meta: < 3 s). Botón "verificar" consulta la transacción por su `reference`.
4. **Rieles enchufables** (diseño; en la demo solo el que funcione): wallet Solana · Coco Wallet · bolívares por Pago Móvil
   a un proveedor local · Pollar.
5. **Lo que sigue**: SMS sin internet (PIN + código de un solo uso + permiso de gasto limitado), coros de lucha (pasajes
   donados con tope semanal), panel de flotas.

### Por qué Solana (explicado sin jerga)
- **Comisión mínima**: 5.000 lamports por firma (F10). Un pasaje de US$ 0,25 no aguanta una comisión de banco ni de una red
  cara. Y la paga Pasaje (fee payer), no el pasajero.
- **Rápido**: el chofer necesita saber en segundos, no en minutos. Medimos el tiempo real en la demo: `<<segundos medidos>>`.
- **Prueba pública**: cada pasaje es una transacción con enlace al explorador. Un capture se puede editar; una firma en la
  cadena no.
- **Precompilados de firma (Ed25519 y secp256k1)**: el programa puede comprobar firmas hechas fuera de Solana. Ed25519 → vales
  firmados sin internet (heredado de Pago Local). secp256k1 → **Coco firma (EVM), Solana verifica**: un usuario de Coco
  Wallet paga su pasaje sin tener una llave de Solana.
- **Programa propio en Rust (Anchor)** desplegado en devnet: `<<PROGRAM_ID>>`.

### Modelo de negocio — TODO SUPUESTOS (para discutir, no datos)
| Fuente de ingreso | Propuesta | Por qué |
|---|---|---|
| Margen del plan | **SUPUESTO: 3 %** sobre el valor del plan (ej. plan de 25 pasajes a US$ 0,25 = US$ 6,25 → el pasajero paga ≈ US$ 6,44) | Paga quien recibe la comodidad; el chofer recibe el valor completo del pasaje |
| `fee_bps` por pasaje | **SUPUESTO: 0 bps en el piloto**; opción futura 50 bps (0,5 %) al chofer solo si elige cobro instantáneo a Pago Móvil | La oferta al chofer es "gratis"; no se cobra hasta probar valor |
| SaaS de cooperativa / flota | **SUPUESTO: US$ 3 por unidad al mes** (panel de rutas, cierre del día, reportes) | La cooperativa gana control y transparencia del recaudo |
| Diferencial de rampa en bolívares | **SUPUESTO: 1 %** cuando el pasajero recarga en bolívares vía proveedor local | Cubre el costo del proveedor y la tasa BCV del día |

Ejemplo ilustrativo (**SUPUESTO**, no dato): una ruta de 20 unidades, 1.000 pasajeros activos que compran 2 planes de
US$ 6,25 al mes → US$ 12.500 en planes × 3 % = US$ 375 + 20 unidades × US$ 3 = US$ 60 → **≈ US$ 435/mes por ruta**. Sirve
para mostrar la mecánica; los números reales salen del piloto.

### Plan de tracción
1. **Una ruta, una cooperativa** (`<<nombre de la cooperativa / ruta>>`, aún no hay acuerdo: no lo digas como hecho).
2. Choferes: gratis, QR impreso, página del chofer en su teléfono.
3. Pasajeros: primeros 100 con pasajes de bienvenida (**SUPUESTO**); coros de lucha como gancho comunitario.
4. Medir 4 semanas: pasajes pagados, segundos hasta el aviso, quejas de "no me llegó", recargos eliminados.
5. Con datos, la segunda ruta y la oferta de SaaS a la cooperativa.

### Equipo
- `<<nombre del fundador>>` — producto y negocio; construyó un bot de pedidos por WhatsApp/Telegram **en producción con
  clientes reales** (restaurante) y **Pago Local** (programa Anchor en devnet + app Android), ambos reutilizados en Pasaje.
- `<<otros miembros>>`.
- Método: un "cerebro" director con agentes de IA, pruebas primero y revisión de seguridad entre proveedores en cada flujo
  de dinero (ver `PROMPT_MAESTRO.md`).

### Pedido (ask)
- A los jueces: votar Pasaje en Main (y en los tracks que se vean funcionando en el video).
- `<<pedido concreto: presentación con una cooperativa / mentoría de pagos de Solana / cupo del acelerador>>`.
- **No pedimos inversión con cifra** hasta tener datos del piloto (decisión del dueño: `<<confirmar>>`).

### Preguntas probables de los jueces (respuestas cortas)
- **"¿Y si el pasajero no tiene internet?"** → MVP: necesita datos. Siguiente: SMS desde la app normal de mensajes, con PIN y
  código de un solo uso, dentro de un permiso de gasto que el pasajero aprobó con internet. (Solo si está construido, se muestra.)
- **"¿El chofer recibe dólares o bolívares?"** → recibe el valor del pasaje en stablecoin; el cobro a Pago Móvil vía proveedor
  local es parte de la hoja de ruta (no lo prometas en el MVP).
- **"¿Quién paga el gas?"** → un relayer con un gas pool y límites diarios (heredado y revisado de Pago Local).
- **"¿Por qué no Movi o el Banco de Venezuela?"** → ellos llevan el QR/NFC en bolívares de un banco. Pasaje junta dólar
  digital y bolívares en un saldo de pasajes, y da al chofer una prueba pública que no se falsifica (ver FUENTES.md, comparables).
- **"¿Es legal?"** → ver `VENTA.md` → riesgos: devnet, sin dinero real; para producción hace falta revisión legal.
