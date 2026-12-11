import { describe, expect, it } from 'vitest'
import { activeOptions, DEFAULT_CONFIG } from '../../src/config/defaults'
import { contrastRatio } from '../../src/lib/contrast'
import { applyFilter, mulberry32 } from '../../src/render/filters'
import { slotSeed } from '../../src/render/compose'
import { EXTRA_FILTERS } from '../../src/config/filterPresets'
import { upgradeDemoCatalog } from '../../src/config/catalog'

function img(n = 64 * 64) {
  const d = new Uint8ClampedArray(n * 4)
  const r = mulberry32(99)
  for (let i = 0; i < d.length; i++) d[i] = i % 4 === 3 ? 255 : Math.floor(r() * 256)
  return d
}

describe('filter piksel', () => {
  it.each(EXTRA_FILTERS)('$label mengubah piksel secara deterministik tanpa mengubah alpha', ({ id }) => {
    const original = img()
    const a = original.slice(), b = original.slice()
    applyFilter(a, id, 867, { width: 64, height: 64 })
    applyFilter(b, id, 867, { width: 64, height: 64 })
    expect(a).not.toEqual(original)
    expect(a).toEqual(b)
    for (let i = 3; i < a.length; i += 4) expect(a[i]).toBe(original[i])
  })

  it('keenam preset memiliki hasil yang berbeda pada sumber yang sama', () => {
    const results = EXTRA_FILTERS.map(({ id }) => {
      const data = img()
      applyFilter(data, id, 42, { width: 64, height: 64 })
      return Buffer.from(data).toString('base64')
    })
    expect(new Set(results).size).toBe(6)
  })

  it('Night Film membuat halo merah di sekitar bagian terang, bukan seluruh bingkai', () => {
    const plain = new Uint8ClampedArray(32 * 32 * 4)
    for (let i = 3; i < plain.length; i += 4) plain[i] = 255
    const bright = plain.slice()
    const center = (16 * 32 + 16) * 4
    bright[center] = bright[center + 1] = bright[center + 2] = 255
    applyFilter(plain, 'night800t', 1, { width: 32, height: 32 })
    applyFilter(bright, 'night800t', 1, { width: 32, height: 32 })
    const near = (15 * 32 + 16) * 4
    expect(bright[near]).toBeGreaterThan(plain[near])
    expect(bright[near] - plain[near]).toBeGreaterThan(bright[near + 2] - plain[near + 2])
    expect(bright[0]).toBe(plain[0])
  })

  it('shutter drag menambahkan jejak cahaya ke arah kanan tanpa membungkus tepi', () => {
    const dark = new Uint8ClampedArray(64 * 32 * 4)
    for (let i = 3; i < dark.length; i += 4) dark[i] = 255
    const light = dark.slice()
    for (let y = 0; y < 32; y++) {
      const i = (y * 64 + 3) * 4
      light[i] = light[i + 1] = light[i + 2] = 255
    }
    applyFilter(dark, 'shutterdrag', 9, { width: 64, height: 32 })
    applyFilter(light, 'shutterdrag', 9, { width: 64, height: 32 })
    const trail = (16 * 64 + 5) * 4
    expect(light[trail]).toBeGreaterThan(dark[trail])
    const otherEdge = (16 * 64 + 63) * 4
    expect(light[otherEdge]).toBe(dark[otherEdge])
  })

  it('ukuran filter spasial yang tidak sesuai ditolak', () => {
    expect(() => applyFilter(img(), 'flash90s', 1, { width: 1, height: 1 })).toThrow()
  })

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
  it('empat gaya memiliki jumlah jepretan dan rasio JPG sesuai brief', () => {
    expect(activeOptions(DEFAULT_CONFIG).templates.map((t) => [t.label, t.shots, t.layout.width / t.layout.height])).toEqual([
      ['Together', 1, 3 / 2], ['Happy Chaos', 3, 1 / 2],
      ['A Little Memory', 2, 4 / 5], ['The Guest Portrait', 1, 4 / 5],
    ])
  })

  it('semua slot berada dalam kanvas dan crop arsip sesuai crop komposisi', () => {
    for (const t of activeOptions(DEFAULT_CONFIG).templates) {
      expect(t.layout.slots).toHaveLength(t.shots)
      const first = t.layout.slots[0]
      for (const s of t.layout.slots) {
        expect(s.x + s.w).toBeLessThanOrEqual(t.layout.width)
        expect(s.y + s.h).toBeLessThanOrEqual(t.layout.height)
        expect(s.w / s.h).toBeCloseTo(first.w / first.h)
      }
      if (t.shots > 1) expect(t.companion!.slots[0].w / t.companion!.slots[0].h).toBeCloseTo(first.w / first.h)
      else expect(t.companion).toBeNull()
    }
  })

  it('upgrade demo lama menambahkan enam filter dan empat gaya tanpa mereset warna/identitas', () => {
    const old = structuredClone(DEFAULT_CONFIG)
    delete old.catalogVersion
    old.filters = old.filters.slice(0, 4)
    old.templates = old.templates.filter((t) => ['single-editorial', 'photo-strip'].includes(t.id)).map((t) => ({ ...t, enabled: true }))
    old.identity.coupleNames = 'Pemilik & Pasangan'
    old.palettes[0].frame = '#FAEEDD'
    old.defaults.templateId = 'photo-strip'
    old.defaults.paletteId = 'sage'
    const upgraded = upgradeDemoCatalog(old)
    expect(upgraded.filters).toHaveLength(10)
    expect(activeOptions(upgraded).templates).toHaveLength(4)
    expect(upgraded.identity).toEqual(old.identity)
    expect(upgraded.palettes).toEqual(old.palettes)
    expect(upgraded.defaults).toEqual({ ...old.defaults, templateId: 'happy-chaos' })
    expect(upgraded.templates.find((t) => t.id === 'photo-strip')?.layout.height).toBe(2400)
    expect(old.filters).toHaveLength(4)
  })

  it('konfigurasi terkini mempertahankan pilihan aktif/nonaktif admin', () => {
    const config = structuredClone(DEFAULT_CONFIG)
    config.filters.find((f) => f.id === 'night800t')!.enabled = false
    expect(upgradeDemoCatalog(config)).toBe(config)
    expect(activeOptions(config).filters.some((f) => f.id === 'night800t')).toBe(false)
  })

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
