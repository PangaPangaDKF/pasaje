// Pasaje identity (owner, 2026-11-28): a BUS front + a PHONE PAYING (check), on the Solana gradient
// (#9945FF -> #14F195) with AMOLED black. One SVG geometry, rendered to every size from code:
//   mobile/assets/images: icon.png (1024, full bleed) · android-icon-foreground.png (glyph in the 61 % safe circle,
//     transparent) · android-icon-background.png (gradient) · android-icon-monochrome.png (white silhouette)
//     splash-icon.png (gradient tile, transparent around; splash background #000 in app.json) · favicon.png (48)
//   web/public: icon.svg (master) · icon-192.png · icon-512.png · icon-maskable-512.png · apple-touch-icon.png (180)
//     favicon.png (48)
// PNGs need `sharp` (already in web/node_modules through Next). Resolution order: --sharp <dir>, SHARP_PATH env,
// mobile, ../web.
// Without sharp it still writes the SVGs and keeps the existing PNGs (prints what it skipped).
// Run: node scripts/make-icons.mjs  (idempotent; prints the files written)
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MOBILE_OUT = path.join(HERE, '..', 'assets', 'images')
const WEB_OUT = path.join(HERE, '..', '..', 'web', 'public')

export const PURPLE = '#9945FF'
export const GREEN = '#14F195'
export const BLACK = '#000000'

// ---------- geometry, 512-unit canvas ----------
// Bus front (left) and phone (right, overlapping). Glyph bbox ~ x 52..428, y 92..452 -> recentred by translate.
const BUS = {
  body: '<rect x="72" y="92" width="260" height="288" rx="46"/>',
  mirrors: '<rect x="50" y="168" width="26" height="70" rx="10"/><rect x="328" y="168" width="26" height="70" rx="10"/>',
  wheels: '<rect x="96" y="350" width="56" height="70" rx="16"/><rect x="252" y="350" width="56" height="70" rx="16"/>',
  holes:
    '<rect x="132" y="112" width="140" height="24" rx="10"/>' + // route sign
    '<rect x="98" y="156" width="208" height="110" rx="20"/>' + // windshield
    '<circle cx="124" cy="318" r="20"/><circle cx="280" cy="318" r="20"/>', // lights
}
const PHONE = { x: 262, y: 196, w: 166, h: 256, r: 34, gap: 16 }
const SCREEN = { x: 280, y: 224, w: 130, h: 180, r: 14 }
const CHECK = 'M306 314 l28 28 l50 -58'
const HOMEBAR = '<rect x="322" y="420" width="46" height="12" rx="6"/>'
const GLYPH_CENTER = { x: 240, y: 272 }

const rect = ({ x, y, w, h, r }, extra = 0) =>
  `<rect x="${x - extra}" y="${y - extra}" width="${w + 2 * extra}" height="${h + 2 * extra}" rx="${r + extra}"/>`

/**
 * One glyph, any palette. bus/phone = ink colors; screen = color or null (transparent); check = stroke color.
 * Holes (windows, lights, the ring around the phone) are always transparent so the background shows through.
 */
function glyph({ bus, phone, screen, check, scale = 1, id = 'p' }) {
  const t = `translate(256 256) scale(${scale}) translate(${-GLYPH_CENTER.x} ${-GLYPH_CENTER.y})`
  return (
    `<defs>` +
    `<mask id="${id}-bus" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">` +
    `<rect width="512" height="512" fill="#fff"/><g fill="#000">${BUS.holes}${rect(PHONE, PHONE.gap)}</g></mask>` +
    `<mask id="${id}-phone" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">` +
    `<rect width="512" height="512" fill="#fff"/><g fill="#000">${HOMEBAR}${screen ? '' : rect(SCREEN)}</g></mask>` +
    `</defs>` +
    `<g transform="${t}">` +
    `<g fill="${bus}" mask="url(#${id}-bus)">${BUS.body}${BUS.mirrors}${BUS.wheels}</g>` +
    `<g fill="${phone}" mask="url(#${id}-phone)">${rect(PHONE)}</g>` +
    (screen ? `<g fill="${screen}">${rect(SCREEN)}</g>` : '') +
    `<path d="${CHECK}" fill="none" stroke="${check}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</g>`
  )
}

