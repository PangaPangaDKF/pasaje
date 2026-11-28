# FUENTES — cada número del pitch, con su enlace (investigado 2026-11-27)

> Regla: si un número no está en esta tabla, no se dice en el pitch. Lo que no pudimos verificar va como
> `<<dato por confirmar>>`. Fecha de consulta de todas las fuentes: 27-nov-2026.

| # | Dato | Valor exacto | Fuente (URL) | Nota de confianza |
|---|---|---|---|---|
| F1 | Pasaje urbano mínimo (unidades privadas), Gran Caracas y Carabobo | **Bs. 230 desde el 1-nov-2026**, referencia **US$ 0,25** a tasa BCV, se actualiza el 1° de cada mes (mecanismo acordado en mayo 2026 entre Ejecutivo y transportistas) | https://eldiario.com/2026/10/31/aumento-pasaje-urbano-noviembre/ | Prensa; anuncio de Adolfo Alfonso (Sindicato del Transporte de Carabobo). Antes: Bs. 220 (oct) https://eldiario.com/2026/09/30/aumento-pasaje-urbano-5/ · Bs. 200 (sep) https://eldiario.com/2026/08/31/aumento-pasaje-urbano-4/ |
| F2 | Recargo por pagar con Pago Móvil (Maturín) | **Bs. 20 extra** por pasaje pagado con Pago Móvil; excusa del cobrador según un pasajero: "en ocasiones las personas no le hacen el pago" | https://eldiario.com/2026/09/10/cobro-adicional-transporte-maturin/ | Testimonio de usuarios en prensa (10-sep-2026) |
| F3 | Estafa con capturas falsas de Pago Móvil | Detenido en Zulia por pedir delivery y "adjuntar capturas de pantalla falsificadas" como pago; víctima: un local de comida rápida; detenido intentando un pedido de Bs. 27.500 | https://prensamercosur.org/2026/10/17/detenido-en-zulia-por-estafar-a-comercios-con-pagos-moviles-falsos/ | Policía del Zulia (Sipez/CPBEZ) vía prensa (17-oct-2026). Es un comercio, no un chofer: lo usamos como ejemplo del método, no como estadística del transporte |
| F4 | Peso de Pago Móvil | **63 % de las operaciones comerciales**; **más de 8.500 operaciones por minuto** (junio 2026) | https://criptonoticias.com/comunidad/adopcion/pagomovil-63-operaciones-venezuela-compite-usdt | Declaración de Richard Ujueta (Cavecom-e) citada por El Nacional (16-oct-2026). No es cifra de Sudeban/BCV |
| F5 | Android en Venezuela | **94,14 %** del tráfico web móvil (octubre 2026); iOS 5,86 % | https://gs.statcounter.com/os-market-share/mobile/venezuela | Cuota de tráfico web, **no** es posesión de teléfonos |
| F6 | Actividad cripto en Venezuela (Chainalysis) | **US$ 39.100 millones** entre jul-2025 y jun-2026; 4° mercado de Latinoamérica; crecimiento "más del 100 %" (otras notas: 107,2 %) | https://www.criptonoticias.com/comunidad/adopcion/inflacion-venezuela-acelera-uso-criptomonedas-crece-mas-del-100/ | Prensa que cita a Chainalysis (23-sep-2026). No es solo stablecoins |
| F7 | USDT en el día a día | "USDT y USDC ganan terreno en Venezuela como herramientas para pagos, ahorro y recepción de fondos desde el exterior" | misma URL que F6 | Cualitativo. El "40 % de ingresos en USDT" de esa nota son testimonios: NO lo usamos como estadística |
| F8 | Ranking Chainalysis 2025 | Venezuela **18° del mundo**, **9°** ajustado por población | https://cointelegraph.com/news/venezuela-crypto-reliance-stablecoins-economic-crisis | Fuente secundaria (14-dic-2025) |
| F9 | Remesas | **US$ 2.800 millones** en el 1er semestre 2025 vs US$ 3.800 millones en el mismo período de 2024 | https://finanzasdigital.com/caida-remesas-venezuela-2025-leonardo-soto/ | Estimación del economista Leonardo Soto (19-jun-2025), no cifra oficial |
| F10 | Comisión de red en Solana | **5.000 lamports por firma** (0,000005 SOL); la paga la cuenta "fee payer" | https://solana.com/docs/core/fees/fee-structure | Docs oficiales ("currently"); puede cambiar por gobernanza |

## Comparables (posicionamiento)
| Producto | Qué hace | Fuente | En qué se diferencia Pasaje |
|---|---|---|---|
| **Movi by Bancamiga** | El pasajero paga el pasaje escaneando un QR; rutas urbanas de Gran Caracas (anuncio nov-2025) | https://lapatilla.com/2025/11/06/movi-by-bancamiga-transforma-el-cobro-de-pasaje-urbano/ (la página bloquea lectores automáticos; texto leído en el resumen del buscador) | Un banco, solo bolívares. Pasaje: plan prepagado con stablecoin **o** bolívares, prueba pública del pago, notificación verificada al chofer |
| **Banco de Venezuela + 3 sindicatos** | Pagos NFC en transporte público, primero Gran Caracas y Aragua; equipos y app sin detallar (anuncio 17-jun-2026) | https://eldiario.com/2026/06/17/pagos-nfc-transporte-publico/ | Requiere hardware/lectores; Pasaje funciona con un QR impreso y el teléfono del chofer |
| **App del IFE (tren Valles del Tuy)** | Pago del pasaje del tren con QR, recarga por bancos venezolanos (sep-2026) | https://eldiario.com/2026/09/08/aplicacion-ife-en-la-parada/ | Sistema estatal cerrado de un operador; Pasaje es para la unidad privada y su chofer |
| **Solana Pay** (protocolo) | Pagos por QR con liquidación en stablecoin, sin comisión de procesador | https://www.spark.money/research/solana-pay-protocol-merchant-adoption | Pasaje usa la misma idea (QR + `reference`) pero añade el plan de pasajes, 0 SOL para el pasajero y el aviso al chofer |

Conclusión de posicionamiento: **el mercado ya está moviendo el pasaje hacia QR y pago digital** (bancos y Estado lo están
probando). El hueco que nadie cubre según lo encontrado: **pagar en dólar digital o en bolívares desde un solo saldo de pasajes,
y que el chofer reciba una confirmación que no se puede falsificar con una captura**.

## Lo que NO encontramos (no se dice)
- Cifra de cuántas unidades / choferes de transporte urbano hay en Caracas o en Venezuela → `<<dato por confirmar>>`.
- Pasajes cobrados por unidad al día → `<<dato por confirmar>>` (solo usamos supuestos marcados).
- Porcentaje de pasajes pagados con efectivo vs Pago Móvil → `<<dato por confirmar>>`.
- Estadística de estafas con capturas falsas a **choferes** (solo hay casos en comercios, F3) → `<<dato por confirmar>>`.
- Penetración real de smartphones (personas con teléfono inteligente) → `<<dato por confirmar>>` (F5 es cuota de tráfico).
- Cifra de "30.000 transportistas" BDV/En La Parada: aparece en un blog no verificado → no se usa.
