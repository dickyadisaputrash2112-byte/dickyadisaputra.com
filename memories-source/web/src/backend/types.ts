import type { PublicEventConfig } from '../config/types'
import type { AssetMeta, SelectionStatus } from '../queue/db'

export type ErrorKind = 'transient' | 'auth' | 'needs_action' | 'fatal'

export class BackendError extends Error {
  readonly code: string
  readonly kind: ErrorKind
  constructor(code: string, kind: ErrorKind, message?: string) {
    super(message ?? code)
    this.code = code
    this.kind = kind
  }
}

export interface SessionInfo {
  sessionId: string
  token: string
  tokenExpiresAt: number
  recoverySecret: string
  expiresAt: number
  config: PublicEventConfig
}

export type RemoteStatus = 'unknown' | 'reserved' | 'uploading' | 'saved' | 'failed'

/**
 * Kontrak backend arsip. Dua implementasi: DemoBackend (lokal, TIDAK menyimpan
 * ke Drive) dan ApiBackend (Edge Functions + Google Drive).
 */
export interface ArchiveBackend {
  readonly mode: 'demo' | 'api'
  getConfig(): Promise<PublicEventConfig>
  createSession(consentVersion: string): Promise<SessionInfo>
  refreshSession(sessionId: string, recoverySecret: string): Promise<{ token: string; tokenExpiresAt: number }>
  reserve(token: string, meta: AssetMeta): Promise<{ status: RemoteStatus }>
  upload(token: string, assetId: string, blob: Blob): Promise<{ status: 'saved' }>
  status(token: string, assetId: string): Promise<{ status: RemoteStatus; errorCode?: string | null }>
  select(token: string, assetId: string): Promise<{ status: SelectionStatus }>
  download(token: string, assetId: string): Promise<Blob>
}

export function classifyHttp(status: number, code: string | undefined): BackendError {
  const c = code ?? `HTTP_${status}`
  if (status === 401) return new BackendError(c, 'auth')
  if (c === 'ASSET_CONFLICT') return new BackendError(c, 'fatal')
  if (c === 'DRIVE_QUOTA' || c === 'DRIVE_AUTH' || c === 'EVENT_CLOSED' || c === 'SESSION_EXPIRED')
    return new BackendError(c, 'needs_action')
  if (status === 408 || status === 409 || status === 425 || status === 429 || status >= 500)
    return new BackendError(c, 'transient')
  return new BackendError(c, 'fatal')
}