const gradient = (id) =>
  `<defs><linearGradient id="${id}" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">` +
  `<stop offset="0" stop-color="${PURPLE}"/><stop offset="1" stop-color="${GREEN}"/></linearGradient></defs>`

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${body}</svg>`
const FULL = { bus: BLACK, phone: '#FFFFFF', screen: BLACK, check: GREEN }

/** Gradient tile + glyph. corner = 0 for full bleed (store icons, maskable), 112 for a rounded tile. */
export function iconSvg({ corner = 112, scale = 0.94, inset = 0 } = {}) {
  const s = 512 - 2 * inset
  return svg(
    gradient('g') +
      `<rect x="${inset}" y="${inset}" width="${s}" height="${s}" rx="${corner}" fill="url(#g)"/>` +
      `<g transform="translate(256 256) scale(${s / 512}) translate(-256 -256)">${glyph({ ...FULL, scale })}</g>`,
  )
}
export const foregroundSvg = () => svg(glyph({ ...FULL, scale: 0.6, id: 'f' }))
export const backgroundSvg = () => svg(gradient('g') + '<rect width="512" height="512" fill="url(#g)"/>')
export const monochromeSvg = () =>
  svg(glyph({ bus: '#FFFFFF', phone: '#FFFFFF', screen: null, check: '#FFFFFF', scale: 0.6, id: 'm' }))

function loadSharp() {
  const flag = process.argv.indexOf('--sharp')
  const tries = [flag > 0 ? process.argv[flag + 1] : null, process.env.SHARP_PATH, path.join(HERE, '..', 'package.json'), path.join(WEB_OUT, '..', 'package.json')]
  for (const t of tries) {
    if (!t) continue
    try {
      const req = createRequire(t.endsWith('package.json') ? t : path.join(t, 'x.js'))
      return req(t.endsWith('package.json') ? 'sharp' : t)
    } catch {
      /* next */
    }
  }
  return null
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(MOBILE_OUT, { recursive: true })
  const webIcon = iconSvg()
  writeFileSync(path.join(WEB_OUT, 'icon.svg'), webIcon + '\n')
  console.log('web/public/icon.svg', webIcon.length, 'bytes')

  const sharp = loadSharp()
  if (!sharp) {
    console.log('sharp not found (set SHARP_PATH or install web deps): PNGs NOT regenerated, existing ones kept')
    process.exit(0)
  }
  const png = (s, size) => sharp(Buffer.from(s), { density: (72 * size) / 512 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer()
  const jobs = [
    [MOBILE_OUT, 'icon.png', iconSvg({ corner: 0 }), 1024],
    [MOBILE_OUT, 'android-icon-foreground.png', foregroundSvg(), 1024],
    [MOBILE_OUT, 'android-icon-background.png', backgroundSvg(), 1024],
    [MOBILE_OUT, 'android-icon-monochrome.png', monochromeSvg(), 1024],
    [MOBILE_OUT, 'splash-icon.png', iconSvg({ corner: 112, inset: 40 }), 1024],
    [MOBILE_OUT, 'favicon.png', iconSvg(), 48],
    [WEB_OUT, 'icon-192.png', iconSvg(), 192],
    [WEB_OUT, 'icon-512.png', iconSvg(), 512],
    [WEB_OUT, 'icon-maskable-512.png', iconSvg({ corner: 0, scale: 0.7 }), 512],
    [WEB_OUT, 'apple-touch-icon.png', iconSvg({ corner: 0 }), 180],
    [WEB_OUT, 'favicon.png', iconSvg(), 48],
  ]
  for (const [dir, name, s, size] of jobs) {
    const buf = await png(s, size)
    writeFileSync(path.join(dir, name), buf)
    console.log(path.relative(path.join(HERE, '..', '..'), path.join(dir, name)), size, buf.length, 'bytes')
  }
}
