import { BackendError, type ArchiveBackend } from '../backend/types'
import type { AssetMeta, LocalAsset, LocalSelection, LocalStatus, PBDatabase, SessionRecord } from './db'

export const BACKOFF_SECONDS = [2, 5, 10, 20, 60]
export const MAX_ROUND_ATTEMPTS = 5
export const MAX_PARALLEL = 2

export class LocalPersistError extends Error {
  constructor(cause?: unknown) {
    super('LOCAL_PERSIST_FAILED')
    this.cause = cause
  }
}

export interface QueueSnapshot {
  assets: Omit<LocalAsset, 'blob'>[]
  selections: LocalSelection[]
  pendingCount: number
  needsAction: boolean
  needsActionCode: string | null
}

export interface QueueOptions {
  /** ms per "detik" backoff (tes memakai nilai kecil). */
  backoffUnitMs?: number
  random?: () => number
  maxParallel?: number
}

export function backoffDelay(roundAttempt: number, unitMs: number, random: () => number): number {
  const base = BACKOFF_SECONDS[Math.min(roundAttempt - 1, BACKOFF_SECONDS.length - 1)] * unitMs
  const jitter = 0.7 + random() * 0.6 // ±30%
  return Math.round(base * jitter)
}

export const toMeta = (a: LocalAsset): AssetMeta => ({
  assetId: a.assetId,
  sessionId: a.sessionId,
  takeId: a.takeId,
  kind: a.kind,
  shotIndex: a.shotIndex,
  sourceAssetIds: a.sourceAssetIds,
  templateId: a.templateId,
  filterId: a.filterId,
  paletteId: a.paletteId,
  renderVersion: a.renderVersion,
  grainSeed: a.grainSeed,
  width: a.width,
  height: a.height,
  byteSize: a.byteSize,
  sha256: a.sha256,
  configVersion: a.configVersion,
  createdAt: a.createdAt,
})

/**
 * Antrean arsip: semua JPG yang selesai dirender dipersistenkan ke IndexedDB
 * lalu dikirim otomatis (tanpa menunggu tombol simpan/unduh). Item tidak pernah
 * dihapus saat foto ulang atau refresh.
 */
export class ArchiveQueue {
  private db: PBDatabase
  private backend: ArchiveBackend
  private inflight = new Set<string>()
  private listeners = new Set<(s: QueueSnapshot) => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private unitMs: number
  private random: () => number
  private maxParallel: number
  private refreshing: Promise<string> | null = null

  constructor(db: PBDatabase, backend: ArchiveBackend, opts: QueueOptions = {}) {
    this.db = db
    this.backend = backend
    this.unitMs = opts.backoffUnitMs ?? 1000
    this.random = opts.random ?? Math.random
    this.maxParallel = opts.maxParallel ?? MAX_PARALLEL
  }

  // ---------- sesi & token ----------

  async session(): Promise<SessionRecord | undefined> {
    return this.db.get('session', 'current')
  }

