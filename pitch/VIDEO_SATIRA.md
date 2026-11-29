# VIDEO — "La cola" vs "Con Pasaje" · vertical 9:16 · ~60 s

> **Frase oficial (dueño 2026-11-28):** *Pasaje App elimina el efectivo y el lento Pago Móvil en autobuses: prepaga con
> Solana y paga por QR, incluso sin internet.*
> **Idea del dueño:** la escena 1 es una sátira del día a día (cola larga, el chofer cobra en efectivo y revisa el Pago
> Móvil en el teléfono: caos, molestia, tensión, lentitud). La escena 2 es la misma persona usando Pasaje: sube, paga
> por QR y todo fluye tranquilo. Nada complejo.
> **Estilo de las pantallas de la app:** como el tutorial de Coco Wallet (fondo oscuro, teléfono al centro, etiqueta
> verde "PASO N DE M" con una frase corta arriba, cierre con "Listo").

## Regla de honestidad (no se negocia)
- La IA hace **solo la dramatización** (personas, cola, autobús, calle). **Nunca** le pedimos que dibuje la pantalla de
  la app: los modelos inventan botones y letras. Todo lo que se ve **dentro** del teléfono son capturas reales de
  https://pasaje-sigma.vercel.app grabadas por nosotros.
- Ningún texto lo genera la IA (sale borroso o mal escrito). Los títulos, pasos y la frase final se ponen en edición.
- En la esquina, letra pequeña durante las escenas de IA: "Dramatización".
- No se nombra la moneda SOL. Los pasajes están **ya pagados en USDC**; Solana es la red.

## Herramientas (ElevenLabs, una sola cuenta)
| Pieza | Producto ElevenLabs | API (para que el cerebro lo haga solo) |
|---|---|---|
| Clips de la dramatización | Image & Video → **Veo 3.1 Fast** (9:16, 4/6/8 s, audio nativo, primer/último cuadro) | `POST /v1/flows/video` con `model_id: "veo-3.1-fast-generate-001"`, `aspect_ratio: "9:16"`, `duration_secs`, `negative_prompt`, `start_frame` |
| Voz del narrador | Text to Speech, voz en español latino | `POST /v1/text-to-speech/{voice_id}` |
| Música | Music | API de Music |
| Subtítulos | Forced Alignment (tiempos exactos de cada palabra) | API de Forced Alignment |
| Montaje final | ffmpeg en la PC (marco de teléfono, etiquetas "PASO", subtítulos, logo) | — |

Seedance también genera por API, pero ElevenLabs lo deja apagado hasta que te aprueben; por eso usamos Veo 3.1 Fast.
El costo en créditos de cada clip **no está en la documentación**: lo vemos en la app antes de generar el primero.

## Buenas prácticas para pedirle video a un modelo (aplicadas en cada prompt de abajo)
1. **Un plano por clip.** Una acción, una cámara, máximo 8 s. Una película es una fila de clips, no un prompt gigante.
2. **Fórmula fija, siempre en el mismo orden:** plano y cámara → sujeto (descripción fija) → acción → lugar → luz y
   color → estilo → audio (diálogo entre comillas, efectos, ambiente). Los modelos siguen mejor el inglés; el diálogo
   va en español venezolano entre comillas.
3. **Ficha de personajes copiada palabra por palabra** en cada prompt. Si cambias una palabra, cambia la cara.
4. **Continuidad:** el último cuadro de un clip es el `start_frame` del siguiente cuando es la misma toma.
5. **Diálogo corto:** como mucho 8–10 palabras por cada 8 s, o la boca no coincide con la voz.
6. **Negative prompt siempre:** sin texto, sin logos, sin marcas reales, sin pantallas legibles, sin manos deformes.
7. **`enhance_prompt: false`** para que el modelo no reescriba la escena; guardamos el `seed` del clip elegido.
8. **2 variantes por plano** y elegimos mirando el video (manos, caras, que el teléfono no muestre su pantalla).
9. **Sátira = exageración visual, no burla de nadie:** la cola absurda, el reloj, el calor. El chofer también es víctima del
   sistema, no el malo.

## Ficha de personajes y lugar (pegar tal cual)
- **PROTAGONIST:** "Valentina, a 27-year-old Venezuelan woman, wavy dark brown hair in a low ponytail, light brown
  skin, mustard-yellow t-shirt, denim jacket, small black backpack, smartphone in a plain black case."
- **DRIVER:** "Señor Ramón, a Venezuelan bus driver in his 50s, grey stubble, short grey hair, light-blue short-sleeve
  button shirt, a faded towel on his shoulder, a smartphone in a plain dashboard holder."
- **BUS:** "a white and blue Venezuelan urban minibus ('camionetica') with a sliding side door, no text, no logos."
- **PLACE:** "a busy avenue bus stop in Caracas at 7 a.m., mountains in the background, hazy morning sun."
- **STYLE:** "cinematic handheld realism, 35mm, natural colors, shallow depth of field, vertical 9:16 framing."

