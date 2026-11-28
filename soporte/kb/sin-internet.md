# Pagar sin internet

## ¿Cómo preparo el pago sin internet?
Antes de salir, con internet, toca "Preparar pago sin internet". La app deja listos unos pagos sin internet en tu
teléfono (cada uno sirve una sola vez). Ábrela en el navegador del teléfono: el pago sin internet no funciona dentro de
Coco Wallet, porque Coco necesita datos para abrir.

## ¿Cómo pago sin internet?
Toca "Pagar sin internet" y escanea el QR de la unidad (leer un QR no necesita datos). Tu teléfono firma el pago ahí
mismo y tienes dos formas de entregarlo:
1. Un solo mensaje de texto (SMS) "PSJ <unidad> <k> <firma>": la app lo arma y abre tu app de mensajes, tú solo le das
   enviar. Se cobra de tu saldo del teléfono; la app te dice el costo antes del primer uso.
2. Un QR firmado que el chofer escanea con su teléfono (él sí tiene internet). No gasta tu saldo.

## ¿El chofer o el proveedor de SMS pueden falsificar un pago?
No. El pago lo firma tu teléfono con tu propia clave. El sistema revisa que tu firma corresponda exactamente a ese
pago antes de enviarlo; nadie puede cambiarlo ni inventar uno a tu nombre.

## ¿Cuántos pagos sin internet tengo?
Los ves en "Consultar pasajes" ("pagos sin internet: K"). Cada pago sin internet gasta uno de esos espacios. Cuando se
acaban, conéctate una vez y vuelve a tocar "Preparar pago sin internet".

## ¿Cuándo le llega el aviso al chofer si pagué sin internet?
Cuando tu mensaje (o el QR firmado que escaneó el chofer) llega al sistema, se confirma en Solana y al chofer le
aparece "Pasaje recibido". Con SMS puede tardar lo que tarde el mensaje en llegar.

## ¿Cuánto cuesta el mensaje?
El mensaje se cobra de tu saldo del teléfono según la tarifa del proveedor de mensajes, y la app te dice el costo antes
del primer uso. En esta demo el proveedor de SMS es simulado.

## ¿Puedo consultar mis pasajes por SMS?
Sí: el comando SALDO por SMS responde "Te quedan N pasajes · pagos offline disponibles: K", solo al número inscrito.
En esta demo el proveedor de SMS es simulado.
