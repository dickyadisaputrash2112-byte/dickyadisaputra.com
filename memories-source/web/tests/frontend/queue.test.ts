import { describe, expect, it } from 'vitest'
import {
  ApiError, reserve, selectAsset, uploadContent, downloadAsset, assetStatus, type ReserveBody, type SessionRow,
} from '../../../supabase/functions/_shared/assetService.ts'
import { BackendError, classifyHttp, type ArchiveBackend, type SessionInfo } from '../../src/backend/types'
import { DEFAULT_CONFIG } from '../../src/config/defaults'
import { openQueueDb, type LocalAsset, type PBDatabase } from '../../src/queue/db'
import { ArchiveQueue, MAX_ROUND_ATTEMPTS } from '../../src/queue/engine'
import { sha256Hex } from '../../src/render/compose'
import { FakeDrive, fakeJpeg, makeEvent, makeSession, MemRepo } from '../backend/fakes'

/** Backend klien yang memanggil logika server asli (assetService) dengan repo/Drive palsu. */
class ServiceBackend implements ArchiveBackend {
  readonly mode = 'api' as const
  repo = new MemRepo()
  drive = new FakeDrive()
  event = makeEvent()
  sessions = new Map<string, SessionRow>()
  offline = false
  tokenTtlMs = 30 * 60_000
  uploadsCalled = 0
  refreshCalls = 0
  inflight = 0
  maxInflight = 0
  private deps() { return { repo: this.repo, drive: this.drive } }
  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    if (this.offline) throw new BackendError('NETWORK', 'transient')
    this.inflight++
    this.maxInflight = Math.max(this.maxInflight, this.inflight)
    try {
      await new Promise((r) => setTimeout(r, 2))
      return await fn()
    } catch (e) {
      if (e instanceof ApiError) throw classifyHttp(e.status, e.code)
      if (e instanceof BackendError) throw e
      throw classifyHttp(500, 'INTERNAL')
    } finally {
      this.inflight--
    }
  }
  private sess(token: string) {
    const [sid, exp] = token.split('|')
    if (Number(exp) < Date.now()) throw new ApiError(401, 'TOKEN_INVALID')
    const s = this.sessions.get(sid)
    if (!s) throw new ApiError(401, 'TOKEN_INVALID')
    return s
  }
  async getConfig() { return DEFAULT_CONFIG }
  async createSession(): Promise<SessionInfo> {
    const s = makeSession(crypto.randomUUID(), this.event)
    this.sessions.set(s.id, s)
    const exp = Date.now() + this.tokenTtlMs
    return { sessionId: s.id, token: `${s.id}|${exp}`, tokenExpiresAt: exp, recoverySecret: 'r', expiresAt: Date.now() + 86400_000, config: DEFAULT_CONFIG }
  }
  async refreshSession(sid: string) {
    this.refreshCalls++
    const exp = Date.now() + 30 * 60_000
    return { token: `${sid}|${exp}`, tokenExpiresAt: exp }
  }
  reserve(t: string, m: ReserveBody) { return this.wrap(() => reserve(this.deps(), this.sess(t), this.event, m)) as never }
  upload(t: string, id: string, blob: Blob) {
    this.uploadsCalled++
    return this.wrap(async () => uploadContent(this.deps(), this.sess(t), this.event, id, new Uint8Array(await blob.arrayBuffer())))
  }
  status(t: string, id: string) { return this.wrap(() => assetStatus(this.deps(), this.sess(t), id)) as never }
  select(t: string, id: string) { return this.wrap(() => selectAsset(this.deps(), this.sess(t), id)) }
  download(t: string, id: string) {
    return this.wrap(async () => new Blob([await downloadAsset(this.deps(), this.sess(t), id)], { type: 'image/jpeg' }))
  }
}

let dbn = 0
async function setup(opts: { ttl?: number } = {}) {
  const backend = new ServiceBackend()
  if (opts.ttl) backend.tokenTtlMs = opts.ttl
  const name = `t-${++dbn}`
  const db = await openQueueDb(name)
  const info = await backend.createSession()
  await db.put('session', {
    key: 'current', sessionId: info.sessionId, token: info.token, tokenExpiresAt: info.tokenExpiresAt,
    recoverySecret: info.recoverySecret, expiresAt: info.expiresAt, configSnapshot: info.config,
    consentAt: new Date().toISOString(), consentVersion: 'arsip-v1', backend: 'api',
  })
  const queue = new ArchiveQueue(db, backend, { backoffUnitMs: 2, random: () => 0.5 })
  return { backend, db, queue, sessionId: info.sessionId, name }
}

