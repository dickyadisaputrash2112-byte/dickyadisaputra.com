import { openDB, type IDBPDatabase } from 'idb'
import { DEFAULT_CONFIG } from '../config/defaults'
import { upgradeDemoCatalog } from '../config/catalog'
import type { PublicEventConfig } from '../config/types'
import type { AssetMeta } from '../queue/db'
import { BackendError, type ArchiveBackend, type RemoteStatus, type SessionInfo } from './types'

/**
 * DEMO — BELUM TERSIMPAN KE DRIVE.
 * Meniru perilaku server (reservasi idempoten, ID tetap, rekonsiliasi) di
 * IndexedDB terpisah agar alur bisa ditinjau tanpa kredensial. Tidak pernah
 * melaporkan dirinya sebagai penyimpanan Drive.
 */

export const DEMO_CONFIG_KEY = 'pb-demo-config'
export const DEMO_CONFIG_CHANGED = 'memories:config-changed'
export const DEMO_FAULT_KEY = 'pb-demo-fault'
export type DemoFault = 'none' | 'offline' | 'quota' | 'db-after-drive'

interface DemoFile {
  assetId: string
  sessionId: string
  reservedDriveFileId: string
  meta: AssetMeta
  blob: Blob | null
  saved: boolean
  dbCommitted: boolean
  selected: boolean
}

export function readDemoConfig(): PublicEventConfig {
  try {
    const raw = localStorage.getItem(DEMO_CONFIG_KEY)
    if (raw) {
      const config = upgradeDemoCatalog(JSON.parse(raw) as PublicEventConfig)
      // Bersihkan label placeholder lama tanpa mengubah nama/tanggal milik pemilik.
      if (config.identity.dateLabel === 'DEMO · TANGGAL ACARA')
        return { ...config, identity: { ...config.identity, dateLabel: 'TANGGAL ACARA' } }
      return config
    }
  } catch {
    /* abaikan */
  }
  return DEFAULT_CONFIG
}

export function writeDemoConfig(cfg: PublicEventConfig) {
  localStorage.setItem(DEMO_CONFIG_KEY, JSON.stringify(cfg))
  window.dispatchEvent(new Event(DEMO_CONFIG_CHANGED))
}

