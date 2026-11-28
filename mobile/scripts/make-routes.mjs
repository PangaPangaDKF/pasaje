// Writes the thin expo-router route files (src/app/<route>.tsx -> features/pasaje/<screen>). Idempotent.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app')
const routes = {
  index: ['HomeScreen', 'home-screen'],
  pagar: ['PagarScreen', 'pagar-screen'],
  consultar: ['ConsultarScreen', 'consultar-screen'],
  preparar: ['PrepararScreen', 'preparar-screen'],
  'sin-internet': ['SinInternetScreen', 'sin-internet-screen'],
  comprar: ['ComprarScreen', 'comprar-screen'],
  chofer: ['ChoferScreen', 'chofer-screen'],
}
for (const [file, [comp, mod]] of Object.entries(routes)) {
  writeFileSync(
    path.join(app, `${file}.tsx`),
    `import { ${comp} } from '@/features/pasaje/${mod}'\n\nexport default function Route() {\n  return <${comp} />\n}\n`,
  )
}
console.log(Object.keys(routes).length, 'routes')
