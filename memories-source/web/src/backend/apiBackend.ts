import type { PublicEventConfig } from '../config/types'
import type { AssetMeta } from '../queue/db'
import { BackendError, classifyHttp, type ArchiveBackend, type RemoteStatus, type SessionInfo } from './types'

/**
 * Backend nyata: Supabase Edge Function `api` (lihat supabase/functions/api).
 * Token tamu adalah token sesi singkat buatan server, bukan akun Google.
 */
export class ApiBackend implements ArchiveBackend {
  readonly mode = 'api' as const
  private readonly base: string
  private readonly slug: string

  constructor(base: string, slug: string) {
    this.base = base.replace(/\/$/, '')
    this.slug = slug
  }

  private async req(path: string, init: RequestInit & { token?: string } = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (init.token) headers.set('Authorization', `Bearer ${init.token}`)
    let res: Response
    try {
      res = await fetch(`${this.base}${path}`, { ...init, headers, cache: 'no-store' })
    } catch {
      throw new BackendError('NETWORK', 'transient')
    }
    if (!res.ok) {
      let code: string | undefined
      try {
        code = (await res.clone().json())?.error
      } catch {
        /* abaikan */
      }
      throw classifyHttp(res.status, code)
    }
    return res
  }

  private async json<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
    const res = await this.req(path, init)
    return (await res.json()) as T
  }

  getConfig(): Promise<PublicEventConfig> {
    return this.json(`/event-config?slug=${encodeURIComponent(this.slug)}`)
  }

  createSession(consentVersion: string): Promise<SessionInfo> {
    return this.json('/guest-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: this.slug, consentVersion }),
    })
  }

  refreshSession(sessionId: string, recoverySecret: string) {
    return this.json<{ token: string; tokenExpiresAt: number }>('/guest-session/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, recoverySecret }),
    })
  }

  reserve(token: string, meta: AssetMeta) {
    return this.json<{ status: RemoteStatus }>('/assets/reserve', {
      method: 'POST',
      token,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    })
  }

  upload(token: string, assetId: string, blob: Blob) {
    // Body biner mentah (bukan base64), byte persis sama dengan Blob final.
    return this.json<{ status: 'saved' }>(`/assets/${assetId}/content`, {
      method: 'PUT',
      token,
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    })
  }

  status(token: string, assetId: string) {
    return this.json<{ status: RemoteStatus; errorCode?: string | null }>(`/assets/${assetId}/status`, { token })
  }

  select(token: string, assetId: string) {
    return this.json<{ status: 'requested' | 'confirmed' }>('/selections', {
      method: 'POST',
      token,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId }),
    })
  }

  async download(token: string, assetId: string): Promise<Blob> {
    const res = await this.req(`/assets/${assetId}/download`, { token })
    return new Blob([await res.arrayBuffer()], { type: 'image/jpeg' })
  }
}
