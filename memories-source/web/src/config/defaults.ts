import type { PublicEventConfig, TemplateConfig } from './types'
import { EXTRA_FILTERS } from './filterPresets.ts'
import { MEMORY_TEMPLATES } from './memoryTemplates.ts'

// Default rancangan dari PRD §2.2 / §4. Semua dapat diganti melalui admin.
// Identitas acara sengaja berlabel DEMO: nilai asli belum diberikan pemilik.

const singleEditorial: TemplateConfig = {
  id: 'single-editorial',
  label: 'Single Editorial',
  description: '1 foto besar, margin bersih',
  enabled: true,
  shots: 1,
  layout: {
    width: 1080,
    height: 1350,
    slots: [{ x: 60, y: 60, w: 960, h: 1040 }],
    text: [
      { kind: 'names', x: 540, y: 1205, size: 72, weight: 600, font: 'serif' },
      { kind: 'date', x: 540, y: 1272, size: 26, weight: 500, letterSpacing: 6, font: 'sans' },
    ],
    slotStroke: 0,
  },
  companion: null,
}

const photoStrip: TemplateConfig = {
  id: 'photo-strip',
  label: 'Photo Strip',
  description: '3 foto vertikal',
  enabled: true,
  shots: 3,
  layout: {
    width: 900,
    height: 2400,
    slots: [
      { x: 50, y: 50, w: 800, h: 620 },
      { x: 50, y: 700, w: 800, h: 620 },
      { x: 50, y: 1350, w: 800, h: 620 },
    ],
    text: [
      { kind: 'names', x: 450, y: 2135, size: 68, weight: 600, font: 'serif' },
      { kind: 'date', x: 450, y: 2210, size: 26, weight: 500, letterSpacing: 6, font: 'sans' },
      { kind: 'caption', x: 450, y: 2295, size: 36, weight: 400, font: 'serif' },
    ],
  },
  // Bingkai satu foto pendamping untuk arsip tiap jepretan strip (PRD §6.1).
  // Rasio slot sama dengan slot strip agar crop konsisten.
  companion: {
    width: 900,
    height: 900,
    slots: [{ x: 50, y: 50, w: 800, h: 620 }],
    text: [
      { kind: 'names', x: 450, y: 775, size: 54, weight: 600, font: 'serif' },
      { kind: 'date', x: 450, y: 835, size: 22, weight: 500, letterSpacing: 5, font: 'sans' },
    ],
  },
}

export const DEFAULT_CONFIG: PublicEventConfig = {
  catalogVersion: 2,
  slug: 'demo',
  configVersion: 1,
  status: 'open',
  identity: {
    coupleNames: 'Nama & Pasangan',
    eventDate: '2026-12-31',
    dateLabel: 'DEMO · TANGGAL ACARA',
    caption: 'terima kasih sudah hadir',
    timezone: 'Asia/Jakarta',
    isDemo: true,
  },
  // Geometri lama tetap tersedia untuk memulihkan sesi/foto lama, tanpa menambah menu baru.
  templates: [...MEMORY_TEMPLATES, { ...singleEditorial, enabled: false }, { ...photoStrip, enabled: false }],
  filters: [
    { id: 'natural', label: 'Natural', description: 'Warna bersih', enabled: true },
    { id: 'warm', label: 'Warm', description: 'Sedikit lebih hangat', enabled: true },
    { id: 'bw', label: 'Black & White', description: 'Monokrom lembut', enabled: true },
    { id: 'softfilm', label: 'Soft Film', description: 'Lembut dengan grain tipis', enabled: true },
    ...EXTRA_FILTERS,
  ],
  palettes: [
    { id: 'ivory', label: 'Ivory', frame: '#F6F0E6', text: '#3A2F2A', accent: '#C9B79C', enabled: true },
    { id: 'sage', label: 'Sage', frame: '#BCC8B2', text: '#26301F', accent: '#8C9A80', enabled: true },
    { id: 'blush', label: 'Blush', frame: '#E8C9C5', text: '#4A2A2A', accent: '#C49A94', enabled: true },
    { id: 'maroon', label: 'Maroon', frame: '#702C3A', text: '#F6EBDD', accent: '#A35A68', enabled: true },
    { id: 'navy', label: 'Navy', frame: '#23364D', text: '#F2EDE4', accent: '#5B7290', enabled: true },
    { id: 'charcoal', label: 'Charcoal', frame: '#303030', text: '#F0ECE6', accent: '#6A6A6A', enabled: true },
  ],
  defaults: { templateId: 'guest-portrait', filterId: 'natural', paletteId: 'ivory' },
  lockedPaletteId: null,
  timerSeconds: 3,
  betweenShotsSeconds: 2,
  consentVersion: 'arsip-v1',
  export: { jpegQuality: 0.9, minJpegQuality: 0.7, maxBytes: 8 * 1024 * 1024 },
}

/** Opsi yang benar-benar boleh dipilih tamu (enabled + kunci palet). */
export function activeOptions(cfg: PublicEventConfig) {
  const templates = cfg.templates.filter((t) => t.enabled)
  const filters = cfg.filters.filter((f) => f.enabled)
  const palettes = cfg.lockedPaletteId
    ? cfg.palettes.filter((p) => p.id === cfg.lockedPaletteId)
    : cfg.palettes.filter((p) => p.enabled)
  return { templates, filters, palettes }
}
