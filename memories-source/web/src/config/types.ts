// Tipe konfigurasi acara. Dipakai bersama oleh frontend dan (melalui salinan
// di supabase/functions/_shared/configSchema.ts) oleh backend.

export type FilterId = 'natural' | 'warm' | 'bw' | 'softfilm'
  | 'flash90s' | 'retrofilm' | 'streetflash' | 'shutterdrag' | 'night800t' | 'tealorange'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Area teks pada bingkai. Posisi dalam piksel kanvas ekspor. */
export interface TextBlock {
  kind: 'names' | 'date' | 'caption'
  x: number // titik tengah horizontal
  y: number // baseline
  size: number // px
  weight?: number
  letterSpacing?: number // px
  font: 'serif' | 'sans'
}

export interface LayoutSpec {
  width: number
  height: number
  slots: Rect[]
  text: TextBlock[]
  /** Garis tipis dekoratif (opsional) di sekeliling slot. */
  slotStroke?: number
}

export interface TemplateConfig {
  id: string
  label: string
  description: string
  enabled: boolean
  shots: number
  /** Layout hasil lengkap. */
  layout: LayoutSpec
  /**
   * Bingkai pendamping satu foto untuk jepretan individu pada template
   * beberapa foto. Untuk template satu foto, nilainya null (jepretan = hasil).
   */
  companion: LayoutSpec | null
}

export interface FilterConfig {
  id: FilterId
  label: string
  description: string
  enabled: boolean
}

export interface PaletteConfig {
  id: string
  label: string
  frame: string // warna bingkai/latar
  text: string // warna teks di atas bingkai
  accent: string // garis/aksen
  enabled: boolean
}

export interface EventIdentity {
  coupleNames: string
  eventDate: string // ISO yyyy-mm-dd
  dateLabel: string // teks tampilan, mis. "12 . 12 . 2026"
  caption: string
  timezone: string
  isDemo: boolean
}

export interface PublicEventConfig {
  catalogVersion?: number
  slug: string
  configVersion: number
  status: 'open' | 'closed'
  identity: EventIdentity
  templates: TemplateConfig[]
  filters: FilterConfig[]
  palettes: PaletteConfig[]
  defaults: { templateId: string; filterId: FilterId; paletteId: string }
  lockedPaletteId: string | null
  timerSeconds: number
  betweenShotsSeconds: number
  consentVersion: string
  export: { jpegQuality: number; minJpegQuality: number; maxBytes: number }
}
