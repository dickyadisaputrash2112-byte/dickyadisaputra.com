// Logika inti aset: reservasi idempoten, unggah ke Drive tanpa duplikasi,
// rekonsiliasi, status, pilihan, unduhan. Bebas dari runtime (Deno/Node) agar
// dapat diuji dengan repo & Drive palsu.

import { acceptsUploads, expectedDims, MAX_UPLOAD_BYTES, type EventRow, type PublicEventConfig } from './config.ts'
import { sha256Hex } from './crypto.ts'
import { DriveError, type DriveApi } from './drive.ts'
import { isJpeg, jpegDimensions } from './jpeg.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export type AssetKind = 'individual_shot' | 'composition' | 'single_final'
export type UploadStatus = 'reserved' | 'uploading' | 'saved' | 'failed'

export interface SessionRow {
  id: string
  event_id: string
  config_version: number
  config_snapshot: PublicEventConfig
  recovery_secret_hash: string
  expires_at: string
}

export interface AssetRow {
  asset_id: string
  session_id: string
  event_id: string
  take_id: string
  kind: AssetKind
  shot_index: number | null
  source_asset_ids: string[]
  template_id: string
  filter_id: string
  palette_id: string
  render_version: string
  grain_seed: number
  width: number
  height: number
  byte_size: number
  sha256: string
  reserved_drive_file_id: string | null
  drive_folder_id: string | null
  upload_session_uri: string | null
  upload_status: UploadStatus
  claim_until: string | null
  attempt_count: number
  last_error_code: string | null
  created_at: string
  saved_at: string | null
}

export interface Repo {
  insertAssetIfAbsent(row: Omit<AssetRow, 'reserved_drive_file_id' | 'drive_folder_id' | 'upload_session_uri' | 'upload_status' | 'claim_until' | 'attempt_count' | 'last_error_code' | 'saved_at'>): Promise<AssetRow>
  getAsset(assetId: string): Promise<AssetRow | null>
  getAssets(assetIds: string[]): Promise<AssetRow[]>
  setReservedDriveId(assetId: string, driveId: string): Promise<string>
  claimUpload(assetId: string, sessionId: string, leaseSeconds: number): Promise<AssetRow | null>
  updateAsset(assetId: string, patch: Partial<AssetRow>): Promise<void>
  insertSelectionIfAbsent(sessionId: string, assetId: string): Promise<{ confirmed_at: string | null }>
  confirmSelection(assetId: string): Promise<void>
  hasSelection(assetId: string): Promise<boolean>
  recordDriveError(eventId: string, code: string | null): Promise<void>
}

