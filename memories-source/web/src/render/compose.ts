import type { EventIdentity, FilterId, LayoutSpec, PaletteConfig, Rect, TextBlock } from '../config/types'
import { applyFilter } from './filters'

/** Versi pipeline render. Naikkan jika rumus render berubah. */
export const RENDER_VERSION = 'r2'

const FONT_SERIF = '"Cormorant Garamond", Georgia, serif'
const FONT_SANS = 'Inter, system-ui, sans-serif'

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

function ctx2d(c: AnyCanvas): Ctx2D {
  const ctx = c.getContext('2d', { willReadFrequently: true }) as Ctx2D | null
  if (!ctx) throw new Error('Canvas 2D tidak tersedia')
  return ctx
}

/** Pastikan font bingkai sudah termuat sebelum menggambar teks (PRD §15). */
export async function ensureFonts(): Promise<void> {
  if (!('fonts' in document)) return
  await Promise.all([
    document.fonts.load(`600 64px ${FONT_SERIF}`),
    document.fonts.load(`400 30px ${FONT_SERIF}`),
    document.fonts.load(`500 26px ${FONT_SANS}`),
  ])
  await document.fonts.ready
}

/**
 * Ambil satu frame dari video, crop "cover" ke ukuran slot (w x h piksel),
 * dan cerminkan bila kebijakan mirror aktif. Hasilnya adalah sumber frame
 * sementara (belum difilter, belum berbingkai).
 */
export function captureSourceFrame(
  video: HTMLVideoElement,
  slot: { w: number; h: number },
  mirror: boolean,
): HTMLCanvasElement {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) throw new Error('EMPTY_FRAME')
  const out = makeCanvas(slot.w, slot.h)
  const ctx = ctx2d(out)
  const target = slot.w / slot.h
  let sw = vw, sh = vh
  if (vw / vh > target) sw = Math.round(vh * target)
  else sh = Math.round(vw / target)
  const sx = Math.round((vw - sw) / 2)
  const sy = Math.round((vh - sh) / 2)
  if (mirror) {
    ctx.translate(slot.w, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, slot.w, slot.h)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // Tolak frame kosong (semua hitam) agar shutter kosong tidak dianggap berhasil.
  if (isBlankFrame(ctx, slot.w, slot.h)) throw new Error('EMPTY_FRAME')
  return out
}

function isBlankFrame(ctx: Ctx2D, w: number, h: number): boolean {
  const d = ctx.getImageData(0, 0, w, h).data
  const step = Math.max(4, Math.floor(d.length / 4 / 2000) * 4)
  for (let i = 0; i < d.length; i += step) {
    if (d[i] > 8 || d[i + 1] > 8 || d[i + 2] > 8) return false
  }
  return true
}

/** Seed grain per slot diturunkan dari grain_seed aset. */
export function slotSeed(assetSeed: number, index: number): number {
  return (assetSeed + Math.imul(index + 1, 0x9e3779b9)) >>> 0
}

export interface RenderInput {
  layout: LayoutSpec
  sources: CanvasImageSource[] // sudah berukuran tepat slot, belum difilter
  filter: FilterId
  grainSeed: number
  palette: PaletteConfig
  identity: EventIdentity
}

/**
 * Satu-satunya pipeline render: sumber frame -> filter ke piksel -> bingkai &
 * teks -> kanvas. Filter diterapkan sekali per slot pada jalur render ini.
 */
export function renderLayout(input: RenderInput): HTMLCanvasElement {
  const { layout, sources, filter, grainSeed, palette, identity } = input
  if (sources.length !== layout.slots.length) throw new Error('Jumlah sumber tidak sesuai slot')
  const c = makeCanvas(layout.width, layout.height)
  const ctx = ctx2d(c)
  ctx.fillStyle = palette.frame
  ctx.fillRect(0, 0, layout.width, layout.height)

  layout.slots.forEach((slot, i) => {
    ctx.drawImage(sources[i], slot.x, slot.y, slot.w, slot.h)
    const img = ctx.getImageData(slot.x, slot.y, slot.w, slot.h)
    applyFilter(img.data, filter, slotSeed(grainSeed, i), { width: slot.w, height: slot.h })
    ctx.putImageData(img, slot.x, slot.y)
    if (layout.slotStroke) strokeRect(ctx, slot, palette.accent, layout.slotStroke)
  })

  for (const t of layout.text) drawText(ctx, t, textFor(t, identity), palette, layout.width)
  return c
}

function strokeRect(ctx: Ctx2D, r: Rect, color: string, w: number) {
  ctx.strokeStyle = color
  ctx.lineWidth = w
  ctx.strokeRect(r.x - w / 2, r.y - w / 2, r.w + w, r.h + w)
}

function textFor(t: TextBlock, id: EventIdentity): string {
  if (t.kind === 'names') return id.coupleNames
  if (t.kind === 'date') return id.dateLabel.toUpperCase()
  return id.caption
}

/** Teks tidak pernah dicerminkan: digambar setelah reset transform. */
function drawText(ctx: Ctx2D, t: TextBlock, text: string, palette: PaletteConfig, canvasW: number) {
  if (!text) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = palette.text
  ctx.textBaseline = 'alphabetic'
  const family = t.font === 'serif' ? FONT_SERIF : FONT_SANS
  let size = t.size
  const maxWidth = Math.min(t.x, canvasW - t.x) * 2 - 80
  ctx.font = `${t.weight ?? 400} ${size}px ${family}`
  // Perkecil bila teks terlalu panjang.
  while (measure(ctx, text, t.letterSpacing ?? 0) > maxWidth && size > 12) {
    size -= 2
    ctx.font = `${t.weight ?? 400} ${size}px ${family}`
  }
  const spacing = t.letterSpacing ?? 0
  if (!spacing) {
    ctx.textAlign = 'center'
    ctx.fillText(text, t.x, t.y)
    return
  }
  // Letter-spacing manual agar konsisten di semua browser.
  ctx.textAlign = 'left'
  let x = t.x - measure(ctx, text, spacing) / 2
  for (const ch of text) {
    ctx.fillText(ch, x, t.y)
    x += ctx.measureText(ch).width + spacing
  }
}

function measure(ctx: Ctx2D, text: string, spacing: number): number {
  if (!spacing) return ctx.measureText(text).width
  let w = 0
  for (const ch of text) w += ctx.measureText(ch).width + spacing
  return w - spacing
}

export interface ExportedJpeg {
  blob: Blob
  quality: number
}

/**
 * Ekspor JPG final. Penurunan kualitas (jika file melebihi batas) dilakukan di
 * sini, SEBELUM Blob dikunci dan ditampilkan (PRD §6.2).
 */
export async function exportJpeg(
  canvas: HTMLCanvasElement,
  opts: { jpegQuality: number; minJpegQuality: number; maxBytes: number },
): Promise<ExportedJpeg> {
  let q = opts.jpegQuality
  for (;;) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', q))
    if (!blob) throw new Error('Ekspor JPG gagal')
    await assertJpeg(blob)
    if (blob.size <= opts.maxBytes || q <= opts.minJpegQuality + 1e-6) {
      if (blob.size > opts.maxBytes) throw new Error('File melebihi batas ukuran')
      return { blob, quality: q }
    }
    q = Math.max(opts.minJpegQuality, +(q - 0.05).toFixed(2))
  }
}

/** Pastikan Blob benar-benar JPEG (magic bytes), bukan PNG berganti nama. */
export async function assertJpeg(blob: Blob): Promise<void> {
  const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer())
  if (blob.type !== 'image/jpeg' || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
    throw new Error('Browser tidak menghasilkan JPEG')
  }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