  private async token(force = false): Promise<string> {
    const s = await this.session()
    if (!s) throw new BackendError('NO_SESSION', 'needs_action')
    if (!force && s.tokenExpiresAt - Date.now() > 60_000) return s.token
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const r = await this.backend.refreshSession(s.sessionId, s.recoverySecret)
          await this.db.put('session', { ...s, token: r.token, tokenExpiresAt: r.tokenExpiresAt })
          return r.token
        } finally {
          this.refreshing = null
        }
      })()
    }
    return this.refreshing
  }

  private async withAuth<T>(fn: (token: string) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.token())
    } catch (e) {
      if (e instanceof BackendError && e.kind === 'auth') return fn(await this.token(true))
      throw e
    }
  }

  // ---------- API publik ----------

  /**
   * Persistenkan JPG final + metadata. Jika gagal, lempar LocalPersistError:
   * UI wajib menghentikan pengambilan berikutnya (PRD §10).
   */
  async enqueue(asset: LocalAsset): Promise<void> {
    try {
      await this.db.put('assets', { ...asset, status: 'queued' })
    } catch (e) {
      throw new LocalPersistError(e)
    }
    this.emit()
    this.pump()
  }

  async getAsset(assetId: string) {
    return this.db.get('assets', assetId)
  }

  /** Unduh: Blob lokal jika ada; jika sudah dibersihkan dan saved, ambil dari server. */
  async getBlob(assetId: string): Promise<Blob> {
    const a = await this.db.get('assets', assetId)
    if (a?.blob) return a.blob
    if (a?.status === 'saved') return this.withAuth((t) => this.backend.download(t, assetId))
    throw new Error('Foto tidak tersedia di perangkat ini')
  }

  /** Tandai hasil pilihan tamu. Idempoten: ketukan ganda tidak membuat item baru. */
  async select(assetId: string): Promise<void> {
    const s = await this.session()
    if (!s) throw new Error('NO_SESSION')
    const tx = this.db.transaction('selections', 'readwrite')
    const existing = await tx.store.get(assetId)
    if (!existing) {
      await tx.store.put({
        assetId,
        sessionId: s.sessionId,
        status: 'requested',
        requestedAt: new Date().toISOString(),
        confirmedAt: null,
      })
    }
    await tx.done
    this.emit()
    await this.syncSelection(assetId)
    this.pump()
  }

  /** "Coba kirim lagi": kembalikan item needs_action ke antrean. */
  async retryAll(): Promise<void> {
    const all = await this.db.getAll('assets')
    for (const a of all) {
      if (a.status === 'needs_action' || a.status === 'retry_wait') {
        await this.patch(a.assetId, { status: 'queued', roundAttempts: 0, nextAttemptAt: 0 })
      }
    }
    await this.resyncSelections()
    this.emit()
    this.pump()
  }

  /** Dipanggil saat start dan saat online kembali. */
  async resume(): Promise<void> {
    this.stopped = false
    const all = await this.db.getAll('assets')
    for (const a of all) {
      // Item "uploading" dari halaman sebelumnya: statusnya akan dicek ulang ke server lewat reserve.
      if (a.status === 'uploading' || a.status === 'rendered') await this.patch(a.assetId, { status: 'queued' })
      if (a.status === 'retry_wait') await this.patch(a.assetId, { nextAttemptAt: 0 })
    }
    await this.resyncSelections()
    this.emit()
    this.pump()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  subscribe(fn: (s: QueueSnapshot) => void): () => void {
    this.listeners.add(fn)
    this.snapshot().then(fn)
    return () => this.listeners.delete(fn)
  }

  async snapshot(): Promise<QueueSnapshot> {
    const s = await this.session()
    const sid = s?.sessionId
    const assets = (await this.db.getAll('assets'))
      .filter((a) => !sid || a.sessionId === sid)
      .map(({ blob: _b, ...rest }) => rest)
    const selections = (await this.db.getAll('selections')).filter((x) => !sid || x.sessionId === sid)
    const pending = assets.filter((a) => a.status !== 'saved')
    const na = assets.find((a) => a.status === 'needs_action')
    return {
      assets,
      selections,
      pendingCount: pending.length,
      needsAction: !!na,
      needsActionCode: na?.lastError ?? null,
    }
  }

  /** Tunggu sampai antrean kosong atau ada needs_action (dipakai tes). */
  async idle(timeoutMs = 10_000): Promise<QueueSnapshot> {
    const start = Date.now()
    for (;;) {
      const s = await this.snapshot()
      if (this.inflight.size === 0 && s.assets.every((a) => a.status === 'saved' || a.status === 'needs_action'))
        return s
      if (Date.now() - start > timeoutMs) return s
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  // ---------- internal ----------

  private async emit() {
    if (!this.listeners.size) return
    const snap = await this.snapshot()
    this.listeners.forEach((l) => l(snap))
  }

  private async patch(assetId: string, p: Partial<LocalAsset>): Promise<LocalAsset | undefined> {
    const tx = this.db.transaction('assets', 'readwrite')
    const cur = await tx.store.get(assetId)
    if (!cur) {
      await tx.done
      return undefined
    }
    const next = { ...cur, ...p }
    await tx.store.put(next)
    await tx.done
    return next
  }

  private schedule(ms: number) {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.pump()
    }, Math.max(0, ms))
  }

  private pumping = false
  private repump = false

  async pump(): Promise<void> {
    if (this.stopped) return
    if (this.pumping) {
      this.repump = true
      return
    }
    this.pumping = true
    try {
      do {
        this.repump = false
        await this.pumpOnce()
      } while (this.repump && !this.stopped)
    } finally {
      this.pumping = false
    }
  }

  private async pumpOnce(): Promise<void> {
    {
      const s = await this.session()
      if (!s) return
      const now = Date.now()
      const all = (await this.db.getAll('assets')).filter((a) => a.sessionId === s.sessionId)
      const selected = new Set((await this.db.getAll('selections')).map((x) => x.assetId))
      const ready = all
        .filter((a) => (a.status === 'queued' || a.status === 'retry_wait') && a.nextAttemptAt <= now)
        .filter((a) => !this.inflight.has(a.assetId))
        // Hasil pilihan tamu diprioritaskan, sisanya urut waktu.
        .sort((a, b) => Number(selected.has(b.assetId)) - Number(selected.has(a.assetId)) || a.createdAt.localeCompare(b.createdAt))
      for (const a of ready) {
        if (this.inflight.size >= this.maxParallel) break
        this.inflight.add(a.assetId)
        void this.process(a.assetId).finally(() => {
          this.inflight.delete(a.assetId)
          this.pump()
        })
      }
      const waiting = all.filter((a) => a.status === 'retry_wait' && !this.inflight.has(a.assetId))
      if (waiting.length) {
        const soonest = Math.min(...waiting.map((a) => a.nextAttemptAt))
        this.schedule(soonest - Date.now())
      }
    }
  }

  private async process(assetId: string): Promise<void> {
    const a = await this.patch(assetId, { status: 'uploading' })
    if (!a) return
    this.emit()
    try {
      // Reservasi idempoten juga berfungsi sebagai cek status server terlebih dahulu.
      const r = await this.withAuth((t) => this.backend.reserve(t, toMeta(a)))
      if (r.status !== 'saved') {
        if (!a.blob) throw new BackendError('LOCAL_BLOB_MISSING', 'fatal')
        await this.withAuth((t) => this.backend.upload(t, assetId, a.blob as Blob))
      }
      await this.patch(assetId, {
        status: 'saved',
        savedAt: new Date().toISOString(),
        lastError: null,
        roundAttempts: 0,
        attempts: a.attempts + 1,
      })
      const sel = await this.db.get('selections', assetId)
      if (sel && sel.status !== 'confirmed') await this.syncSelection(assetId)
    } catch (e) {
      await this.fail(a, e)
    }
    this.emit()
  }

  private async fail(a: LocalAsset, e: unknown) {
    const err = e instanceof BackendError ? e : new BackendError('NETWORK', 'transient', String(e))
    const attempts = a.attempts + 1
    if (err.kind === 'transient' || err.kind === 'auth') {
      const round = a.roundAttempts + 1
      if (round >= MAX_ROUND_ATTEMPTS) {
        await this.patch(a.assetId, { status: 'needs_action', attempts, roundAttempts: round, lastError: err.code })
        return
      }
      const delay = backoffDelay(round, this.unitMs, this.random)
      await this.patch(a.assetId, {
        status: 'retry_wait',
        attempts,
        roundAttempts: round,
        nextAttemptAt: Date.now() + delay,
        lastError: err.code,
      })
      return
    }
    // Kuota/otorisasi Drive, acara tutup, data tidak valid: hentikan retry agresif.
    await this.patch(a.assetId, { status: 'needs_action', attempts, lastError: err.code })
  }

  private async syncSelection(assetId: string) {
    try {
      const r = await this.withAuth((t) => this.backend.select(t, assetId))
      if (r.status === 'confirmed') {
        const tx = this.db.transaction('selections', 'readwrite')
        const cur = await tx.store.get(assetId)
        if (cur && cur.status !== 'confirmed')
          await tx.store.put({ ...cur, status: 'confirmed', confirmedAt: new Date().toISOString() })
        await tx.done
        this.emit()
      }
    } catch {
      // Tetap "requested"; akan disinkronkan ulang setelah aset saved / saat resume.
    }
  }

  /** Sinkronkan ulang semua pilihan yang belum terkonfirmasi (mis. setelah refresh). */
  async resyncSelections() {
    const all = await this.db.getAll('selections')
    for (const s of all) {
      if (s.status === 'requested') {
        const a = await this.db.get('assets', s.assetId)
        if (a?.status === 'saved') await this.syncSelection(s.assetId)
      }
    }
  }
}

export function statusLabel(s: LocalStatus): string {
  switch (s) {
    case 'rendered':
      return 'Diproses'
    case 'queued':
      return 'Menunggu dikirim'
    case 'uploading':
      return 'Mengirim'
    case 'saved':
      return 'Tersimpan'
    case 'retry_wait':
      return 'Mencoba lagi'
    case 'needs_action':
      return 'Perlu tindakan'
  }
}
