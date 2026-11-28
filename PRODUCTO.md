# Pasaje — el producto en 1 comando

**En simple:** un solo comando levanta todo Pasaje en esta PC: una blockchain Solana local con el programa `pasaje`, el
relayer (paga el gas), la API, los avisos del chofer, la pasarela SMS, el bot de ayuda y la página web. Abres el
navegador y usas la app de verdad: cada pasaje es una transacción real en la cadena local.

## Cómo correrlo

```bash
cd pasaje   # (o la lane donde esté)
flock /tmp/hack-heavy.lock scripts/demo-up.sh            # arranca (conserva la cadena y los datos de la vez anterior)
flock /tmp/hack-heavy.lock scripts/demo-up.sh --fresh    # cadena nueva desde cero
flock /tmp/hack-heavy.lock scripts/demo-up.sh --tunnel   # + URL pública https para el teléfono (si cloudflared existe)
```

Ctrl+C detiene todo (cada proceso por su PID). El script revisa memoria y disco antes de arrancar, construye la web
solo cuando el código cambió (`next build`, 1–3 min la primera vez) y luego imprime:

| Pantalla | URL | Qué hace |
|---|---|---|
| Pasajero | `http://localhost:3000/` | 5 botones grandes: Pagar pasaje · Consultar pasajes · Preparar pago sin internet · Pagar sin internet · Comprar plan, + la burbuja de ayuda |
| Pagar a la unidad | `/pagar/14` | lo que abre el QR del chofer: "Vas a pagar Unidad 14" → 1 toque → pagado (0 SOL, paga el relayer) con la firma real de la transacción |
| Chofer | `/chofer/14` | QR de la unidad, tarjetas verdes "Pasaje recibido" en vivo (SSE + sonido + vibración), "Escanear pago sin internet" |
| Demo | `/demo` | pasajero y chofer lado a lado (para el video) |

Con `--tunnel` la web sale por una URL `https://….trycloudflare.com` (la cámara y las notificaciones del teléfono
necesitan https). La web reenvía `/psj/{api,notifier,soporte,faucet}` a los puertos locales, así que el teléfono usa UNA
sola URL. Nunca guardes esa URL en git (cambia en cada arranque).

## Recorrido (probado en el navegador a 390 px, 2026-11-28; capturas en `capturas/real/`)

1. **Comprar plan** → "Usar billetera de este teléfono" (una llave Solana guardada en el navegador) → "Recibir 10 USDC
   de prueba (red local)" → "Firmar y pagar 5,00 USDC" → ¡Plan comprado! + firma de la tx → **Te quedan 25**.
2. **/pagar/14** → "Pagar 1 pasaje" → ¡Pasaje pagado! · Te quedan 24 · `tx 4t1H…WVgT · red local` · "✓ Confirmado en Solana".
3. **/chofer/14** recibe la tarjeta verde "Pasaje recibido · 0,20 USDC · ✓ verificado en Solana · red local" (sin
   etiqueta de demo: es la cadena real).
4. **Preparar pago sin internet** → 5 pagos listos (cuentas de nonce durable en la cadena).
5. **Sin internet** (red del navegador apagada): Pagar sin internet → Unidad 14 → el teléfono firma solo → muestra el
   SMS `PSJ unidad 14 0 <firma>` (104 caracteres, 1 SMS) para el 2525. La "operadora" simulada lo entrega:
   `node scripts/sms-mock.mjs "<texto del SMS>" <dirección pública>` → el chofer ve la tarjeta en ~1 s; respuesta SMS
   "Pasaje pagado a Unidad 14. Te quedan 22. …".
6. **QR al chofer**: el pasajero muestra su QR firmado; el chofer lo escanea en "Escanear pago sin internet" (o pega el
   código si no hay cámara) → "Pago sin internet cobrado y confirmado en Solana. Al pasajero le quedan 21."
7. **Consultar pasajes** → "Te quedan 21 pasajes · pagos sin internet: 3"; la **burbuja de ayuda** responde lo mismo
   leyendo la cadena ("¿Cuántos pasajes me quedan?").

## Qué es real y qué es simulado

| Real (transacciones en la cadena local, mismo código que irá a devnet) | Simulado |
|---|---|
| Programa `pasaje` 0.2, compra del plan (`buy_pack`), pago (`pay_fare`), firma parcial + nonce durable, relayer que paga el gas (pasajero con 0 SOL), avisos al chofer desde los logs de la cadena, bot que lee `GET /pass`, USDC de prueba de la cadena local | **La operadora SMS** (agregador simulado: cobra la tarifa al "saldo" y firma el mensaje) y **el proveedor de Pago Móvil** (rail apagado: "próximamente") |

El grifo de USDC de prueba solo existe en la red local (`scripts/local-faucet.mjs` se niega a correr contra otra red).

## Prueba automática (sin navegador)

`flock /tmp/hack-heavy.lock scripts/local-demo.sh` corre los 7 pasos contra una cadena nueva y sale 0 si todo pasa
(detalle en `INTEGRACION.md`).
