import { beforeEach, describe, expect, it } from 'vitest'
import {
  ApiError, assetStatus, downloadAsset, reserve, selectAsset, uploadContent, type ReserveBody,
} from '../../../supabase/functions/_shared/assetService.ts'
import { sha256Hex } from '../../../supabase/functions/_shared/crypto.ts'
import { FakeDrive, fakeJpeg, makeEvent, makeSession, MemRepo } from './fakes'
import { MEMORY_TEMPLATES } from '../../src/config/memoryTemplates'

const uuid = () => crypto.randomUUID()

async function body(sessionId: string, over: Partial<ReserveBody> = {}, bytes = fakeJpeg(1080, 1350)): Promise<ReserveBody> {
  return {
    assetId: uuid(), sessionId, takeId: uuid(), kind: 'single_final', shotIndex: 0, sourceAssetIds: [],
    templateId: 'single-editorial', filterId: 'warm', paletteId: 'sage', renderVersion: 'r1', grainSeed: 42,
    width: 1080, height: 1350, byteSize: bytes.byteLength, sha256: await sha256Hex(bytes), configVersion: 1,
    createdAt: new Date().toISOString(), ...over,
  }
}

async function code(p: Promise<unknown>) {
  try {
    await p
    return 'OK'
  } catch (e) {
    return (e as ApiError).code
  }
}

