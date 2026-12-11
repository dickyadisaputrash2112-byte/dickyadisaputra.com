import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { FilterId, PublicEventConfig } from '../config/types'

export type AssetKind = 'individual_shot' | 'composition' | 'single_final'
export type LocalStatus = 'rendered' | 'queued' | 'uploading' | 'saved' | 'retry_wait' | 'needs_action'
export type SelectionStatus = 'requested' | 'confirmed'

/** Metadata yang juga dikirim ke server saat reservasi. */
export interface AssetMeta {
  assetId: string
  sessionId: string
  takeId: string
  kind: AssetKind
  shotIndex: number | null
  sourceAssetIds: string[]
  templateId: string
  filterId: FilterId
  paletteId: string
  renderVersion: string
  grainSeed: number
  width: number
  height: number
  byteSize: number
  sha256: string
  configVersion: number
  createdAt: string
}

export interface LocalAsset extends AssetMeta {
  /** Blob JPG final yang sama untuk preview, unduhan, dan body unggahan. Null setelah dibersihkan. */
  blob: Blob | null
  status: LocalStatus
  attempts: number
  roundAttempts: number
  nextAttemptAt: number
  lastError: string | null
  savedAt: string | null
}

export interface LocalSelection {
  assetId: string
  sessionId: string
  status: SelectionStatus
  requestedAt: string
  confirmedAt: string | null
}

export interface LocalTake {
  takeId: string
  sessionId: string
  templateId: string
  filterId: FilterId
  paletteId: string
  createdAt: string
  shotAssetIds: string[]
  finalAssetId: string | null
  state: 'capturing' | 'complete' | 'cancelled'
}

export interface SessionRecord {
  key: 'current'
  sessionId: string
  token: string
  tokenExpiresAt: number
  recoverySecret: string
  expiresAt: number
  configSnapshot: PublicEventConfig
  consentAt: string
  consentVersion: string
  backend: 'demo' | 'api'
}

interface Schema extends DBSchema {
  assets: { key: string; value: LocalAsset; indexes: { bySession: string; byStatus: string } }
  selections: { key: string; value: LocalSelection }
  takes: { key: string; value: LocalTake; indexes: { bySession: string } }
  session: { key: string; value: SessionRecord }
}

export type PBDatabase = IDBPDatabase<Schema>

export async function openQueueDb(name = 'photobooth'): Promise<PBDatabase> {
  return openDB<Schema>(name, 1, {
    upgrade(db) {
      const a = db.createObjectStore('assets', { keyPath: 'assetId' })
      a.createIndex('bySession', 'sessionId')
      a.createIndex('byStatus', 'status')
      db.createObjectStore('selections', { keyPath: 'assetId' })
      const t = db.createObjectStore('takes', { keyPath: 'takeId' })
      t.createIndex('bySession', 'sessionId')
      db.createObjectStore('session', { keyPath: 'key' })
    },
  })
}

/** Minta penyimpanan persisten bila browser mendukung (tidak dijamin). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}
