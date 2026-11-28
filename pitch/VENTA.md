# VENTA — cómo vender Pasaje después del hackatón

> **Para el dueño:** este es el plan para pasar de demo a primeros clientes. Todo lo marcado **SUPUESTO** es una propuesta
> para probar, no un dato. Los números con fuente están en `FUENTES.md`. Hoy Pasaje vive en **devnet, sin dinero real**:
> nada de esto se ofrece con dinero real antes de la revisión legal y de seguridad (ver "Riesgos").

## 1. Primer cliente: una cooperativa, una ruta
- **A quién:** una cooperativa o línea de transporte urbano con una ruta corta y choferes que ya cobran por Pago Móvil.
  `<<nombre de la cooperativa / ruta>>` (no hay acuerdo todavía; no se dice que exista).
- **Por qué ellos:** el problema es diario y visible: verificar transferencias manejando, discusiones por pagos que "no
  llegaron", recargos por desconfianza (en Maturín, Bs. 20 extra por pagar con Pago Móvil: F2).
- **Cómo llegar:** presentación cara a cara en la parada/terminal con el teléfono en la mano: el chofer ve la tarjeta verde
  en vivo con un pago de prueba. Una demo de 30 segundos vale más que un folleto.
- **Quién decide:** el directivo de la cooperativa (acepta el piloto) y cada chofer (pega el QR). Hay que convencer a los dos.

## 2. Oferta para choferes (gratis)
- **Qué recibe:** un QR impreso para su unidad, una página en su teléfono que se pone verde y vibra con cada pasaje pagado,
  la lista de pasajes del día con prueba en la cadena.
- **Qué paga:** nada en el piloto (`fee_bps = 0`). **SUPUESTO para después:** 0,5 % solo si elige cobro instantáneo a
  Pago Móvil vía proveedor local.
- **La frase:** "Usted maneja; Pasaje le avisa cuando le pagaron. Sin revisar el teléfono, sin capturas falsas."
- **Lo que hay que resolver antes:** cómo el chofer convierte su saldo en bolívares (proveedor local de Pago Móvil, heredado
  del diseño de Pago Local). Sin eso, el chofer no tiene razón para aceptar. → **Paso 1 de la lista de abajo.**

## 3. Oferta para pasajeros
- **Planes de pasajes:** compras N pasajes y siempre ves cuántos te quedan. **SUPUESTO de precio:** valor del pasaje del
  mes (US$ 0,25 en referencia, F1) + 3 % de comodidad. Ejemplo: 25 pasajes ≈ US$ 6,44.
- **Cómo pagas el plan:** dólar digital (USDT/USDC; el uso de stablecoins en Venezuela crece, F6–F7) o bolívares por Pago
  Móvil a un proveedor local.
- **Sin SOL:** el pasajero nunca compra SOL; Pasaje paga la comisión de la red (F10).
- **Coros de lucha (hoja de ruta):** cualquiera puede regalar pasajes; quien viaja seguido puede pedir uno el día que no
  tenga, con tope semanal y firma de un chofer. Es el gancho comunitario y de prensa.
- **Bienvenida:** **SUPUESTO:** los primeros 100 pasajeros de la ruta piloto reciben 2 pasajes regalados.

## 4. Precios — SUPUESTOS para el piloto
| Concepto | Piloto (4 semanas) | Después del piloto (propuesta) |
|---|---|---|
| Chofer | Gratis | Gratis; 0,5 % opcional por cobro instantáneo a Pago Móvil |
| Pasajero | Valor del pasaje, sin margen | +3 % sobre el plan |
| Recarga en bolívares | Sin diferencial | +1 % (costo del proveedor y tasa BCV) |
| Cooperativa | Gratis | US$ 3 por unidad al mes (panel, cierre del día, reportes) |

