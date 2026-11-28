// Pasaje identity (owner 2026-11-28): Solana purple -> green on AMOLED black, big buttons, high contrast.
// Guards src/pasaje/theme.ts (same tokens as web/app/globals.css), WCAG AA contrast, 56+ dp targets, the counter split,
// and that the Pasaje screens no longer carry the old light/emerald palette.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { C, contrast, GRADIENT, splitCount, TAP } from '../src/pasaje/theme.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(path.join(root, p), 'utf8')

test('theme: Solana palette, same values as the web CSS variables', () => {
  assert.equal(C.bg, '#000000')
  assert.equal(C.bg2, '#0B0B10')
  assert.equal(C.surface, '#14141C')
  assert.equal(C.purple, '#9945FF')
  assert.equal(C.green, '#14F195')
  assert.equal(C.text, '#FFFFFF')
  assert.equal(C.muted, '#A1A1B5')
  assert.deepEqual([...GRADIENT], ['#9945FF', '#14F195'])
  const webCss = path.join(root, '..', 'web', 'app', 'globals.css')
  if (existsSync(webCss)) {
    const css = readFileSync(webCss, 'utf8').toLowerCase()
    for (const [k, v] of [['bg', C.bg], ['bg2', C.bg2], ['surface', C.surface], ['purple', C.purple], ['green', C.green], ['text', C.text], ['muted', C.muted], ['danger', C.danger]]) {
      assert.ok(css.includes(`--${k}: ${v.toLowerCase()};`), `web --${k} = ${v}`)
    }
  }
})

test('theme: every text/background pair is >= 4.5:1', () => {
  const pairs = [
    ['text on bg', C.text, C.bg],
    ['text on surface', C.text, C.surface],
    ['muted on bg', C.muted, C.bg],
    ['muted on surface', C.muted, C.surface],
    ['purpleText on bg', C.purpleText, C.bg],
    ['green on bg', C.green, C.bg],
    ['green on surface', C.green, C.surface],
    ['danger on bg', C.danger, C.bg],
    ['amber on bg', C.amber, C.bg],
    ['ink on gradient start', C.ink, C.purple],
    ['ink on gradient end', C.ink, C.green],
    ['ink on green2', C.ink, C.green2],
    ['ink on danger', C.ink, C.danger],
    ['notice ok', C.okText, C.okBg],
    ['notice warn', C.warnText, C.warnBg],
    ['notice bad', C.badText, C.badBg],
    ['notice info', C.infoText, C.infoBg],
  ]
  for (const [name, fg, bg] of pairs) {
    const c = contrast(fg, bg)
    assert.ok(c >= 4.5, `${name}: ${fg} on ${bg} = ${c.toFixed(2)}:1`)
  }
})

test('theme: counter sentence splits around its number', () => {
  assert.deepEqual(splitCount('Te quedan 24 pasajes'), { before: 'Te quedan', count: '24', after: 'pasajes' })
  assert.deepEqual(splitCount('Te queda 1 pasaje'), { before: 'Te queda', count: '1', after: 'pasaje' })
  assert.equal(splitCount('Conecta tu billetera'), null)
  assert.equal(splitCount(null), null)
})

test('ui: big buttons >= 56 dp, primary = gradient, secondary = outline, haptic tick', () => {
  assert.ok(TAP >= 56)
  const ui = read('src/pasaje/ui.tsx')
  assert.match(ui, /min-h-\[88px\]/)
  assert.match(ui, /variant === 'primary' \? <GradientFill/)
  assert.match(ui, /variant === 'secondary' && \{ backgroundColor: C\.surface, borderColor: C\.purple, borderWidth: 2 \}/)
  assert.match(ui, /onPress=\{\(\) => \{\s*tap\(\)/)
  assert.match(ui, /<GradientNumber value=\{parts\.count\}/)
})

test('screens: no leftover light/emerald palette in the Pasaje screens', () => {
  const files = [
    'src/pasaje/ui.tsx',
    'src/pasaje/unit-picker.tsx',
    ...['home', 'pagar', 'consultar', 'preparar', 'sin-internet', 'comprar', 'chofer'].map((s) => `src/features/pasaje/${s}-screen.tsx`),
  ]
  for (const f of files) {
    const src = read(f)
    assert.doesNotMatch(src, /emerald-|neutral-|sky-|text-red-|text-amber-|#059669|#064E3B/, f)
  }
})

test('app.json + nav header: AMOLED black splash, dark UI, Solana tint', () => {
  const app = JSON.parse(read('app.json')).expo
  assert.equal(app.userInterfaceStyle, 'dark')
  assert.equal(app.android.adaptiveIcon.backgroundColor, '#000000')
  const splash = app.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen')[1]
  assert.equal(splash.backgroundColor, '#000000')
  for (const img of ['icon.png', 'splash-icon.png', 'android-icon-foreground.png', 'android-icon-background.png', 'android-icon-monochrome.png']) {
    assert.deepEqual([...readFileSync(path.join(root, 'assets', 'images', img)).subarray(1, 4)], [0x50, 0x4e, 0x47], `${img} is a PNG`)
  }
  const useTheme = read('src/features/shell/data-access/use-theme.ts')
  assert.doesNotMatch(useTheme, /#059669/)
  assert.match(useTheme, /C\.green/)
})