function fault(): DemoFault {
  try {
    return (localStorage.getItem(DEMO_FAULT_KEY) as DemoFault) || 'none'
  } catch {
    return 'none'
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class DemoBackend implements ArchiveBackend {
  readonly mode = 'demo' as const
  private dbp: Promise<IDBPDatabase>
  private latency: number

  constructor(opts: { dbName?: string; latencyMs?: number } = {}) {
    this.latency = opts.latencyMs ?? 400
    this.dbp = openDB(opts.dbName ?? 'photobooth-demo-drive', 1, {
      upgrade(db) {
        db.createObjectStore('files', { keyPath: 'assetId' })
        db.createObjectStore('sessions', { keyPath: 'sessionId' })
      },
    })
  }

  private async net() {
    if (this.latency) await sleep(this.latency * (0.5 + Math.random()))
    if (fault() === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false))
      throw new BackendError('NETWORK', 'transient')
  }

  private async sessionOf(token: string): Promise<string> {
    const [sid, exp] = token.split('.')
    if (!sid || Number(exp) < Date.now()) throw new BackendError('TOKEN_EXPIRED', 'auth')
    const db = await this.dbp
    if (!(await db.get('sessions', sid))) throw new BackendError('NO_SESSION', 'auth')
    return sid
  }

  async getConfig() {
    return readDemoConfig()
  }

  async createSession(consentVersion: string): Promise<SessionInfo> {
    await this.net()
    const config = readDemoConfig()
    if (config.status !== 'open') throw new BackendError('EVENT_CLOSED', 'needs_action')
    const sessionId = crypto.randomUUID()
    const recoverySecret = crypto.randomUUID()
    const db = await this.dbp
    await db.put('sessions', { sessionId, recoverySecret, consentVersion, config })
    const tokenExpiresAt = Date.now() + 30 * 60_000
    return {
      sessionId,
      token: `${sessionId}.${tokenExpiresAt}`,
      tokenExpiresAt,
      recoverySecret,
      expiresAt: Date.now() + 72 * 3600_000,
      config,
    }
  }

  async refreshSession(sessionId: string, recoverySecret: string) {
    await this.net()
    const db = await this.dbp
    const s = await db.get('sessions', sessionId)
    if (!s || s.recoverySecret !== recoverySecret) throw new BackendError('BAD_RECOVERY', 'needs_action')
    const tokenExpiresAt = Date.now() + 30 * 60_000
    return { token: `${sessionId}.${tokenExpiresAt}`, tokenExpiresAt }
  }

  async reserve(token: string, meta: AssetMeta) {
    await this.net()
    const sid = await this.sessionOf(token)
    if (meta.sessionId !== sid) throw new BackendError('FORBIDDEN', 'fatal')
    const db = await this.dbp
    const existing = (await db.get('files', meta.assetId)) as DemoFile | undefined
    if (existing) {
      if (existing.sessionId !== sid || existing.meta.sha256 !== meta.sha256)
        throw new BackendError('ASSET_CONFLICT', 'fatal')
      return { status: (existing.saved && existing.dbCommitted ? 'saved' : 'reserved') as RemoteStatus }
    }
    const f: DemoFile = {
      assetId: meta.assetId,
      sessionId: sid,
      reservedDriveFileId: `demo-${crypto.randomUUID()}`,
      meta,
      blob: null,
      saved: false,
      dbCommitted: false,
      selected: false,
    }
    await db.put('files', f)
    return { status: 'reserved' as RemoteStatus }
  }

  async upload(token: string, assetId: string, blob: Blob) {
    await this.net()
    const sid = await this.sessionOf(token)
    const db = await this.dbp
    const f = (await db.get('files', assetId)) as DemoFile | undefined
    if (!f || f.sessionId !== sid) throw new BackendError('NOT_FOUND', 'fatal')
    if (f.saved && f.dbCommitted) return { status: 'saved' as const }
    if (fault() === 'quota') throw new BackendError('DRIVE_QUOTA', 'needs_action')
    if (!f.saved) {
      f.blob = blob // byte apa adanya, tanpa render ulang
      f.saved = true
    }
    // Simulasi: "Drive" sukses tetapi update database gagal pada percobaan pertama.
    if (fault() === 'db-after-drive' && !f.dbCommitted && !(f as DemoFile & { dbFailOnce?: boolean }).dbFailOnce) {
      ;(f as DemoFile & { dbFailOnce?: boolean }).dbFailOnce = true
      await db.put('files', f)
      throw new BackendError('DB_UPDATE_FAILED', 'transient')
    }
    f.dbCommitted = true
    await db.put('files', f)
    return { status: 'saved' as const }
  }

  async status(token: string, assetId: string) {
    await this.net()
    const sid = await this.sessionOf(token)
    const db = await this.dbp
    const f = (await db.get('files', assetId)) as DemoFile | undefined
    if (!f || f.sessionId !== sid) return { status: 'unknown' as RemoteStatus }
    return { status: (f.saved && f.dbCommitted ? 'saved' : 'reserved') as RemoteStatus }
  }

  async select(token: string, assetId: string) {
    await this.net()
    const sid = await this.sessionOf(token)
    const db = await this.dbp
    const f = (await db.get('files', assetId)) as DemoFile | undefined
    if (!f || f.sessionId !== sid) throw new BackendError('NOT_FOUND', 'fatal')
    if (f.meta.kind === 'individual_shot') throw new BackendError('NOT_SELECTABLE', 'fatal')
    f.selected = true
    await db.put('files', f)
    return { status: (f.saved && f.dbCommitted ? 'confirmed' : 'requested') as 'confirmed' | 'requested' }
  }

  async download(token: string, assetId: string) {
    await this.net()
    const sid = await this.sessionOf(token)
    const db = await this.dbp
    const f = (await db.get('files', assetId)) as DemoFile | undefined
    if (!f || f.sessionId !== sid || !f.blob) throw new BackendError('NOT_FOUND', 'fatal')
    return f.blob
  }

  /** Ringkasan untuk admin demo. */
  async summary() {
    const db = await this.dbp
    const files = (await db.getAll('files')) as DemoFile[]
    return {
      registered: files.length,
      saved: files.filter((f) => f.saved && f.dbCommitted).length,
      pending: files.filter((f) => !(f.saved && f.dbCommitted)).length,
      selections: files.filter((f) => f.selected).length,
      byKind: {
        individual_shot: files.filter((f) => f.meta.kind === 'individual_shot').length,
        composition: files.filter((f) => f.meta.kind === 'composition').length,
        single_final: files.filter((f) => f.meta.kind === 'single_final').length,
      },
      files: files.map((f) => ({ ...f.meta, saved: f.saved && f.dbCommitted, selected: f.selected })),
    }
  }

  async getFileBlob(assetId: string): Promise<Blob | null> {
    const db = await this.dbp
    const f = (await db.get('files', assetId)) as DemoFile | undefined
    return f?.blob ?? null
  }
}
