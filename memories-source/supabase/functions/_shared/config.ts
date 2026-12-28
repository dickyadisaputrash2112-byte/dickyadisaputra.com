// Bentuk konfigurasi acara di server + validasi perubahan admin.
// Bentuk PublicEventConfig identik dengan web/src/config/types.ts.

export interface Rect { x: number; y: number; w: number; h: number }
export interface LayoutSpec { width: number; height: number; slots: Rect[]; text: unknown[]; slotStroke?: number }
export interface TemplateConfig {
  id: string; label: string; description: string; enabled: boolean; shots: number
  layout: LayoutSpec; companion: LayoutSpec | null
}
export interface FilterConfig { id: string; label: string; description: string; enabled: boolean }
export interface PaletteConfig { id: string; label: string; frame: string; text: string; accent: string; enabled: boolean }

export interface PublicEventConfig {
  slug: string
  configVersion: number
  status: 'open' | 'closed'
  identity: { coupleNames: string; eventDate: string; dateLabel: string; caption: string; timezone: string; isDemo: boolean }
  templates: TemplateConfig[]
  filters: FilterConfig[]
  palettes: PaletteConfig[]
  defaults: { templateId: string; filterId: string; paletteId: string }
  lockedPaletteId: string | null
  timerSeconds: number
  betweenShotsSeconds: number
  consentVersion: string
  export: { jpegQuality: number; minJpegQuality: number; maxBytes: number }
}

export interface EventRow {
  id: string
  slug: string
  couple_names: string
  event_date: string
  timezone: string
  config_version: number
  status: 'open' | 'closed'
  templates: TemplateConfig[]
  filters: FilterConfig[]
  palettes: PaletteConfig[]
  default_choices: { templateId: string; filterId: string; paletteId: string }
  settings: {
    dateLabel?: string
    caption?: string
    isDemo?: boolean
    timerSeconds?: number
    betweenShotsSeconds?: number
    consentVersion?: string
    lockedPaletteId?: string | null
    export?: { jpegQuality: number; minJpegQuality: number; maxBytes: number }
  }
  upload_grace_hours: number
  upload_grace_until: string | null
  folder_mapping: FolderMapping | null
  closed_at: string | null
}

export interface FolderMapping { root: string; jepretan: string; hasilLayout: string; tes: string }

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024

/** Konfigurasi publik tersaring: tanpa folder ID atau secret. */
export function toPublicConfig(row: EventRow): PublicEventConfig {
  const s = row.settings ?? {}
  return {
    slug: row.slug,
    configVersion: row.config_version,
    status: row.status,
    identity: {
      coupleNames: row.couple_names,
      eventDate: row.event_date,
      dateLabel: s.dateLabel ?? row.event_date,
      caption: s.caption ?? '',
      timezone: row.timezone,
      isDemo: s.isDemo ?? false,
    },
    templates: row.templates,
    filters: row.filters,
    palettes: row.palettes,
    defaults: row.default_choices,
    lockedPaletteId: s.lockedPaletteId ?? null,
    timerSeconds: s.timerSeconds ?? 3,
    betweenShotsSeconds: s.betweenShotsSeconds ?? 2,
    consentVersion: s.consentVersion ?? 'arsip-v1',
    export: s.export ?? { jpegQuality: 0.9, minJpegQuality: 0.7, maxBytes: MAX_UPLOAD_BYTES },
  }
}

const HEX = /^#[0-9a-fA-F]{6}$/

function lum(hex: string) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r, g, b] = v.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

export interface AdminConfigInput {
  identity: { coupleNames: string; eventDate: string; dateLabel: string; caption: string; timezone: string }
  status: 'open' | 'closed'
  uploadGraceHours: number
  timerSeconds: number
  betweenShotsSeconds: number
  templates: { id: string; enabled: boolean }[]
  filters: { id: string; enabled: boolean }[]
  palettes: { id: string; label: string; frame: string; text: string; accent: string; enabled: boolean }[]
  defaults: { templateId: string; filterId: string; paletteId: string }
  lockedPaletteId: string | null
}

const str = (v: unknown, max = 120) => typeof v === 'string' && v.length <= max
const intIn = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

/**
 * Validasi perubahan admin. Geometri layout tidak dapat diubah lewat API
 * (diambil dari baris server); admin hanya mengubah identitas, status,
 * aktif/nonaktif, warna, dan default.
 */
