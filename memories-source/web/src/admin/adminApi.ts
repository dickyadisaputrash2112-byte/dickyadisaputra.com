import type { PublicEventConfig } from '../config/types'

export interface AdminEventConfig extends PublicEventConfig {
  uploadGraceHours: number
}

export interface AdminSummary {
  registered: number
  saved: number
  pending: number
  failed: number
  selections: number
  sessions: number
  byKind: Record<string, number>
  drive: { connected: boolean; lastTestAt: string | null; lastTestOk: boolean | null; lastError: string | null; folderUrl: string | null }
  eventStatus: string
  uploadGraceUntil: string | null
}

/** Klien endpoint admin. Otorisasi diperiksa server (admin_members), bukan UI. */
export class AdminApi {
  private base: string
  private getToken: () => Promise<string | null>
  constructor(base: string, getToken: () => Promise<string | null>) {
    this.base = base.replace(/\/$/, '')
    this.getToken = getToken
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.getToken()
    const headers = new Headers(init.headers)
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (init.body) headers.set('Content-Type', 'application/json')
    const res = await fetch(`${this.base}${path}`, { ...init, headers, cache: 'no-store' })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body?.error ?? `HTTP_${res.status}`)
    return body as T
  }

  summary() {
    return this.call<AdminSummary>('/admin/summary')
  }
  getConfig() {
    return this.call<AdminEventConfig>('/admin/event-config')
  }
  saveConfig(cfg: AdminEventConfig) {
    return this.call<AdminEventConfig>('/admin/event-config', { method: 'PATCH', body: JSON.stringify(cfg) })
  }
  driveConnectUrl() {
    return this.call<{ url: string }>('/admin/drive/connect', { method: 'POST', body: '{}' })
  }
  driveSetupFolders() {
    return this.call<{ ok: true; folderUrl: string }>('/admin/drive/setup', { method: 'POST', body: '{}' })
  }
  driveTest() {
    return this.call<{ ok: boolean; sha256Match: boolean; freeBytes: number | null }>('/admin/drive/test', { method: 'POST', body: '{}' })
  }
}
