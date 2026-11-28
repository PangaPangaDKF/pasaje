// Pasaje identity (owner 2026-11-28): a bus + a phone paying; Solana purple #9945FF -> green #14F195 on AMOLED black;
// Seeker-app look (very big rounded buttons, bold type, high contrast). Same tokens as web/app/globals.css.
// Pure TS (no React Native imports) so tests/theme.test.mjs can check contrast in node.

export const C = {
  bg: '#000000',
  bg2: '#0B0B10',
  surface: '#14141C',
  surface2: '#1C1C28',
  line: '#2A2A3A',
  text: '#FFFFFF',
  muted: '#A1A1B5',
  purple: '#9945FF',
  purpleText: '#C4A1FF', // purple for text on dark surfaces
  purpleDeep: '#7A2EE6',
  green: '#14F195',
  green2: '#0FBF78',
  ink: '#000000', // text on gradient / green fills
  amber: '#FBBF24',
  danger: '#FF5C7A',
  // notices: [background, text]
  okBg: '#062A1C',
  okText: '#A7F9D4',
  warnBg: '#241B06',
  warnText: '#FDE68A',
  badBg: '#2A0F16',
  badText: '#FFC2CD',
  infoBg: '#1A1330',
  infoText: '#DCCBFF',
} as const

/** The Solana gradient, start -> end (135deg on web; top-left -> bottom-right on mobile). */
export const GRADIENT = [C.purple, C.green] as const

/** Minimum touch target (dp). Home buttons are much bigger (88+). */
export const TAP = 56

/** WCAG relative luminance / contrast ratio for #RRGGBB colors. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * Splits the counter sentence around its number so the number can be drawn big in gradient text:
 * "Te quedan 24 pasajes" -> { before: 'Te quedan', count: '24', after: 'pasajes' }. No number -> null.
 */
export function splitCount(text: string | null | undefined): { before: string; count: string; after: string } | null {
  const m = /^(.*?)(\d+)(.*)$/.exec(text ?? '')
  if (!m) return null
  return { before: m[1].trim(), count: m[2], after: m[3].trim() }
}
