# VIDEO MVP — Pasaje, escena por escena (máximo 2:50) · track Main

> **Cómo usar esto (dueño):** igual que `entrega/GUIONES_VIDEO.md`. Cada escena tiene tiempo, qué se ve, el subtítulo en
> pantalla (en inglés, para los jueces) y la voz en español lista para pegar en ElevenLabs (*Text to Speech*, modelo
> *Multilingual*, una voz en español). Graba sin voz y pon la voz encima (CapCut / Clipchamp).
>
> **Regla:** todo lo que la voz dice tiene que verse en pantalla. Si algo no funciona el día de grabar (por ejemplo, la
> vibración, o la compra con bolívares), **corta esa frase**. Nada de "pronto" dentro del demo: lo que viene va al final.
>
> Ritmo de voz: ~2,5 palabras por segundo; los textos están medidos a ese ritmo.

## Antes de grabar (checklist)
- Dos pantallas lado a lado (o dos teléfonos grabados a la vez):
  - **Teléfono A = pasajero**: `https://<<URL_APP>>/` con una wallet de devnet **con 0 SOL** (que se vea el 0).
  - **Teléfono B = chofer**: `https://<<URL_APP>>/chofer/unidad-14` abierto, sonido activado con un toque (lo exige el navegador).
- QR de la unidad impreso o en una tercera pantalla: `https://<<URL_APP>>/pagar/unidad-14`.
- Pestaña del explorer lista: `https://explorer.solana.com/address/<<PROGRAM_ID>>?cluster=devnet`.
- Cronómetro visible en la toma del chofer (o el "hace N s" de la tarjeta) para probar el "< 3 s".
- Montos: usa los que muestre la app (`<<precio del plan en pantalla>>`). No digas un precio que no se vea.

## Escenas

| # | Tiempo | Qué se ve (pantallas exactas) | Subtítulo en pantalla (EN) | Voz (español, ElevenLabs) |
|---|---|---|---|---|
| 1 | 0:00–0:14 | Foto o toma de una camionetica / unidad en la calle (B-roll propio o placa con el texto "Unidad 14 · Petare–Chacao"). Corte a una mano con un teléfono mostrando una transferencia | "Caracas. Every bus fare is a phone check." | "Son las siete de la mañana. El chofer frena en el semáforo y revisa el teléfono: ¿de verdad le llegó el Pago Móvil del pasajero que acaba de subir?" |
| 2 | 0:14–0:32 | Placa con 3 datos y su fuente abajo en letra pequeña: "Pasaje: Bs. 230 (nov 2026), cambia cada mes" · "Pago Móvil: 63 % de las operaciones comerciales" · "Bs. 20 de recargo por pagar con Pago Móvil (Maturín)" | "Fare: Bs 230, updated monthly · Mobile transfers: 63% of retail operations · Drivers add a Bs 20 surcharge for transfers" | "El pasaje cuesta doscientos treinta bolívares y cambia cada mes. Todos pagan con Pago Móvil, pero el chofer verifica a mano, y en algunas rutas ya cobran veinte bolívares extra por desconfianza." |
| 3 | 0:32–0:42 | Logo/pantalla de inicio de Pasaje en el teléfono A | "Pasaje: fare plans on Solana" | "Pasaje lo resuelve con un saldo de pasajes en tu teléfono, sobre Solana." |
| 4 | 0:42–1:05 | **Teléfono A**: página del pasajero → wallet conectada (se ve **0 SOL**) → "Comprar plan" → plan de 25 pasajes → firmar → pantalla grande **"Te quedan 25 pasajes"** | "Buy a 25-fare plan · rider holds 0 SOL" | "El pasajero compra un plan de veinticinco pasajes con dólares digitales. Fíjate: tiene cero SOL. No importa, Pasaje paga la comisión de la red. Y ahora la app le dice: te quedan veinticinco." |
| 5 | 1:05–1:20 | **Teléfono A**: sube a la unidad → abre la cámara → escanea el QR "Unidad 14" → se abre `/pagar/unidad-14` con el botón **"Pagar 1 pasaje"** | "Scan the bus QR" | "Al subir, escanea el código QR de la unidad catorce. Es un enlace normal: abre con la cámara de cualquier teléfono." |
| 6 | 1:20–1:38 | **Pantalla dividida**: A toca "Pagar" → A muestra **"Te quedan 24"**; al mismo tiempo B se pone **verde**: "Pasaje recibido · Unidad 14 · hace 2 s" + vibración (que se vea el teléfono moverse o el ícono) | "One tap → driver notified in < 3 s" | "Un toque, y listo: le quedan veinticuatro. Y en el teléfono del chofer, en menos de tres segundos: pasaje recibido, unidad catorce. Nadie revisó nada a mano." |
| 7 | 1:38–1:56 | **Teléfono B**: lista "Hoy" con el pasaje nuevo arriba → toque en el pasaje → enlace al explorer | "Every fare is on-chain" | "El chofer ve sus pasajes del día. Cada uno tiene su enlace a la cadena, porque cada pasaje es una transacción real en Solana." |
| 8 | 1:56–2:14 | **Explorer devnet**: la transacción, programa `<<PROGRAM_ID>>`, instrucción `pay_fare`, firmante que paga la comisión = relayer (no el pasajero) | "Real devnet tx · fee paid by Pasaje relayer" | "Aquí está en el explorador de Solana devnet: nuestro propio programa en Rust, la instrucción pagar pasaje, y la comisión la pagó el relayer de Pasaje, no el pasajero." |
| 9 | 2:14–2:30 | Diagrama de 4 cajas (slide "Cómo funciona" del deck): Pasajero → Relayer → Programa Pasaje → Aviso al chofer | "Rider → relayer → Pasaje program → driver alert" | "Un capture se puede editar. Una transacción confirmada en Solana, no. Por eso el chofer puede confiar en el aviso." |
| 10 | 2:30–2:42 | Slide "Hoja de ruta" | "Next: SMS offline · Coco Wallet · gifted fares · fleets" | "Lo que sigue: pagar por SMS sin internet, el canal de Coco Wallet, pasajes regalados para quien no tiene ese día, y un panel para cooperativas." |
| 11 | 2:42–2:50 | Cierre: logo + "Devnet · sin dinero real" + link del repo y de la demo | "Devnet only · no real money · <<REPO>>" | "Pasaje: el pasajero paga en dos segundos y el chofer cobra seguro. Prototipo en devnet, sin dinero real." |