describe('assetService', () => {
  let repo: MemRepo, drive: FakeDrive
  const ev = makeEvent()
  const s1 = makeSession(uuid(), ev)
  const s2 = makeSession(uuid(), ev)
  beforeEach(() => {
    repo = new MemRepo()
    drive = new FakeDrive()
  })
  const deps = () => ({ repo, drive })

  it.each(MEMORY_TEMPLATES)('$label mengarsipkan setiap jepretan dan layout akhir dengan byte identik', async (template) => {
    const takeId = uuid()
    const sourceAssetIds: string[] = []
    if (template.shots > 1) {
      for (let i = 0; i < template.shots; i++) {
        const { width, height } = template.companion!
        const bytes = fakeJpeg(width, height, i)
        const meta = await body(s1.id, { takeId, templateId: template.id, filterId: 'night800t', kind: 'individual_shot', shotIndex: i, width, height }, bytes)
        await reserve(deps(), s1, ev, meta)
        await uploadContent(deps(), s1, ev, meta.assetId, bytes)
        sourceAssetIds.push(meta.assetId)
      }
    }
    const { width, height } = template.layout
    const bytes = fakeJpeg(width, height)
    const meta = await body(s1.id, { takeId, templateId: template.id, filterId: 'night800t', kind: template.shots === 1 ? 'single_final' : 'composition', shotIndex: template.shots === 1 ? 0 : null, sourceAssetIds, width, height }, bytes)
    await reserve(deps(), s1, ev, meta)
    await uploadContent(deps(), s1, ev, meta.assetId, bytes)
    expect(drive.files.size).toBe(template.shots === 1 ? 1 : template.shots + 1)
    expect(await sha256Hex(await downloadAsset(deps(), s1, meta.assetId))).toBe(meta.sha256)
  })

  it('single: satu file Drive, byte identik, saved hanya setelah Drive terverifikasi (A02, K10)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    expect(await reserve(deps(), s1, ev, b)).toEqual({ status: 'reserved' })
    expect((await assetStatus(deps(), s1, b.assetId)).status).toBe('reserved')
    expect(await uploadContent(deps(), s1, ev, b.assetId, bytes)).toEqual({ status: 'saved' })
    expect(drive.files.size).toBe(1)
    const f = [...drive.files.values()][0]
    expect(f.parents).toEqual(['fld_hasil'])
    expect(f.name).toContain(b.assetId)
    const back = await downloadAsset(deps(), s1, b.assetId)
    expect(await sha256Hex(back)).toBe(b.sha256)
  })

  it('strip: 3 jepretan ke Jepretan, 1 komposisi ke Hasil_Layout (A03)', async () => {
    const take = uuid()
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const bytes = fakeJpeg(900, 900, i)
      const b = await body(s1.id, { takeId: take, kind: 'individual_shot', shotIndex: i, templateId: 'photo-strip', width: 900, height: 900 }, bytes)
      await reserve(deps(), s1, ev, b)
      await uploadContent(deps(), s1, ev, b.assetId, bytes)
      ids.push(b.assetId)
    }
    const cb = fakeJpeg(900, 2400)
    const comp = await body(s1.id, { takeId: take, kind: 'composition', shotIndex: null, sourceAssetIds: ids, templateId: 'photo-strip', width: 900, height: 2400 }, cb)
    await reserve(deps(), s1, ev, comp)
    await uploadContent(deps(), s1, ev, comp.assetId, cb)
    const parents = [...drive.files.values()].map((f) => f.parents[0])
    expect(parents.filter((p) => p === 'fld_jep')).toHaveLength(3)
    expect(parents.filter((p) => p === 'fld_hasil')).toHaveLength(1)
  })

  it('reservasi & unggah ulang idempoten: satu file per asset_id (A07)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    await reserve(deps(), s1, ev, b)
    const id1 = repo.assets.get(b.assetId)!.reserved_drive_file_id
    await uploadContent(deps(), s1, ev, b.assetId, bytes)
    await uploadContent(deps(), s1, ev, b.assetId, bytes)
    expect(repo.assets.get(b.assetId)!.reserved_drive_file_id).toBe(id1)
    expect(drive.creates).toBe(1)
    expect(await reserve(deps(), s1, ev, b)).toEqual({ status: 'saved' })
  })

  it('permintaan unggah bersamaan: hanya satu yang menulis (klaim atomik)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    const r = await Promise.all([code(uploadContent(deps(), s1, ev, b.assetId, bytes)), code(uploadContent(deps(), s1, ev, b.assetId, bytes))])
    expect(r.sort()).toEqual(['IN_PROGRESS', 'OK'])
    expect(drive.creates).toBe(1)
  })

  it('respons Drive hilang setelah file dibuat → retry merekonsiliasi tanpa duplikasi', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    drive.loseResponseOnce = true
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, bytes))).toBe('DRIVE_TRANSIENT')
    expect(repo.assets.get(b.assetId)!.upload_status).toBe('reserved')
    expect(await uploadContent(deps(), s1, ev, b.assetId, bytes)).toEqual({ status: 'saved' })
    expect(drive.creates).toBe(1)
  })

  it('Drive sukses tetapi update DB gagal → retry menemukan file yang sama (A09)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    repo.failNextSavedUpdate = true
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, bytes))).toBe('INTERNAL')
    expect(drive.files.size).toBe(1)
    expect(await uploadContent(deps(), s1, ev, b.assetId, bytes)).toEqual({ status: 'saved' })
    expect(drive.creates).toBe(1)
  })

  it('kuota Drive penuh → DRIVE_QUOTA, tidak ada saved palsu (A10)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    drive.quota = true
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, bytes))).toBe('DRIVE_QUOTA')
    expect(repo.assets.get(b.assetId)!.upload_status).toBe('failed')
    expect(repo.driveErrors).toContain('DRIVE_QUOTA')
    // setelah admin memperbaiki, "Coba kirim lagi" berhasil
    drive.quota = false
    expect(await uploadContent(deps(), s1, ev, b.assetId, bytes)).toEqual({ status: 'saved' })
  })

  it('sesi lain tidak dapat membaca status, mengunggah, memilih, atau mengunduh (A11)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    await uploadContent(deps(), s1, ev, b.assetId, bytes)
    expect((await assetStatus(deps(), s2, b.assetId)).status).toBe('unknown')
    expect(await code(uploadContent(deps(), s2, ev, b.assetId, bytes))).toBe('NOT_FOUND')
    expect(await code(selectAsset(deps(), s2, b.assetId))).toBe('NOT_FOUND')
    expect(await code(downloadAsset(deps(), s2, b.assetId))).toBe('NOT_FOUND')
    expect(await code(reserve(deps(), s2, ev, { ...b, sessionId: s2.id }))).toBe('NOT_FOUND')
  })

  it('validasi file nyata: PNG berganti nama, dimensi salah, hash beda ditolak', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    const png = new Uint8Array(bytes.byteLength)
    png.set([0x89, 0x50, 0x4e, 0x47])
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, png))).toBe('NOT_JPEG')
    const wrong = fakeJpeg(1000, 1350)
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, wrong))).toBe('BAD_DIMENSIONS')
    const tampered = bytes.slice()
    tampered[40] ^= 1
    expect(await code(uploadContent(deps(), s1, ev, b.assetId, tampered))).toBe('HASH_MISMATCH')
    expect(drive.creates).toBe(0)
  })

  it('aset immutable: isi berbeda dengan asset_id sama → ASSET_CONFLICT (A04)', async () => {
    const b = await body(s1.id)
    await reserve(deps(), s1, ev, b)
    expect(await code(reserve(deps(), s1, ev, { ...b, sha256: 'f'.repeat(64) }))).toBe('ASSET_CONFLICT')
  })

  it('validasi metadata: dimensi/kind/versi konfigurasi', async () => {
    expect(await code(reserve(deps(), s1, ev, await body(s1.id, { width: 999 })))).toBe('BAD_DIMENSIONS')
    expect(await code(reserve(deps(), s1, ev, await body(s1.id, { kind: 'composition', shotIndex: null })))).toBe('BAD_KIND')
    expect(await code(reserve(deps(), s1, ev, await body(s1.id, { configVersion: 2 })))).toBe('CONFIG_VERSION_MISMATCH')
    expect(await code(reserve(deps(), s1, ev, await body(s1.id, { filterId: 'sepia' })))).toBe('BAD_FILTER')
    expect(await code(reserve(deps(), s1, ev, await body(s2.id)))).toBe('SESSION_MISMATCH')
  })

  it('pilihan: requested sebelum saved, confirmed setelah saved; ketukan ganda satu penanda (A07)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    await reserve(deps(), s1, ev, b)
    expect(await selectAsset(deps(), s1, b.assetId)).toEqual({ status: 'requested' })
    expect(await selectAsset(deps(), s1, b.assetId)).toEqual({ status: 'requested' })
    expect(repo.selections.size).toBe(1)
    await uploadContent(deps(), s1, ev, b.assetId, bytes)
    expect(repo.selections.get(b.assetId)!.confirmed_at).not.toBeNull()
    expect(await selectAsset(deps(), s1, b.assetId)).toEqual({ status: 'confirmed' })
  })

  it('jepretan individu tidak dapat dijadikan pilihan', async () => {
    const bytes = fakeJpeg(900, 900)
    const b = await body(s1.id, { kind: 'individual_shot', templateId: 'photo-strip', width: 900, height: 900 }, bytes)
    await reserve(deps(), s1, ev, b)
    expect(await code(selectAsset(deps(), s1, b.assetId))).toBe('NOT_SELECTABLE')
  })

  it('acara ditutup: tolak setelah masa tenggang, terima selama masa tenggang (A15)', async () => {
    const bytes = fakeJpeg(1080, 1350)
    const b = await body(s1.id, {}, bytes)
    const grace = makeEvent({ status: 'closed', upload_grace_until: new Date(Date.now() + 3600_000).toISOString() })
    await reserve(deps(), s1, grace, b)
    expect(await uploadContent(deps(), s1, grace, b.assetId, bytes)).toEqual({ status: 'saved' })
    const past = makeEvent({ status: 'closed', upload_grace_until: new Date(Date.now() - 1000).toISOString() })
    expect(await code(reserve(deps(), s1, past, await body(s1.id)))).toBe('EVENT_CLOSED')
  })
})