async function asset(sessionId: string, over: Partial<LocalAsset> = {}, dims = { w: 1080, h: 1350 }, salt = 0): Promise<LocalAsset> {
  const bytes = fakeJpeg(dims.w, dims.h, salt)
  const blob = new Blob([bytes], { type: 'image/jpeg' })
  return {
    assetId: crypto.randomUUID(), sessionId, takeId: crypto.randomUUID(), kind: 'single_final', shotIndex: 0, sourceAssetIds: [],
    templateId: 'single-editorial', filterId: 'natural', paletteId: 'ivory', renderVersion: 'r1', grainSeed: 1,
    width: dims.w, height: dims.h, byteSize: blob.size, sha256: await sha256Hex(blob), configVersion: 1,
    createdAt: new Date().toISOString(), blob, status: 'rendered', attempts: 0, roundAttempts: 0, nextAttemptAt: 0,
    lastError: null, savedAt: null, ...over,
  }
}

describe('ArchiveQueue + logika server', () => {
  it('pilihan yang dibuat saat offline dikonfirmasi saat online kembali, tanpa unggah ulang', async () => {
    const { queue, sessionId, backend } = await setup()
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await queue.idle()
    backend.offline = true
    await queue.select(a.assetId)
    expect((await queue.snapshot()).selections[0].status).toBe('requested')
    backend.offline = false
    await queue.resume()
    expect((await queue.snapshot()).selections[0].status).toBe('confirmed')
    expect(backend.drive.creates).toBe(1)
    queue.stop()
  })

  it('coba kirim lagi memulihkan pilihan tertunda meski JPG sudah tersimpan', async () => {
    const { queue, sessionId, backend } = await setup()
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await queue.idle()
    backend.offline = true
    await queue.select(a.assetId)
    backend.offline = false
    await queue.retryAll()
    expect((await queue.snapshot()).selections[0].status).toBe('confirmed')
    expect(backend.drive.creates).toBe(1)
    queue.stop()
  })

  it('tanpa menekan simpan/unduh, foto tetap terkirim otomatis (A06)', async () => {
    const { queue, sessionId, backend } = await setup()
    await queue.enqueue(await asset(sessionId))
    const s = await queue.idle()
    expect(s.assets[0].status).toBe('saved')
    expect(backend.drive.files.size).toBe(1)
  })

  it('foto ulang: arsip lama tetap ada, aset baru berbeda (A04)', async () => {
    const { queue, sessionId, backend } = await setup()
    const a1 = await asset(sessionId, {}, undefined, 1)
    const a2 = await asset(sessionId, {}, undefined, 2)
    await queue.enqueue(a1)
    await queue.enqueue(a2)
    const s = await queue.idle()
    expect(s.assets.map((a) => a.status)).toEqual(['saved', 'saved'])
    expect(a1.assetId).not.toBe(a2.assetId)
    expect(backend.drive.files.size).toBe(2)
  })

  it('hash file di Drive sama dengan Blob unduhan lokal (A02)', async () => {
    const { queue, sessionId, backend } = await setup()
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await queue.idle()
    const local = await queue.getBlob(a.assetId)
    const drive = [...backend.drive.files.values()][0]
    expect(await sha256Hex(local)).toBe(drive.sha256Checksum)
    expect(await sha256Hex(local)).toBe(a.sha256)
  })

  it('ketukan ganda simpan: satu penanda, satu file (A07)', async () => {
    const { queue, sessionId, backend } = await setup()
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await Promise.all([queue.select(a.assetId), queue.select(a.assetId), queue.select(a.assetId)])
    const s = await queue.idle()
    await queue.resyncSelections()
    const snap = await queue.snapshot()
    expect(s.selections).toHaveLength(1)
    expect(snap.selections[0].status).toBe('confirmed')
    expect(backend.repo.selections.size).toBe(1)
    expect(backend.drive.creates).toBe(1)
  })

  it('offline → refresh halaman → online: pulih dari IndexedDB tanpa render ulang (A08)', async () => {
    const { queue, sessionId, backend, db } = await setup()
    backend.offline = true
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await new Promise((r) => setTimeout(r, 30))
    expect((await db.get('assets', a.assetId))!.status).toBe('retry_wait')
    queue.stop() // "tab ditutup"
    backend.offline = false
    const q2 = new ArchiveQueue(db, backend, { backoffUnitMs: 2, random: () => 0.5 }) // "dibuka lagi"
    await q2.resume()
    const s = await q2.idle()
    expect(s.assets[0].status).toBe('saved')
    const f = [...backend.drive.files.values()][0]
    expect(f.sha256Checksum).toBe(a.sha256)
  })

  it('respons hilang setelah Drive menerima file → tetap satu file (A07/A09)', async () => {
    const { queue, sessionId, backend } = await setup()
    backend.drive.loseResponseOnce = true
    await queue.enqueue(await asset(sessionId))
    const s = await queue.idle()
    expect(s.assets[0].status).toBe('saved')
    expect(backend.drive.creates).toBe(1)
  })

  it('Drive sukses, update DB gagal → retry merekonsiliasi (A09)', async () => {
    const { queue, sessionId, backend } = await setup()
    backend.repo.failNextSavedUpdate = true
    await queue.enqueue(await asset(sessionId))
    const s = await queue.idle()
    expect(s.assets[0].status).toBe('saved')
    expect(backend.drive.creates).toBe(1)
    expect(backend.uploadsCalled).toBe(2)
  })

  it('kuota Drive penuh: needs_action, Blob lokal dipertahankan, tanpa sukses palsu (A10)', async () => {
    const { queue, sessionId, backend, db } = await setup()
    backend.drive.quota = true
    const a = await asset(sessionId)
    await queue.enqueue(a)
    await queue.select(a.assetId)
    const s = await queue.idle()
    expect(s.assets[0].status).toBe('needs_action')
    expect(s.needsActionCode).toBe('DRIVE_QUOTA')
    expect(s.selections[0].status).toBe('requested')
    expect((await db.get('assets', a.assetId))!.blob).toBeTruthy()
    // admin memperbaiki → tamu menekan "Coba kirim lagi"
    backend.drive.quota = false
    await queue.retryAll()
    const s2 = await queue.idle()
    expect(s2.assets[0].status).toBe('saved')
    expect(s2.selections[0].status).toBe('confirmed')
  })

  it('gangguan sementara terus-menerus → berhenti setelah batas putaran, file tidak dihapus', async () => {
    const { queue, sessionId, backend, db } = await setup()
    backend.offline = true
    const a = await asset(sessionId)
    await queue.enqueue(a)
    const s = await queue.idle(5000)
    expect(s.assets[0].status).toBe('needs_action')
    expect(s.assets[0].roundAttempts).toBe(MAX_ROUND_ATTEMPTS)
    expect((await db.get('assets', a.assetId))!.blob).toBeTruthy()
  })

  it('maksimal 2 unggahan paralel per sesi', async () => {
    const { queue, sessionId, backend } = await setup()
    for (let i = 0; i < 6; i++) await queue.enqueue(await asset(sessionId, {}, undefined, i))
    await queue.idle()
    expect(backend.maxInflight).toBeLessThanOrEqual(2)
    expect(backend.drive.files.size).toBe(6)
  })

  it('token kedaluwarsa diperbarui dengan recovery secret', async () => {
    const { queue, sessionId, backend } = await setup({ ttl: 1 })
    await new Promise((r) => setTimeout(r, 5))
    await queue.enqueue(await asset(sessionId))
    const s = await queue.idle()
    expect(s.assets[0].status).toBe('saved')
    expect(backend.refreshCalls).toBeGreaterThan(0)
  })

  it('strip dibatalkan setelah foto kedua: dua jepretan tetap terkirim, tanpa komposisi (A05)', async () => {
    const { queue, sessionId, backend } = await setup()
    const take = crypto.randomUUID()
    for (let i = 0; i < 2; i++)
      await queue.enqueue(await asset(sessionId, { takeId: take, kind: 'individual_shot', shotIndex: i, templateId: 'photo-strip' }, { w: 900, h: 900 }, i))
    const s = await queue.idle()
    expect(s.assets.map((a) => a.status)).toEqual(['saved', 'saved'])
    expect([...backend.repo.assets.values()].filter((a) => a.kind === 'composition')).toHaveLength(0)
  })

  it('IndexedDB gagal menulis → LocalPersistError (UI menghentikan jepretan)', async () => {
    const { queue, sessionId, db } = await setup()
    const broken = { ...db, put: () => Promise.reject(new Error('QuotaExceeded')) } as unknown as PBDatabase
    const q = new ArchiveQueue(broken, new ServiceBackend())
    await expect(q.enqueue(await asset(sessionId))).rejects.toThrow('LOCAL_PERSIST_FAILED')
    void queue
  })
})