export interface Deps {
  repo: Repo
  drive: DriveApi
  now?: () => number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX64 = /^[0-9a-f]{64}$/

export interface ReserveBody {
  assetId: string
  sessionId: string
  takeId: string
  kind: AssetKind
  shotIndex: number | null
  sourceAssetIds: string[]
  templateId: string
  filterId: string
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

export function validateReserve(session: SessionRow, b: ReserveBody): string | null {
  if (!b || typeof b !== 'object') return 'BAD_BODY'
  if (!UUID.test(b.assetId ?? '') || !UUID.test(b.takeId ?? '')) return 'BAD_ID'
  if (b.sessionId !== session.id) return 'SESSION_MISMATCH'
  if (b.configVersion !== session.config_version) return 'CONFIG_VERSION_MISMATCH'
  const cfg = session.config_snapshot
  const tpl = cfg.templates.find((t) => t.id === b.templateId)
  if (!tpl) return 'BAD_TEMPLATE'
  if (!cfg.filters.some((f) => f.id === b.filterId)) return 'BAD_FILTER'
  if (!cfg.palettes.some((p) => p.id === b.paletteId)) return 'BAD_PALETTE'
  const dims = expectedDims(cfg, b.templateId, b.kind)
  if (!dims) return 'BAD_KIND'
  if (b.width !== dims.width || b.height !== dims.height) return 'BAD_DIMENSIONS'
  if (!Number.isInteger(b.byteSize) || b.byteSize < 1 || b.byteSize > MAX_UPLOAD_BYTES) return 'BAD_SIZE'
  if (!HEX64.test(b.sha256 ?? '')) return 'BAD_HASH'
  if (!Number.isInteger(b.grainSeed) || b.grainSeed < 0 || b.grainSeed > 0xffffffff) return 'BAD_SEED'
  if (typeof b.renderVersion !== 'string' || b.renderVersion.length > 20) return 'BAD_RENDER_VERSION'
  if (!Array.isArray(b.sourceAssetIds) || b.sourceAssetIds.some((x) => !UUID.test(x))) return 'BAD_SOURCES'
  if (b.kind === 'individual_shot') {
    if (!Number.isInteger(b.shotIndex) || (b.shotIndex as number) < 0 || (b.shotIndex as number) >= tpl.shots) return 'BAD_SHOT_INDEX'
    if (b.sourceAssetIds.length) return 'BAD_SOURCES'
  } else if (b.kind === 'single_final') {
    if (b.shotIndex !== 0 || b.sourceAssetIds.length) return 'BAD_SHOT_INDEX'
  } else {
    if (b.shotIndex !== null || b.sourceAssetIds.length !== tpl.shots) return 'BAD_SOURCES'
  }
  if (Number.isNaN(Date.parse(b.createdAt))) return 'BAD_CREATED_AT'
  return null
}

export function folderFor(event: EventRow, kind: AssetKind): string | null {
  const m = event.folder_mapping
  if (!m) return null
  return kind === 'individual_shot' ? m.jepretan : m.hasilLayout
}

export function driveFileName(a: Pick<AssetRow, 'created_at' | 'session_id' | 'take_id' | 'asset_id' | 'template_id' | 'filter_id' | 'palette_id'>): string {
  const ts = new Date(a.created_at).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const preset = `${a.template_id}-${a.filter_id}-${a.palette_id}`.replace(/[^a-z0-9-]/gi, '')
  return `${ts}_${a.session_id.slice(0, 8)}_${a.take_id.slice(0, 8)}_${a.asset_id}_${preset}.jpg`
}

function ownAsset(a: AssetRow | null, session: SessionRow): AssetRow {
  // UUID bukan izin akses: aset sesi lain dijawab sama seperti tidak ada.
  if (!a || a.session_id !== session.id) throw new ApiError(404, 'NOT_FOUND')
  return a
}

function mapDrive(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  if (e instanceof DriveError) {
    if (e.code === 'DRIVE_QUOTA') return new ApiError(507, 'DRIVE_QUOTA')
    if (e.code === 'DRIVE_AUTH') return new ApiError(503, 'DRIVE_AUTH')
    return new ApiError(502, 'DRIVE_TRANSIENT')
  }
  return new ApiError(500, 'INTERNAL')
}

// ------------------------------------------------------------------ reserve

export async function reserve(d: Deps, session: SessionRow, event: EventRow, body: ReserveBody) {
  if (!acceptsUploads(event, d.now?.())) throw new ApiError(410, 'EVENT_CLOSED')
  const bad = validateReserve(session, body)
  if (bad) throw new ApiError(422, bad)

  if (body.sourceAssetIds.length) {
    const src = await d.repo.getAssets(body.sourceAssetIds)
    if (src.some((s) => s.session_id !== session.id || s.kind !== 'individual_shot' || s.take_id !== body.takeId))
      throw new ApiError(422, 'BAD_SOURCES')
  }

  const row = await d.repo.insertAssetIfAbsent({
    asset_id: body.assetId,
    session_id: session.id,
    event_id: session.event_id,
    take_id: body.takeId,
    kind: body.kind,
    shot_index: body.shotIndex,
    source_asset_ids: body.sourceAssetIds,
    template_id: body.templateId,
    filter_id: body.filterId,
    palette_id: body.paletteId,
    render_version: body.renderVersion,
    grain_seed: body.grainSeed,
    width: body.width,
    height: body.height,
    byte_size: body.byteSize,
    sha256: body.sha256,
    created_at: body.createdAt,
  })
  if (row.session_id !== session.id) throw new ApiError(404, 'NOT_FOUND')
  // Aset immutable: isi berbeda harus memakai asset_id baru.
  if (row.sha256 !== body.sha256 || row.byte_size !== body.byteSize || row.kind !== body.kind) throw new ApiError(409, 'ASSET_CONFLICT')

  if (!row.reserved_drive_file_id) {
    try {
      const id = await d.drive.generateId()
      await d.repo.setReservedDriveId(row.asset_id, id) // atomik: pemenang pertama yang dipakai
    } catch (e) {
      throw mapDrive(e)
    }
  }
  return { status: row.upload_status === 'saved' ? 'saved' : 'reserved' }
}

// ------------------------------------------------------------------ upload

export async function uploadContent(d: Deps, session: SessionRow, event: EventRow, assetId: string, bytes: Uint8Array<ArrayBuffer>) {
  const a = ownAsset(await d.repo.getAsset(assetId), session)
  if (a.upload_status === 'saved') return { status: 'saved' as const }
  if (!acceptsUploads(event, d.now?.())) throw new ApiError(410, 'EVENT_CLOSED')
  if (!a.reserved_drive_file_id) throw new ApiError(409, 'NOT_RESERVED')

  // Validasi file nyata.
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new ApiError(413, 'TOO_LARGE')
  if (bytes.byteLength !== a.byte_size) throw new ApiError(422, 'SIZE_MISMATCH')
  if (!isJpeg(bytes)) throw new ApiError(415, 'NOT_JPEG')
  const dims = jpegDimensions(bytes)
  if (!dims || dims.width !== a.width || dims.height !== a.height) throw new ApiError(422, 'BAD_DIMENSIONS')
  if ((await sha256Hex(bytes)) !== a.sha256) throw new ApiError(422, 'HASH_MISMATCH')

  const folder = folderFor(event, a.kind)
  if (!folder) throw new ApiError(503, 'DRIVE_NOT_READY')

  // Klaim atomik: hanya satu permintaan aktif menulis aset yang sama.
  const claimed = await d.repo.claimUpload(assetId, session.id, 120)
  if (!claimed) {
    const cur = await d.repo.getAsset(assetId)
    if (cur?.upload_status === 'saved') return { status: 'saved' as const }
    throw new ApiError(409, 'IN_PROGRESS')
  }

  const driveId = claimed.reserved_drive_file_id as string
  try {
    // 1) Rekonsiliasi: file dengan ID tetap mungkin sudah ada (respons hilang / update DB gagal).
    let file = await d.drive.getFile(driveId)
    if (!file) {
      try {
        file = await d.drive.uploadResumable({
          id: driveId,
          name: driveFileName(claimed),
          parentId: folder,
          bytes, // byte asli, tanpa render/kompresi ulang
          sessionUri: claimed.upload_session_uri,
          onSessionUri: (uri) => d.repo.updateAsset(assetId, { upload_session_uri: uri }),
        })
      } catch (e) {
        // ID sudah dipakai: file sudah dibuat oleh percobaan sebelumnya.
        if (e instanceof DriveError && e.code === 'DRIVE_CONFLICT') file = await d.drive.getFile(driveId)
        else throw e
      }
    }
    if (!file) throw new DriveError('DRIVE_TRANSIENT', 0, 'MISSING_AFTER_UPLOAD')
    // 2) Verifikasi metadata sebelum menyatakan sukses.
    if (!file.sha256Checksum) file = (await d.drive.getFile(driveId)) ?? file
    if (file.sha256Checksum && file.sha256Checksum.toLowerCase() !== a.sha256) throw new ApiError(500, 'DRIVE_HASH_MISMATCH')
    if (file.size && Number(file.size) !== a.byte_size) throw new ApiError(500, 'DRIVE_SIZE_MISMATCH')

    // 3) Baru tandai saved. Jika langkah ini gagal, retry berikutnya merekonsiliasi lewat getFile.
    await d.repo.updateAsset(assetId, {
      upload_status: 'saved',
      saved_at: new Date(d.now?.() ?? Date.now()).toISOString(),
      drive_folder_id: folder,
      claim_until: null,
      last_error_code: null,
      upload_session_uri: null,
    })
    if (await d.repo.hasSelection(assetId)) await d.repo.confirmSelection(assetId)
    await d.repo.recordDriveError(session.event_id, null).catch(() => undefined)
    return { status: 'saved' as const }
  } catch (e) {
    const err = mapDrive(e)
    const terminal = err.code === 'DRIVE_QUOTA' || err.code === 'DRIVE_AUTH'
    await d.repo
      .updateAsset(assetId, { upload_status: terminal ? 'failed' : 'reserved', claim_until: null, last_error_code: err.code })
      .catch(() => undefined)
    if (terminal) await d.repo.recordDriveError(session.event_id, err.code).catch(() => undefined)
    throw err
  }
}

// ------------------------------------------------------------------ status / pilihan / unduh

export async function assetStatus(d: Deps, session: SessionRow, assetId: string) {
  const a = await d.repo.getAsset(assetId)
  if (!a || a.session_id !== session.id) return { status: 'unknown' as const, errorCode: null }
  return { status: a.upload_status, errorCode: a.last_error_code }
}

export async function selectAsset(d: Deps, session: SessionRow, assetId: string) {
  if (!UUID.test(assetId ?? '')) throw new ApiError(422, 'BAD_ID')
  const a = ownAsset(await d.repo.getAsset(assetId), session)
  if (a.kind === 'individual_shot') throw new ApiError(422, 'NOT_SELECTABLE')
  const sel = await d.repo.insertSelectionIfAbsent(session.id, assetId) // unik per (sesi, aset)
  if (sel.confirmed_at) return { status: 'confirmed' as const }
  if (a.upload_status === 'saved') {
    await d.repo.confirmSelection(assetId)
    return { status: 'confirmed' as const }
  }
  return { status: 'requested' as const }
}

export async function downloadAsset(d: Deps, session: SessionRow, assetId: string): Promise<Uint8Array<ArrayBuffer>> {
  const a = ownAsset(await d.repo.getAsset(assetId), session)
  if (a.upload_status !== 'saved' || !a.reserved_drive_file_id) throw new ApiError(409, 'NOT_SAVED')
  try {
    return await d.drive.download(a.reserved_drive_file_id)
  } catch (e) {
    throw mapDrive(e)
  }
}