export function applyAdminConfig(row: EventRow, input: AdminConfigInput): { ok: true; row: EventRow } | { ok: false; error: string } {
  const i = input
  if (!i || typeof i !== 'object') return { ok: false, error: 'BAD_BODY' }
  const id = i.identity
  if (!id || !str(id.coupleNames, 80) || !id.coupleNames.trim()) return { ok: false, error: 'BAD_NAMES' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(id.eventDate ?? '')) return { ok: false, error: 'BAD_DATE' }
  if (!str(id.dateLabel, 60) || !str(id.caption, 80) || !str(id.timezone, 60)) return { ok: false, error: 'BAD_TEXT' }
  if (i.status !== 'open' && i.status !== 'closed') return { ok: false, error: 'BAD_STATUS' }
  if (!intIn(i.uploadGraceHours, 1, 336)) return { ok: false, error: 'BAD_GRACE' }
  if (!intIn(i.timerSeconds, 1, 10) || !intIn(i.betweenShotsSeconds, 1, 10)) return { ok: false, error: 'BAD_TIMER' }

  const templates = row.templates.map((t) => {
    const u = i.templates?.find((x) => x.id === t.id)
    return u ? { ...t, enabled: !!u.enabled } : t
  })
  const filters = row.filters.map((f) => {
    const u = i.filters?.find((x) => x.id === f.id)
    return u ? { ...f, enabled: !!u.enabled } : f
  })
  const palettes: PaletteConfig[] = []
  for (const p of row.palettes) {
    const u = i.palettes?.find((x) => x.id === p.id)
    if (!u) {
      palettes.push(p)
      continue
    }
    if (!HEX.test(u.frame) || !HEX.test(u.text) || !HEX.test(u.accent)) return { ok: false, error: 'BAD_COLOR' }
    if (!str(u.label, 30)) return { ok: false, error: 'BAD_LABEL' }
    palettes.push({ ...p, label: u.label, frame: u.frame.toUpperCase(), text: u.text.toUpperCase(), accent: u.accent.toUpperCase(), enabled: !!u.enabled })
  }

  if (!templates.some((t) => t.enabled && t.shots === 1)) return { ok: false, error: 'SINGLE_REQUIRED' }
  if (!filters.some((f) => f.enabled)) return { ok: false, error: 'FILTER_REQUIRED' }
  const activePal = palettes.filter((p) => p.enabled)
  if (!activePal.length) return { ok: false, error: 'PALETTE_REQUIRED' }
  if (activePal.some((p) => contrast(p.frame, p.text) < 4.5)) return { ok: false, error: 'LOW_CONTRAST' }

  const d = i.defaults
  if (!templates.find((t) => t.id === d?.templateId && t.enabled)) return { ok: false, error: 'BAD_DEFAULT_TEMPLATE' }
  if (!filters.find((f) => f.id === d?.filterId && f.enabled)) return { ok: false, error: 'BAD_DEFAULT_FILTER' }
  if (!palettes.find((p) => p.id === d?.paletteId && p.enabled)) return { ok: false, error: 'BAD_DEFAULT_PALETTE' }
  if (i.lockedPaletteId !== null && !palettes.find((p) => p.id === i.lockedPaletteId && p.enabled))
    return { ok: false, error: 'BAD_LOCK' }

  const now = Date.now()
  const closing = i.status === 'closed' && row.status !== 'closed'
  const reopening = i.status === 'open'
  return {
    ok: true,
    row: {
      ...row,
      couple_names: id.coupleNames.trim(),
      event_date: id.eventDate,
      timezone: id.timezone,
      status: i.status,
      templates,
      filters,
      palettes,
      default_choices: { templateId: d.templateId, filterId: d.filterId, paletteId: d.paletteId },
      settings: {
        ...row.settings,
        dateLabel: id.dateLabel,
        caption: id.caption,
        timerSeconds: i.timerSeconds,
        betweenShotsSeconds: i.betweenShotsSeconds,
        lockedPaletteId: i.lockedPaletteId,
        isDemo: false,
      },
      upload_grace_hours: i.uploadGraceHours,
      closed_at: closing ? new Date(now).toISOString() : reopening ? null : row.closed_at,
      upload_grace_until: closing
        ? new Date(now + i.uploadGraceHours * 3600_000).toISOString()
        : reopening
          ? null
          : row.upload_grace_until,
      config_version: row.config_version + 1,
    },
  }
}

/** Acara menerima unggahan jika dibuka, atau ditutup tapi masih dalam masa tenggang. */
export function acceptsUploads(row: Pick<EventRow, 'status' | 'upload_grace_until'>, now = Date.now()): boolean {
  if (row.status === 'open') return true
  return !!row.upload_grace_until && Date.parse(row.upload_grace_until) > now
}

/** Dimensi yang diizinkan untuk (template, kind) berdasarkan snapshot sesi. */
export function expectedDims(cfg: PublicEventConfig, templateId: string, kind: string): { width: number; height: number } | null {
  const t = cfg.templates.find((x) => x.id === templateId)
  if (!t) return null
  if (kind === 'individual_shot') return t.companion ? { width: t.companion.width, height: t.companion.height } : null
  if (kind === 'composition') return t.shots > 1 ? { width: t.layout.width, height: t.layout.height } : null
  if (kind === 'single_final') return t.shots === 1 ? { width: t.layout.width, height: t.layout.height } : null
  return null
}
