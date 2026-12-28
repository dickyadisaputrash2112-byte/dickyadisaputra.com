function lum(hex: string): number {
  const m = hex.replace('#', '')
  const v = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255)
  const [r, g, b] = v.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Rasio kontras WCAG antara dua warna hex. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

export const isHex = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s)

/** Pilih warna teks yang terbaca otomatis untuk sebuah warna bingkai. */
export function readableTextFor(frame: string): string {
  const dark = '#2E2622'
  const light = '#F6F0E6'
  return contrastRatio(frame, dark) >= contrastRatio(frame, light) ? dark : light
}
