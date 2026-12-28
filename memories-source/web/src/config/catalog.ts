import { DEFAULT_CONFIG } from './defaults.ts'
import type { PublicEventConfig } from './types'

/** Tambahkan katalog baru pada demo lama tanpa menghapus foto, palet, atau identitasnya. */
export function upgradeDemoCatalog(config: PublicEventConfig): PublicEventConfig {
  if ((config.catalogVersion ?? 1) >= (DEFAULT_CONFIG.catalogVersion ?? 1)) return config
  const legacyIds = new Set(['single-editorial', 'photo-strip'])
  const templates = DEFAULT_CONFIG.templates.map((preset) => {
    const saved = config.templates.find((item) => item.id === preset.id)
    return { ...preset, enabled: legacyIds.has(preset.id) ? false : saved?.enabled ?? preset.enabled }
  })
  const filters = DEFAULT_CONFIG.filters.map((preset) => {
    const saved = config.filters.find((item) => item.id === preset.id)
    return { ...preset, enabled: saved?.enabled ?? preset.enabled }
  })
  const previous = config.defaults.templateId
  const templateId = previous === 'single-editorial' ? 'guest-portrait' : previous === 'photo-strip' ? 'happy-chaos' : previous
  return {
    ...config, catalogVersion: DEFAULT_CONFIG.catalogVersion,
    templates, filters,
    defaults: { ...config.defaults, templateId: templates.some((t) => t.id === templateId && t.enabled) ? templateId : DEFAULT_CONFIG.defaults.templateId },
  }
}
