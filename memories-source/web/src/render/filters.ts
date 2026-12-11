import type { FilterId } from '../config/types'

/** PRNG deterministik (mulberry32). Seed yang sama -> urutan yang sama. */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function randomSeed(): number {
  const a = new Uint32Array(1)
  crypto.getRandomValues(a)
  return a[0] >>> 0
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))

function lut(fn: (v: number) => number): Uint8ClampedArray {
  const t = new Uint8ClampedArray(256)
  for (let i = 0; i < 256; i++) t[i] = clamp(fn(i))
  return t
}

// LUT dibuat sekali.
const WARM_R = lut((v) => v * 1.05 + 6)
const WARM_G = lut((v) => v * 1.01 + 2)
const WARM_B = lut((v) => v * 0.9 + 2)
const BW_TONE = lut((v) => 128 + (v - 128) * 0.9 + 6) // kontras lembut
const FILM_TONE = lut((v) => 14 + (128 + (v - 128) * 0.86 - 14) * 0.96) // hitam sedikit terangkat

/**
 * Terapkan filter langsung ke piksel RGBA (in-place). Fungsi murni terhadap
 * (data, filter, seed): masukan sama -> keluaran byte-identik.
 */
export function applyFilter(data: Uint8ClampedArray, filter: FilterId, seed: number): void {
  const n = data.length
  switch (filter) {
    case 'natural':
      return
    case 'warm':
      for (let i = 0; i < n; i += 4) {
        data[i] = WARM_R[data[i]]
        data[i + 1] = WARM_G[data[i + 1]]
        data[i + 2] = WARM_B[data[i + 2]]
      }
      return
    case 'bw':
      for (let i = 0; i < n; i += 4) {
        const l = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
        const v = BW_TONE[clamp(l)]
        data[i] = v
        data[i + 1] = v
        data[i + 2] = v
      }
      return
    case 'softfilm': {
      const rnd = mulberry32(seed)
      const sat = 0.82
      for (let i = 0; i < n; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        const l = (r * 299 + g * 587 + b * 114) / 1000
        // grain tipis: ±5, identik untuk seed yang sama
        const grain = (rnd() - 0.5) * 10
        data[i] = FILM_TONE[clamp(l + (r - l) * sat + 3)] + grain
        data[i + 1] = FILM_TONE[clamp(l + (g - l) * sat + 1)] + grain
        data[i + 2] = FILM_TONE[clamp(l + (b - l) * sat - 2)] + grain
      }
      return
    }
  }
}
