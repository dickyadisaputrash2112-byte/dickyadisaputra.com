import type { EventIdentity, FilterId, PaletteConfig, TemplateConfig } from '../config/types'
import { makeCanvas, renderLayout } from './compose'

/** Gambar sumber ilustratif (bukan foto) untuk contoh tampilan. */
function sampleSource(w: number, h: number, i: number): HTMLCanvasElement {
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d')!
  const hues = [28, 200, 340]
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, `hsl(${hues[i % 3]} 35% 78%)`)
  g.addColorStop(1, `hsl(${hues[i % 3] + 30} 30% 52%)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  // dua siluet sederhana
  ctx.fillStyle = 'rgba(60,40,35,0.55)'
  const figs = [w * 0.38, w * 0.62]
  figs.forEach((x, k) => {
    ctx.beginPath()
    ctx.arc(x, h * (0.42 + k * 0.03), h * 0.13, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(x, h * 0.95, h * 0.22, h * 0.35, 0, Math.PI, 0)
    ctx.fill()
  })
  return c
}

const cache = new Map<string, string>()

export function sampleImage(
  template: TemplateConfig,
  filter: FilterId,
  palette: PaletteConfig,
  identity: EventIdentity,
): string {
  const key = `${template.id}|${filter}|${palette.id}|${palette.frame}|${identity.coupleNames}|${identity.dateLabel}|${identity.caption}`
  const hit = cache.get(key)
  if (hit) return hit
  const sources = template.layout.slots.map((s, i) => sampleSource(s.w, s.h, i))
  const canvas = renderLayout({ layout: template.layout, sources, filter, grainSeed: 7, palette, identity })
  // Contoh tampilan saja (resolusi kecil); bukan file hasil.
  const scale = 360 / template.layout.width
  const small = makeCanvas(Math.round(template.layout.width * scale), Math.round(template.layout.height * scale))
  small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height)
  const url = small.toDataURL('image/jpeg', 0.85)
  cache.set(key, url)
  return url
}