## 5. Qué medir en el piloto (lo que hoy NO sabemos y no inventamos)
| Pregunta | Cómo se mide | Hoy |
|---|---|---|
| ¿Cuántos pasajes cobra una unidad al día? | Contador de la página del chofer | `<<dato por confirmar>>` |
| ¿Cuánto tarda el aviso al chofer? | Hora de la tx vs hora de la tarjeta verde | Meta < 3 s; medido: `<<segundos medidos>>` |
| ¿Cuánto tiempo pierde un chofer verificando Pago Móvil? | Entrevista + cronómetro a 10 choferes antes del piloto | `<<dato por confirmar>>` |
| ¿Cuántos "no me llegó" o capturas falsas hay? | Registro del chofer antes vs durante el piloto | `<<dato por confirmar>>` |
| ¿Cuántos pasajeros compran un segundo plan? | Datos del programa (planes por wallet) | `<<dato por confirmar>>` |

Criterio de éxito (**SUPUESTO**, a decidir con el dueño): ≥ 50 % de los choferes de la ruta siguen usando Pasaje en la
semana 4 y ≥ 30 % de los pasajeros activos compran un segundo plan.

## 6. Competencia y posición (detalle en FUENTES.md)
- **Movi by Bancamiga** (QR de un banco, bolívares, Gran Caracas) · **Banco de Venezuela + 3 sindicatos** (NFC, anunciado,
  sin detalles de equipos) · **app del IFE** (tren, QR, estatal).
- **Lectura:** el sector ya está pasando al QR y lo digital. Pasaje no compite en "tener QR": compite en **un saldo de pasajes
  que acepta dólar digital y bolívares, sin SOL, con una prueba que el chofer puede creer**.
- **Riesgo competitivo:** un banco grande puede copiar el aviso al chofer. Nuestra defensa: abierto (cualquier wallet, Coco,
  bolívares), prueba pública en la cadena, y comunidad (coros de lucha).

## 7. Riesgos y regulación — NOTAS, no asesoría legal
- **Devnet hoy.** Pasar a dinero real exige revisión legal en Venezuela (manejo de divisas, criptoactivos, rol de "proveedor"
  que recibe Pago Móvil) → `<<consultar abogado>>`. No afirmar que es legal ni ilegal.
- **Tarifa regulada:** el pasaje lo fijan el Ejecutivo y los gremios cada mes (F1). La app debe leer el monto vigente y
  mostrarlo; nunca fijarlo ni cobrar por encima del oficial.
- **Custodia:** si Pasaje guarda dinero de pasajeros o choferes, es responsabilidad y riesgo regulatorio. Preferir que el
  saldo esté en la cuenta del pasajero en la cadena (FarePass), no en una cuenta nuestra.
- **Seguridad del relayer y del gas pool:** límites diarios y validación estricta (heredados de Pago Local, con revisión
  cruzada). Un relayer abierto puede ser drenado.
- **SMS sin internet (hoja de ruta):** el SMS se puede falsificar o interceptar; por eso PIN + código de un solo uso + tope
  de gasto aprobado con internet, y la app muestra el nivel de confianza.
- **Privacidad:** no guardar teléfonos ni PIN en claro; redactar datos personales en los registros.
- **Seguridad física:** el chofer no debe mirar el teléfono manejando; la vibración/sonido existe para eso.
- **Dependencia de datos móviles** del pasajero en el MVP.

## 8. Próximos pasos (en orden)
1. Cerrar el MVP en devnet y grabar el video (ver `VIDEO_MVP.md`).
2. Definir con el dueño cómo cobra el chofer en bolívares (proveedor local) — sin esto no hay venta al chofer.
3. Entrevistar a 10 choferes de una ruta (problema, tiempo perdido, recargos, capturas falsas) → llenar los `<<dato por confirmar>>`.
4. Revisión legal y de seguridad antes de cualquier dinero real.
5. Piloto de 4 semanas en una ruta; medir la tabla de la sección 5.
6. Con datos: segunda ruta, oferta SaaS a la cooperativa, canal Coco Wallet, coros de lucha.