**Duración total:** 2:50. Si la vibración no se ve en cámara, en la escena 6 di solo "se pone verde" y corta "vibra".
**Si el SMS offline está construido y probado:** reemplaza la escena 9 (2:14–2:30) por la toma del SMS
`PASAJE 14 <código>` → tarjeta verde con nivel de confianza, y mueve la frase del capture a la escena 8.

### Fuentes de la escena 2 (ponlas en letra pequeña en la placa)
- Bs. 230 y actualización mensual: https://eldiario.com/2026/10/31/aumento-pasaje-urbano-noviembre/
- 63 % (Cavecom-e): https://criptonoticias.com/comunidad/adopcion/pagomovil-63-operaciones-venezuela-compite-usdt
- Bs. 20 de recargo (Maturín): https://eldiario.com/2026/09/10/cobro-adicional-transporte-maturin/

---

## Corte de 30 segundos para redes (vertical 9:16)

| # | Tiempo | Qué se ve | Texto en pantalla | Voz |
|---|---|---|---|---|
| 1 | 0:00–0:06 | Mano del chofer con el teléfono, revisando una transferencia | "¿Te llegó o no te llegó?" | "¿Te llegó el Pago Móvil? ¿O era un capture?" |
| 2 | 0:06–0:14 | Pasajero escanea el QR de la unidad y toca "Pagar" | "Escanea · toca · listo" | "Con Pasaje escaneas el QR de la unidad, tocas pagar y listo." |
| 3 | 0:14–0:22 | Teléfono del chofer: tarjeta verde "Pasaje recibido · Unidad 14 · hace 2 s" | "El chofer lo ve al instante" | "El chofer lo ve en segundos, verificado en Solana." |
| 4 | 0:22–0:30 | Pantalla del pasajero "Te quedan 24" + logo | "Pasaje · tu saldo de pasajes" | "Y tú siempre sabes cuántos pasajes te quedan. Pasaje." |

Pie del post (≤ 200 caracteres): `Pagas el pasaje con un QR en 2 segundos y el chofer recibe un aviso verificado al instante. Prototipo en Solana devnet, sin dinero real. #Solana #Venezuela`