**Negative prompt (todos los clips):** `on-screen text, subtitles, captions, watermark, logos, brand names, readable
phone screen, distorted hands, extra fingers, cartoon, 3D render, slow motion artifacts`

---

## Línea de tiempo (60 s)

| # | Tiempo | Tipo | Qué se ve | Texto en pantalla (edición) | Voz narrador |
|---|---|---|---|---|---|
| 1A | 0:00–0:08 | IA | Cola larga, el chofer cobra billetes en la puerta | "7:00 a. m." | — |
| 1B | 0:08–0:16 | IA | El chofer revisa el Pago Móvil en su teléfono; discusión | — | — |
| 1C | 0:16–0:22 | IA | Valentina al final de la cola, mira el reloj, el autobús se va sin ella | "Todos los días." | "Así se paga el pasaje todos los días." |
| T | 0:22–0:25 | Gráfico | Negro, texto blanco | "¿Y si tu pasaje ya estuviera pagado?" | — |
| 2A | 0:25–0:31 | IA | Al día siguiente: Valentina sube y acerca el teléfono al QR de la puerta | — | "Con Pasaje, tus pasajes ya están pagados en USDC." |
| 2B | 0:31–0:43 | **Captura real** | Teléfono al centro, estilo Coco: PASO 1 escanea el QR · PASO 2 toca Pagar · PASO 3 ¡Pasaje pagado! | Etiquetas "PASO N DE 4" | "Escaneas el QR de la unidad, tocas pagar, y listo." |
| 2C | 0:43–0:49 | IA | El teléfono del chofer brilla verde, él sonríe; la gente sube en fila sin parar | — | "El chofer lo ve al instante." |
| 2D | 0:49–0:55 | **Captura real** ★ | **LA NOTIFICACIÓN (dueño 2026-11-29: "es muy importante mostrar eso")**: pantalla del chofer con "Avisos activos" → baja el banner del sistema **"Pasaje recibido — Unidad 14 · 1 pasaje · 0,20 USDC · pasajero …"** con el doble pitido de la app (880 → 1320 Hz) y el teléfono vibra (sacudida corta del marco) → la tarjeta verde "Pasaje recibido · hace 1 s · verificado en Solana" brilla | "PASO 4 DE 4 · Al chofer le llega el aviso" | "Y al chofer le llega el aviso al instante, verificado en Solana. Sin efectivo, sin capturas, sin cola." |
| F | 0:55–1:00 | IA + gráfico | El autobús arranca por la avenida soleada → tarjeta final | Logo + frase oficial + pasaje-sigma.vercel.app + "Hecho en Solana" | "Pasaje App: prepaga con Solana y paga por QR, incluso sin internet." |

Voz medida a ~2,5 palabras por segundo (cabe en cada tramo).

---

## Prompts de cada clip de IA (Veo 3.1 Fast, 9:16)

### 1A · La cola (8 s)
`duration_secs: 8` · `generate_audio: true`
```
Wide handheld shot, slightly low angle, vertical 9:16. A long, tangled queue of 20 tired commuters waits to board
BUS at PLACE. At the open sliding door, DRIVER collects crumpled cash bills one by one, counts them slowly, and shakes
his head because he has no change. People sigh, check their watches, fan themselves with their hands. Hazy warm morning
light, dust in the air. STYLE. Satirical tone through exaggeration: the queue is absurdly long and barely moves.
Audio: street traffic, distant car horns, coins clinking, murmuring crowd. DRIVER says in Venezuelan Spanish:
"¿Alguien tiene sencillo? ¡Sencillo, por favor!"
```

### 1B · "Ya se lo mandé" (8 s)
`duration_secs: 8` · `start_frame`: último cuadro de 1A (misma toma)
```
Medium close-up over the shoulder of DRIVER, vertical 9:16. DRIVER squints at his smartphone, scrolling slowly to
verify a mobile bank transfer; the phone screen faces away from camera and is not readable. A passenger in front of
him holds up her own phone with a screenshot, impatient. Behind her the queue grows restless; a man raises his arms.
PLACE. Tense, slow, comic frustration. STYLE. Audio: car horns, impatient murmurs.
Passenger says in Venezuelan Spanish: "¡Ya se lo mandé, mire!" DRIVER answers: "No me ha llegado, mi amor."
```

### 1C · El reloj (6 s)
`duration_secs: 6`
```
Slow push-in on PROTAGONIST at the very end of the queue at PLACE, vertical 9:16. She checks her wristwatch, then
looks up exasperated as BUS pulls away full without her, leaving a puff of exhaust. She closes her eyes and exhales.
Satirical, deadpan comedy timing. Hazy morning sun. STYLE. Audio: bus engine accelerating away, a single comic
silence, distant horn.
```

