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
export interface FilterSize { width: number; height: number }

export function applyFilter(data: Uint8ClampedArray, filter: FilterId, seed: number, size?: FilterSize): void {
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
    default:
      applyPhotoLook(data, filter, seed, size)
  }
}

const LOOKS = {
  flash90s: { contrast: 1.19, saturation: .90, lift: 4, exposure: 8, grain: 14, vignette: .26, flash: 22 },
  retrofilm: { contrast: .91, saturation: .91, lift: 12, exposure: 1, grain: 9, vignette: .12, flash: 0 },
  streetflash: { contrast: 1.38, saturation: .52, lift: 0, exposure: -8, grain: 25, vignette: .32, flash: 30 },
  shutterdrag: { contrast: 1.14, saturation: 1.05, lift: 2, exposure: -3, grain: 6, vignette: .15, flash: 13 },
  night800t: { contrast: 1.12, saturation: .91, lift: 4, exposure: -6, grain: 12, vignette: .18, flash: 0 },
  tealorange: { contrast: 1.18, saturation: 1.03, lift: 1, exposure: 1, grain: 5, vignette: .15, flash: 14 },
} as const

function dimensions(data: Uint8ClampedArray, size?: FilterSize): FilterSize {
  const count = data.length / 4
  if (size) {
    if (!Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 1 || size.height < 1 || size.width * size.height !== count)
      throw new Error('Ukuran piksel filter tidak sesuai')
    return size
  }
  const side = Math.sqrt(count)
  return Number.isInteger(side) ? { width: side, height: side } : { width: count, height: 1 }
}

/** Semua efek hanya mengubah slot foto, sebelum bingkai/teks digambar. */
function applyPhotoLook(data: Uint8ClampedArray, filter: keyof typeof LOOKS, seed: number, size?: FilterSize) {
  const look = LOOKS[filter]
  if (!look) throw new Error('Filter tidak dikenal')
  if (!data.length) return
  const { width, height } = dimensions(data, size)
  const rnd = mulberry32(seed)
  const highlight = filter === 'night800t' ? new Float32Array(width * height) : null
  const xs = new Float32Array(width)
  for (let x = 0; x < width; x++) xs[x] = ((x + .5) / width * 2 - 1) ** 2
  for (let y = 0; y < height; y++) {
    const yy = ((y + .5) / height * 2 - 1) ** 2
    for (let x = 0; x < width; x++) {
      const p = y * width + x, i = p * 4
      const r0 = data[i], g0 = data[i + 1], b0 = data[i + 2]
      const l = (r0 * 299 + g0 * 587 + b0 * 114) / 1000
      const light = l / 255, shadow = (1 - light) ** 2
      const radius = Math.min(1, (xs[x] + yy) * .5)
      const vignette = 1 - look.vignette * radius
      const center = Math.max(0, 1 - (xs[x] + yy) * .78)
      const flash = look.flash * center * (.45 + light * .55)
      const grain = (rnd() + rnd() - 1) * look.grain
      let r = l + (r0 - l) * look.saturation
      let g = l + (g0 - l) * look.saturation
      let b = l + (b0 - l) * look.saturation
      if (filter === 'flash90s') {
        r += 10 + light * 5; g += 4; b -= 10
      } else if (filter === 'retrofilm') {
        r += 7 + light * 5; g += 5 + shadow * 4; b -= 7 + light * 5
      } else if (filter === 'streetflash') {
        r += 2; g += 1; b += shadow * 6
      } else if (filter === 'night800t') {
        r += 8 * light - 14 * shadow; g += 10 * shadow; b += 22 * shadow - 5 * light
        highlight![p] = Math.max(0, (Math.max(r0, g0, b0) - 178) / 77)
      } else if (filter === 'tealorange') {
        r += 25 * light - 19 * shadow; g += 9 * shadow + 3 * light; b += 18 * shadow - 18 * light
      } else {
        r += 3; g += shadow * 5; b += shadow * 12
      }
      data[i] = clamp(((r - 128) * look.contrast + 128 + look.lift + look.exposure + flash) * vignette + grain)
      data[i + 1] = clamp(((g - 128) * look.contrast + 128 + look.lift + look.exposure + flash) * vignette + grain)
      data[i + 2] = clamp(((b - 128) * look.contrast + 128 + look.lift + look.exposure + flash) * vignette + grain)
    }
  }
  if (highlight) addHalation(data, highlight, width, height)
  if (filter === 'shutterdrag') addLightTrail(data, width, height)
}

/** Blur separabel dengan jendela berjalan: O(jumlah piksel), bukan radius × piksel. */
function blurMask(input: Float32Array, w: number, h: number, radius: number): Float32Array {
  const horizontal = new Float32Array(input.length)
  const output = new Float32Array(input.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let x = 0; x <= Math.min(radius, w - 1); x++) sum += input[row + x]
    for (let x = 0; x < w; x++) {
      horizontal[row + x] = sum / (Math.min(w - 1, x + radius) - Math.max(0, x - radius) + 1)
      if (x - radius >= 0) sum -= input[row + x - radius]
      if (x + radius + 1 < w) sum += input[row + x + radius + 1]
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = 0; y <= Math.min(radius, h - 1); y++) sum += horizontal[y * w + x]
    for (let y = 0; y < h; y++) {
      output[y * w + x] = sum / (Math.min(h - 1, y + radius) - Math.max(0, y - radius) + 1)
      if (y - radius >= 0) sum -= horizontal[(y - radius) * w + x]
      if (y + radius + 1 < h) sum += horizontal[(y + radius + 1) * w + x]
    }
  }
  return output
}

function addHalation(data: Uint8ClampedArray, mask: Float32Array, w: number, h: number) {
  const radius = Math.max(1, Math.round(Math.min(w, h) * .012))
  const glow = blurMask(mask, w, h, radius)
  for (let p = 0; p < mask.length; p++) {
    const halo = Math.max(0, glow[p] - mask[p] * .45)
    data[p * 4] = clamp(data[p * 4] + halo * 55)
    data[p * 4 + 1] = clamp(data[p * 4 + 1] + halo * 8)
    data[p * 4 + 2] = clamp(data[p * 4 + 2] + halo * 3)
  }
}

/** Jejak cahaya dari satu foto: simulasi look shutter drag, bukan long exposure sensor. */
function addLightTrail(data: Uint8ClampedArray, w: number, h: number) {
  const source = data.slice()
  const distance = Math.max(2, Math.round(w * .024))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4
    for (let tap = 1; tap <= 3; tap++) {
      const sx = x - Math.round(distance * tap / 3)
      const sy = y + Math.round(distance * tap / 8)
      if (sx < 0 || sy >= h) continue // tidak membungkus jejak ke tepi lain
      const j = (sy * w + sx) * 4
      const glow = Math.max(0, ((source[j] + source[j + 1] + source[j + 2]) / 3 - 115) / 140)
      const strength = glow * (4 - tap) * .042
      for (let ch = 0; ch < 3; ch++) data[i + ch] = clamp(data[i + ch] + source[j + ch] * strength)
    }
  }
}
