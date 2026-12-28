import { describe, expect, it } from 'vitest'
import { applyAdminConfig, toPublicConfig, type AdminConfigInput } from '../../../supabase/functions/_shared/config.ts'
import { signGuestToken, verifyGuestToken } from '../../../supabase/functions/_shared/crypto.ts'
import { isJpeg, jpegDimensions } from '../../../supabase/functions/_shared/jpeg.ts'
import { fakeJpeg, makeEvent } from './fakes'

const TINY =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6XooorA1P/9k='

describe('token tamu', () => {
  it('valid, terikat sesi & event; tamper/kedaluwarsa/secret lain ditolak', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60
    const t = await signGuestToken({ sid: 's', eid: 'e', exp, typ: 'guest' }, 'rahasia')
    expect(await verifyGuestToken(t, 'rahasia')).toMatchObject({ sid: 's', eid: 'e' })
    expect(await verifyGuestToken(t, 'lain')).toBeNull()
    const [h, , sig] = t.split('.')
    const forged = btoa(JSON.stringify({ sid: 'x', eid: 'e', exp, typ: 'guest' })).replace(/=+$/, '')
    expect(await verifyGuestToken(`${h}.${forged}.${sig}`, 'rahasia')).toBeNull()
    expect(await verifyGuestToken(t, 'rahasia', exp + 1)).toBeNull()
  })
})

describe('jpeg', () => {
  it('membaca dimensi JPEG nyata dan menolak non-JPEG', () => {
    const real = Uint8Array.from(atob(TINY), (c) => c.charCodeAt(0))
    expect(jpegDimensions(real)).toEqual({ width: 16, height: 16 })
    expect(jpegDimensions(fakeJpeg(900, 2400))).toEqual({ width: 900, height: 2400 })
    expect(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toBe(false)
  })
})

describe('konfigurasi admin', () => {
  const ev = makeEvent()
  const base = (): AdminConfigInput => {
    const c = structuredClone(toPublicConfig(ev))
    return {
      identity: { coupleNames: 'A & B', eventDate: '2027-01-02', dateLabel: '02 . 01 . 2027', caption: 'terima kasih', timezone: 'Asia/Jakarta' },
      status: 'open', uploadGraceHours: 48, timerSeconds: 3, betweenShotsSeconds: 2,
      templates: c.templates, filters: c.filters, palettes: c.palettes, defaults: c.defaults, lockedPaletteId: null,
    }
  }
  it('menaikkan versi dan tidak mengubah geometri layout', () => {
    const inp = base()
    ;(inp.templates[0] as unknown as { layout: unknown }).layout = { width: 1 }
    const r = applyAdminConfig(ev, inp)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.row.config_version).toBe(2)
      expect(r.row.templates[0].layout).toEqual(ev.templates[0].layout)
      expect(toPublicConfig(r.row)).not.toHaveProperty('folder_mapping')
    }
  })
  it('konsep satu foto wajib aktif', () => {
    const inp = base()
    inp.templates = inp.templates.map((t) => ({ ...t, enabled: ev.templates.find((original) => original.id === t.id)?.shots !== 1 }))
    inp.defaults.templateId = 'happy-chaos'
    expect(applyAdminConfig(ev, inp)).toEqual({ ok: false, error: 'SINGLE_REQUIRED' })
  })
  it('kontras teks rendah ditolak', () => {
    const inp = base()
    inp.palettes[0] = { ...inp.palettes[0], text: '#F0EAE0' }
    expect(applyAdminConfig(ev, inp)).toEqual({ ok: false, error: 'LOW_CONTRAST' })
  })
  it('menutup acara mengisi masa tenggang', () => {
    const inp = { ...base(), status: 'closed' as const, uploadGraceHours: 48 }
    const r = applyAdminConfig(ev, inp)
    expect(r.ok && r.row.upload_grace_until).toBeTruthy()
    if (r.ok) expect(Date.parse(r.row.upload_grace_until!) - Date.now()).toBeGreaterThan(47 * 3600_000)
  })
})