### 2A · Sube y paga (6 s)
`duration_secs: 6`
```
Medium shot from inside BUS, vertical 9:16. The next morning, PROTAGONIST steps up through the sliding door with a
relaxed smile and holds her smartphone near a small square black-and-white QR sticker on the door frame; the phone
screen faces away from camera. DRIVER, seated, gives her a friendly nod. Bright clean morning light, calm atmosphere,
no queue outside. STYLE. Audio: soft street ambience, a short gentle phone chime.
```
(En edición: corte justo después del gesto, a la captura real 2B.)

### 2C · El chofer lo ve (6 s)
`duration_secs: 6`
```
Close shot of DRIVER at the wheel of BUS, vertical 9:16. His dashboard smartphone lights up with a soft green glow
(screen not readable). He glances at it, smiles and gives a small thumbs-up, eyes back on the road. Behind him,
passengers board one after another in a smooth, unhurried line and take their seats. Warm sunlight, calm and fluid.
STYLE. Audio: gentle engine hum, a soft notification sound, light relaxed chatter.
```

### F · Se va tranquilo (4 s)
`duration_secs: 4`
```
Wide shot, vertical 9:16. BUS drives smoothly away down a sunny Caracas avenue with green trees and the mountain in
the background; the bus stop behind it is empty and calm. Golden morning light. STYLE. Audio: light upbeat ambience.
```

---

## La notificación (momento central, dueño 2026-11-29)
- Lo que hace la app de verdad al llegar un pago (TRACED `web/components/DriverPanel.tsx` announce): tarjeta verde que
  brilla 4 s, vibración [200, 80, 200] ms, doble pitido 880 Hz → 1320 Hz, y notificación del sistema con título
  "Pasaje recibido" y cuerpo "Unidad 14 · 1 pasaje · 0,20 USDC · pasajero <alias>" (`lib/fare-event.ts`).
- Grabado real (PROVEN 2026-11-29, `tools/ui-video.mjs`): "Activar avisos" → "Avisos activos: sonido y vibración +
  notificaciones" → tarjeta "Pasaje recibido · hace 1 s" ~1 s después del "¡Pasaje pagado!" del pasajero.
- El banner del sistema operativo no se puede grabar en un navegador automático: se reconstruye en edición con el
  texto EXACTO que manda la app y el mismo pitido. Mejor aún si el dueño graba la pantalla de su teléfono Android
  con /chofer/14 y avisos activos mientras alguien paga: ese banner real reemplaza al reconstruido.
- Pantalla dividida 50/50 un segundo: pasajero "¡Pasaje pagado!" a la izquierda, chofer recibiendo a la derecha.

## Capturas reales (2B y 2D) — las graba el cerebro
- Navegador automático en tamaño de teléfono sobre la página pública, grabando video: `/pagar/14` → escanear (QR de la
  unidad 14) → tocar **Pagar** → **¡Pasaje pagado!**; y `/chofer/14` recibiendo la tarjeta nueva.
- Montaje estilo Coco con ffmpeg: fondo `#0f0f0f`, teléfono al centro, etiqueta verde "PASO N DE 4" + frase corta arriba,
  zoom suave al botón que se toca.
- El inicio de sesión con Pollar (correo/Google) usa la cuenta real del dueño: si se quiere mostrar, se graba con su
  teléfono (grabación de pantalla) y se inserta antes de 2B.

## Mezcla (idea tomada de claude-animated-shorts, sin copiar código)
- La música baja sola cuando habla el narrador (ffmpeg `sidechaincompress`) y el volumen final queda fijo (`loudnorm`
  a −14 LUFS, pico ≤ −1 dBTP). Acercamiento lento constante en cada pantalla "PASO" (nada de toma quieta).

## Música (ElevenLabs Music)
- 0:00–0:22 (sátira): "comedic tense staccato tuba and pizzicato strings, slightly chaotic, 100 bpm, no vocals".
- 0:25–1:00 (Pasaje): "warm light Latin pop groove, soft guitar and marimba, optimistic, 105 bpm, no vocals".
- Música al 25 % bajo la voz; el audio nativo de los clips (cola, cornetas) se mantiene en la sátira.

## Voz del narrador (Text to Speech)
Voz en español latino, tono cercano, ritmo calmado. Texto completo (≈ 50 palabras):
> Así se paga el pasaje todos los días. … Con Pasaje, tus pasajes ya están pagados en USDC. Escaneas el QR de la
> unidad, tocas pagar, y listo. El chofer lo ve al instante. Sin efectivo, sin capturas, sin cola. Y sin internet, por
> SMS. Pasaje App: prepaga con Solana y paga por QR, incluso sin internet.

## Checklist antes de entregar
- [ ] Ningún texto generado por IA en los clips (si aparece, se recorta o se repite el clip).
- [ ] Toda pantalla de la app es captura real de la página pública, del mismo día.
- [ ] "Dramatización" visible en los clips de IA.
- [ ] No aparece la palabra SOL; la frase final es la oficial.
- [ ] Duración ≤ 60 s, 9:16, 1080×1920, subtítulos quemados.
