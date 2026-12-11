// Membuat supabase/seed.sql dari default konfigurasi frontend (satu sumber kebenaran).
// Jalankan: node --experimental-strip-types scripts/gen-seed.mjs [slug]
import { writeFileSync } from 'node:fs'
const { DEFAULT_CONFIG: c } = await import('../web/src/config/defaults.ts')
const slug = process.argv[2] ?? 'demo'
const q = (v) => `'${String(v).replace(/'/g, "''")}'`
const j = (v) => `${q(JSON.stringify(v))}::jsonb`
const settings = {
  dateLabel: c.identity.dateLabel,
  caption: c.identity.caption,
  isDemo: true,
  timerSeconds: c.timerSeconds,
  betweenShotsSeconds: c.betweenShotsSeconds,
  consentVersion: c.consentVersion,
  lockedPaletteId: c.lockedPaletteId,
  export: c.export,
}
const sql = `-- DIBUAT OTOMATIS oleh scripts/gen-seed.mjs. Data DEMO: ganti identitas lewat admin sebelum produksi.
insert into public.event_config (slug, couple_names, event_date, timezone, status, templates, filters, palettes, default_choices, settings)
values (${q(slug)}, ${q(c.identity.coupleNames)}, ${q(c.identity.eventDate)}, ${q(c.identity.timezone)}, 'open',
  ${j(c.templates)}, ${j(c.filters)}, ${j(c.palettes)}, ${j(c.defaults)}, ${j(settings)})
on conflict (slug) do nothing;
`
writeFileSync(new URL('../supabase/seed.sql', import.meta.url), sql)
console.log('supabase/seed.sql ditulis untuk slug', slug)
