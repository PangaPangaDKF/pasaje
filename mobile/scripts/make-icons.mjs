// Generates Pasaje's icon set as PNG from code (no image tools, no deps): a white bus glyph on Pasaje green.
//   icon.png (1024, green rounded square) · android-icon-foreground.png (glyph in the 66 % safe zone, transparent)
//   android-icon-background.png (solid green) · android-icon-monochrome.png (white glyph, transparent)
//   splash-icon.png (white glyph, transparent; splash background = green in app.json) · favicon.png (48)
// Run: node scripts/make-icons.mjs  (idempotent; prints the files written)
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'images')
const GREEN = [5, 150, 105] // #059669
const DARK = [6, 78, 59] // #064E3B (windows on the full icon)

// ---------- PNG encoder (RGBA, 8-bit) ----------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
export function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------- shapes in unit space [0,1] ----------
const rrect = (x0, y0, x1, y1, r) => (x, y) => {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r))
  const cy = Math.max(y0 + r, Math.min(y, y1 - r))
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r

// Bus glyph (front view), designed in a 1x1 box. Returns 'body' | 'hole' | null.
const body = [rrect(0.2, 0.16, 0.8, 0.76, 0.09), rrect(0.26, 0.7, 0.38, 0.86, 0.04), rrect(0.62, 0.7, 0.74, 0.86, 0.04), rrect(0.14, 0.34, 0.2, 0.5, 0.02), rrect(0.8, 0.34, 0.86, 0.5, 0.02)]
const holes = [rrect(0.27, 0.3, 0.73, 0.52, 0.04), circle(0.32, 0.63, 0.045), circle(0.68, 0.63, 0.045), rrect(0.36, 0.2, 0.64, 0.25, 0.02)]
const pillar = rrect(0.485, 0.3, 0.515, 0.52, 0)
function glyph(x, y) {
  if (!body.some((f) => f(x, y))) return null
  if (pillar(x, y)) return 'body'
  return holes.some((f) => f(x, y)) ? 'hole' : 'body'
}

/**
 * Render: bg = null (transparent) | [r,g,b]; holeColor = what shows through windows/lights (null = transparent);
 * scale = glyph size relative to the canvas; corner = background corner radius (unit) or 0 for a full square.
 */
function render(size, { bg, fg = [255, 255, 255], holeColor = null, scale = 0.8, corner = 0, ss = 4 }) {
  const buf = Buffer.alloc(size * size * 4)
  const bgShape = corner ? rrect(0, 0, 1, 1, corner) : () => true
  const off = (1 - scale) / 2
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (px + (sx + 0.5) / ss) / size
          const v = (py + (sy + 0.5) / ss) / size
          let c = bg && bgShape(u, v) ? bg : null
          const gl = glyph((u - off) / scale, (v - off) / scale)
          if (gl === 'body') c = fg
          else if (gl === 'hole') c = holeColor ?? (bg && bgShape(u, v) ? bg : null)
          if (c) {
            r += c[0]
            g += c[1]
            b += c[2]
            a += 1
          }
        }
      }
      const n = ss * ss
      const i = (py * size + px) * 4
      if (a) {
        buf[i] = Math.round(r / a)
        buf[i + 1] = Math.round(g / a)
        buf[i + 2] = Math.round(b / a)
      }
      buf[i + 3] = Math.round((255 * a) / n)
    }
  }
  return encodePng(size, size, buf)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(OUT, { recursive: true })
  const files = {
    'icon.png': render(1024, { bg: GREEN, holeColor: DARK, scale: 0.72, corner: 0.2, ss: 3 }),
    'android-icon-foreground.png': render(1024, { bg: null, holeColor: DARK, scale: 0.5, ss: 3 }),
    'android-icon-background.png': render(1024, { bg: GREEN, scale: 0, ss: 1 }),
    'android-icon-monochrome.png': render(1024, { bg: null, scale: 0.5, ss: 3 }),
    'splash-icon.png': render(1024, { bg: null, holeColor: DARK, scale: 0.8, ss: 3 }),
    'favicon.png': render(48, { bg: GREEN, holeColor: DARK, scale: 0.8, corner: 0.2, ss: 4 }),
  }
  for (const [name, png] of Object.entries(files)) {
    writeFileSync(path.join(OUT, name), png)
    console.log(name, png.length, 'bytes')
  }
}
