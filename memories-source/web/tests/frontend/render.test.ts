import { describe, expect, it } from 'vitest'
import { activeOptions, DEFAULT_CONFIG } from '../../src/config/defaults'
import { contrastRatio } from '../../src/lib/contrast'
import { applyFilter, mulberry32 } from '../../src/render/filters'
import { slotSeed } from '../../src/render/compose'

function img(n = 64 * 64) {
  const d = new Uint8ClampedArray(n * 4)
  const r = mulberry32(99)
  for (let i = 0; i < d.length; i++) d[i] = i % 4 === 3 ? 255 : Math.floor(r() * 256)
  return d
}

describe('filter piksel', () => {
  it('Natural tidak mengubah piksel', () => {
    const a = img()
    const b = a.slice()
    applyFilter(b, 'natural', 1)
    expect(b).toEqual(a)
  })
  it('setiap filter selain Natural benar-benar mengubah piksel', () => {
    for (const f of ['warm', 'bw', 'softfilm'] as const) {
      const a = img()
      const b = a.slice()
      applyFilter(b, f, 1)
      expect(b).not.toEqual(a)
    }
  })
  it('Black & White menghasilkan R=G=B', () => {
    const b = img()
    applyFilter(b, 'bw', 1)
    for (let i = 0; i < b.length; i += 4) expect(b[i] === b[i + 1] && b[i + 1] === b[i + 2]).toBe(true)
  })
  it('Soft Film deterministik untuk seed yang sama, beda untuk seed lain', () => {
    const a = img(), b = img(), c = img()
    applyFilter(a, 'softfilm', 1234)
    applyFilter(b, 'softfilm', 1234)
    applyFilter(c, 'softfilm', 4321)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
  })
  it('seed slot berbeda per slot dan stabil', () => {
    expect(slotSeed(7, 0)).toBe(slotSeed(7, 0))
    expect(new Set([0, 1, 2].map((i) => slotSeed(7, i))).size).toBe(3)
  })
})

describe('konfigurasi default', () => {
  it('kontras teks semua palet ≥ 4.5', () => {
    for (const p of DEFAULT_CONFIG.palettes) expect(contrastRatio(p.frame, p.text), p.id).toBeGreaterThanOrEqual(4.5)
  })
  it('warna PRD dipakai apa adanya', () => {
    expect(DEFAULT_CONFIG.palettes.map((p) => p.frame)).toEqual(['#F6F0E6', '#BCC8B2', '#E8C9C5', '#702C3A', '#23364D', '#303030'])
  })
  it('konsep satu foto tersedia; slot pendamping strip sama rasio dengan slot strip', () => {
    const o = activeOptions(DEFAULT_CONFIG)
    expect(o.templates.some((t) => t.shots === 1)).toBe(true)
    const strip = DEFAULT_CONFIG.templates.find((t) => t.id === 'photo-strip')!
    const s = strip.layout.slots[0], c = strip.companion!.slots[0]
    expect(c.w / c.h).toBeCloseTo(s.w / s.h)
    expect(strip.layout.slots.every((x) => x.w === s.w && x.h === s.h)).toBe(true)
  })
  it('kunci palet hanya menampilkan satu warna', () => {
    const o = activeOptions({ ...DEFAULT_CONFIG, lockedPaletteId: 'navy' })
    expect(o.palettes.map((p) => p.id)).toEqual(['navy'])
  })
})
