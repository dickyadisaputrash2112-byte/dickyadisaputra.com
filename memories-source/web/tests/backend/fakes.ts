// Repo dalam memori & Drive palsu yang meniru semantik Postgres/Drive yang dipakai server.
import type { AssetRow, Repo, SessionRow } from '../../../supabase/functions/_shared/assetService.ts'
import { DriveError, type DriveApi, type DriveFile } from '../../../supabase/functions/_shared/drive.ts'
import { sha256Hex } from '../../../supabase/functions/_shared/crypto.ts'
import type { EventRow } from '../../../supabase/functions/_shared/config.ts'
import { DEFAULT_CONFIG } from '../../src/config/defaults'

export class MemRepo implements Repo {
  assets = new Map<string, AssetRow>()
  selections = new Map<string, { session_id: string; confirmed_at: string | null }>()
  driveErrors: (string | null)[] = []
  failNextSavedUpdate = false

  async insertAssetIfAbsent(row: Parameters<Repo['insertAssetIfAbsent']>[0]) {
    if (!this.assets.has(row.asset_id)) {
      this.assets.set(row.asset_id, {
        ...row,
        reserved_drive_file_id: null,
        drive_folder_id: null,
        upload_session_uri: null,
        upload_status: 'reserved',
        claim_until: null,
        attempt_count: 0,
        last_error_code: null,
        saved_at: null,
      })
    }
    return structuredClone(this.assets.get(row.asset_id)!)
  }
  async getAsset(id: string) {
    const a = this.assets.get(id)
    return a ? structuredClone(a) : null
  }
  async getAssets(ids: string[]) {
    return ids.map((i) => this.assets.get(i)).filter(Boolean).map((a) => structuredClone(a!))
  }
  async setReservedDriveId(id: string, driveId: string) {
    const a = this.assets.get(id)!
    if (!a.reserved_drive_file_id) a.reserved_drive_file_id = driveId
    return a.reserved_drive_file_id
  }
  async claimUpload(id: string, sid: string, lease: number) {
    const a = this.assets.get(id)
    if (!a || a.session_id !== sid || a.upload_status === 'saved') return null
    if (a.upload_status === 'uploading' && a.claim_until && Date.parse(a.claim_until) > Date.now()) return null
    a.upload_status = 'uploading'
    a.claim_until = new Date(Date.now() + lease * 1000).toISOString()
    a.attempt_count++
    return structuredClone(a)
  }
  async updateAsset(id: string, patch: Partial<AssetRow>) {
    if (patch.upload_status === 'saved' && this.failNextSavedUpdate) {
      this.failNextSavedUpdate = false
      throw new Error('DB:simulated')
    }
    Object.assign(this.assets.get(id)!, patch)
  }
  async insertSelectionIfAbsent(sid: string, assetId: string) {
    if (!this.selections.has(assetId)) this.selections.set(assetId, { session_id: sid, confirmed_at: null })
    return { confirmed_at: this.selections.get(assetId)!.confirmed_at }
  }
  async confirmSelection(assetId: string) {
    const s = this.selections.get(assetId)
    if (s && !s.confirmed_at) s.confirmed_at = new Date().toISOString()
  }
  async hasSelection(assetId: string) {
    return this.selections.has(assetId)
  }
  async recordDriveError(_e: string, code: string | null) {
    this.driveErrors.push(code)
  }
}

export class FakeDrive implements DriveApi {
  files = new Map<string, DriveFile & { bytes: Uint8Array<ArrayBuffer>; parents: string[] }>()
  creates = 0
  private n = 0
  /** Mode gangguan */
  quota = false
  loseResponseOnce = false // file dibuat tetapi respons hilang

  async generateId() {
    return `drv_${++this.n}`
  }
  async getFile(id: string) {
    const f = this.files.get(id)
    if (!f) return null
    const { bytes: _b, ...meta } = f
    return meta
  }
  async uploadResumable(a: Parameters<DriveApi['uploadResumable']>[0]) {
    if (this.quota) throw new DriveError('DRIVE_QUOTA', 403)
    if (this.files.has(a.id)) {
      // Drive menolak ID yang sudah dipakai.
      throw new DriveError('DRIVE_CONFLICT', 409)
    }
    await a.onSessionUri?.(`https://upload.example/${a.id}`)
    this.creates++
    const f = {
      id: a.id,
      name: a.name,
      size: String(a.bytes.byteLength),
      sha256Checksum: await sha256Hex(a.bytes),
      parents: [a.parentId],
      bytes: a.bytes.slice(),
    }
    this.files.set(a.id, f)
    if (this.loseResponseOnce) {
      this.loseResponseOnce = false
      throw new DriveError('DRIVE_TRANSIENT', 0, 'NETWORK')
    }
    const { bytes: _b, ...meta } = f
    return meta
  }
  async download(id: string) {
    const f = this.files.get(id)
    if (!f) throw new DriveError('DRIVE_NOT_FOUND', 404)
    return f.bytes.slice()
  }
  async createFolder() {
    return `fld_${++this.n}`
  }
  async about() {
    return { email: 'pemilik@example.com', limit: 15e9, usage: 1e9 }
  }
}

export function makeEvent(over: Partial<EventRow> = {}): EventRow {
  const c = DEFAULT_CONFIG
  return {
    id: 'ev-1',
    slug: 'demo',
    couple_names: c.identity.coupleNames,
    event_date: c.identity.eventDate,
    timezone: 'Asia/Jakarta',
    config_version: 1,
    status: 'open',
    templates: structuredClone(c.templates) as EventRow['templates'],
    filters: structuredClone(c.filters),
    palettes: structuredClone(c.palettes),
    default_choices: { ...c.defaults },
    settings: { dateLabel: c.identity.dateLabel, caption: c.identity.caption, timerSeconds: 3, betweenShotsSeconds: 2, consentVersion: c.consentVersion, lockedPaletteId: null, export: c.export },
    upload_grace_hours: 48,
    upload_grace_until: null,
    folder_mapping: { root: 'root', jepretan: 'fld_jep', hasilLayout: 'fld_hasil', tes: 'fld_tes' },
    closed_at: null,
    ...over,
  }
}

export function makeSession(id: string, ev: EventRow): SessionRow {
  return {
    id,
    event_id: ev.id,
    config_version: ev.config_version,
    config_snapshot: structuredClone(DEFAULT_CONFIG) as SessionRow['config_snapshot'],
    recovery_secret_hash: 'x'.repeat(64),
    expires_at: new Date(Date.now() + 86400_000).toISOString(),
  }
}

/** JPEG baseline minimal dengan dimensi tertentu (header SOF0 asli; cukup untuk validasi server). */
export function fakeJpeg(width: number, height: number, salt = 0): Uint8Array<ArrayBuffer> {
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  const app = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const pad = Array.from({ length: 64 }, (_, i) => (i * 31 + salt) & 0x7f)
  return new Uint8Array([0xff, 0xd8, ...app, ...sof, 0xff, 0xfe, 0x00, 66, ...pad, 0xff, 0xd9])
}
