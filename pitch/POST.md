# POST — kit para redes (Pasaje, Dev3pack Solana Hackathon)

> Enlace: **https://pasaje-sigma.vercel.app/landing**
> Imagen a adjuntar: **`web/public/landing/og.png`** (1200x630; nombre, promesa y dos capturas reales: pasajero pagado + tarjeta del chofer).
> En X / LinkedIn / WhatsApp el enlace ya muestra esa misma imagen sola (metadatos Open Graph + Twitter card de /landing).
> Para Instagram (no muestra enlaces en el post): sube `og.png` o las capturas `web/public/landing/4-pagado.png` y `5-chofer.png` en carrusel, y pon el enlace en la bio.
> Regla: todo es **devnet / demo**; no se dice que mueve dinero real. Los números salen de `README.md` y `FUENTES.md`.

## 1. Español — X / Instagram (≤ 280 caracteres)

```
El chofer revisa el Pago Móvil a mano mientras maneja, y hay capturas falsas.
Con Pasaje escaneas el QR, pagas en 2 segundos con pasajes ya pagados en USDC y el chofer ve una confirmación de Solana que una captura no imita.
Demo en devnet 👇
https://pasaje-sigma.vercel.app/landing
```

## 2. Español — LinkedIn (versión larga)

```
En Venezuela el pasaje urbano cuesta Bs. 230 desde noviembre, anclado a US$ 0,25, y cambia cada mes. El efectivo escasea, y cobrar en digital obliga al chofer a revisar transferencias a mano mientras maneja. Y las capturas falsas de Pago Móvil ya son un método de estafa conocido.

Para el Dev3pack Solana Hackathon construimos Pasaje:

1. El pasajero compra un plan de pasajes (con correo o Google vía Pollar, sin instalar nada) y siempre sabe cuántos le quedan.
2. Al subir, escanea el QR de la unidad y paga con un toque. Sus pasajes ya están pagados en USDC.
3. En segundos, el teléfono del chofer muestra "Pasaje recibido · Unidad 14". Es una transacción confirmada en Solana: una captura no la puede imitar.

¿Sin datos? Se paga con un SMS firmado que el programa verifica, con un tope diario que el pasajero aprobó antes.
Las tarifas van en dólares y se convierten con la tasa BCV leída en vivo.

Construido con Solana + Anchor, Pollar, x402, Firecrawl, Supabase y Solana Mobile.

Es una demo en Solana devnet (sin dinero real). Pruébala y mira el código:
https://pasaje-sigma.vercel.app/landing
https://github.com/PangaPangaDKF/pasaje
```

## 3. English (X ≤ 280 + short paragraph)

```
Bus drivers in Venezuela check mobile-bank transfers by hand while driving, and fake screenshots exist.
Pasaje: scan the bus QR, pay in 2 seconds with fares prepaid in USDC, and the driver gets a Solana confirmation a screenshot can't fake.
Devnet demo 👇
https://pasaje-sigma.vercel.app/landing
```

```
Built for the Dev3pack Solana Hackathon: a fare plan on the rider's phone, one-tap gasless payments, a live "fare received" card for the driver, signed-SMS payments when there is no internet, and fares indexed to US$ with the live BCV rate. Solana + Anchor, Pollar, x402, Firecrawl, Supabase, Solana Mobile. Devnet only, no real money.
https://pasaje-sigma.vercel.app/landing · https://github.com/PangaPangaDKF/pasaje
```

## 4. Hashtags (5)

`#Solana` `#Venezuela` `#Web3` `#Hackathon` `#Pagos`
