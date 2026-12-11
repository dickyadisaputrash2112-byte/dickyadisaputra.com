// Klien Google Drive API v3 minimal (REST). Access token hanya hidup di server.

export class DriveError extends Error {
  readonly code: 'DRIVE_QUOTA' | 'DRIVE_AUTH' | 'DRIVE_CONFLICT' | 'DRIVE_NOT_FOUND' | 'DRIVE_TRANSIENT' | 'DRIVE_BAD_REQUEST'
  readonly status: number
  constructor(code: DriveError['code'], status: number, message?: string) {
    super(message ?? code)
    this.code = code
    this.status = status
  }
}

export interface DriveFile {
  id: string
  name?: string
  size?: string
  sha256Checksum?: string
  md5Checksum?: string
  trashed?: boolean
  parents?: string[]
}

export interface DriveApi {
  generateId(): Promise<string>
  getFile(id: string): Promise<DriveFile | null>
  /**
   * Unggah resumable dengan ID tetap. `sessionUri` dari percobaan sebelumnya
   * dipakai ulang bila masih berlaku. `onSessionUri` dipanggil sebelum byte
   * dikirim agar URI dapat dipersistenkan.
   */
  uploadResumable(args: {
    id: string
    name: string
    parentId: string
    bytes: Uint8Array<ArrayBuffer>
    sessionUri?: string | null
    onSessionUri?: (uri: string) => Promise<void>
  }): Promise<DriveFile>
  download(id: string): Promise<Uint8Array<ArrayBuffer>>
  createFolder(name: string, parentId?: string): Promise<string>
  about(): Promise<{ email: string | null; limit: number | null; usage: number | null }>
}

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FIELDS = 'id,name,size,sha256Checksum,md5Checksum,trashed,parents'

export interface OAuthClient {
  clientId: string
  clientSecret: string
  redirectUri: string
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export function authUrl(c: OAuthClient, state: string): string {
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`
}

export async function exchangeCode(c: OAuthClient, code: string, f: typeof fetch = fetch): Promise<{ refreshToken: string; scope: string }> {
  const res = await f(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: c.redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  const j = await res.json()
  if (!res.ok || !j.refresh_token) throw new DriveError('DRIVE_AUTH', res.status, j.error ?? 'NO_REFRESH_TOKEN')
  return { refreshToken: j.refresh_token, scope: j.scope }
}

async function driveError(res: Response): Promise<DriveError> {
  let reason = ''
  try {
    const j = await res.json()
    reason = j?.error?.errors?.[0]?.reason ?? j?.error?.status ?? ''
  } catch {
    /* abaikan */
  }
  if (res.status === 401) return new DriveError('DRIVE_AUTH', 401, reason)
  if (res.status === 403 && /storageQuotaExceeded|quotaExceeded/i.test(reason)) return new DriveError('DRIVE_QUOTA', 403, reason)
  if (res.status === 403 && /userRateLimitExceeded|rateLimitExceeded/i.test(reason)) return new DriveError('DRIVE_TRANSIENT', 403, reason)
  if (res.status === 403 && /insufficientPermissions|appNotAuthorized|forbidden/i.test(reason)) return new DriveError('DRIVE_AUTH', 403, reason)
  if (res.status === 404) return new DriveError('DRIVE_NOT_FOUND', 404, reason)
  if (res.status === 409) return new DriveError('DRIVE_CONFLICT', 409, reason)
  if (res.status === 429 || res.status >= 500) return new DriveError('DRIVE_TRANSIENT', res.status, reason)
  return new DriveError('DRIVE_BAD_REQUEST', res.status, reason)
}

export class GoogleDrive implements DriveApi {
  private access: { token: string; exp: number } | null = null
  private oauth: OAuthClient
  private getRefreshToken: () => Promise<string | null>
  private f: typeof fetch

  constructor(oauth: OAuthClient, getRefreshToken: () => Promise<string | null>, f: typeof fetch = fetch) {
    this.oauth = oauth
    this.getRefreshToken = getRefreshToken
    this.f = f
  }

  private async token(force = false): Promise<string> {
    if (!force && this.access && this.access.exp - Date.now() > 60_000) return this.access.token
    const rt = await this.getRefreshToken()
    if (!rt) throw new DriveError('DRIVE_AUTH', 401, 'NOT_CONNECTED')
    let res: Response
    try {
      res = await this.f(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.oauth.clientId,
          client_secret: this.oauth.clientSecret,
          refresh_token: rt,
          grant_type: 'refresh_token',
        }),
      })
    } catch {
      throw new DriveError('DRIVE_TRANSIENT', 0, 'TOKEN_NETWORK')
    }
    const j = await res.json().catch(() => ({}))
    if (!res.ok) {
      // invalid_grant: token dicabut / kedaluwarsa (mis. app Testing > 7 hari)
      if (j.error === 'invalid_grant' || res.status === 400 || res.status === 401) throw new DriveError('DRIVE_AUTH', res.status, j.error)
      throw new DriveError('DRIVE_TRANSIENT', res.status, j.error)
    }
    this.access = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 }
    return this.access.token
  }

  private async call(url: string, init: RequestInit = {}, retryAuth = true): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${await this.token()}`)
    let res: Response
    try {
      res = await this.f(url, { ...init, headers })
    } catch {
      throw new DriveError('DRIVE_TRANSIENT', 0, 'NETWORK')
    }
    if (res.status === 401 && retryAuth) {
      await this.token(true)
      return this.call(url, init, false)
    }
    return res
  }

  async generateId(): Promise<string> {
    const res = await this.call(`${API}/files/generateIds?count=1&space=drive&type=files`)
    if (!res.ok) throw await driveError(res)
    const j = await res.json()
    return j.ids[0]
  }

  async getFile(id: string): Promise<DriveFile | null> {
    const res = await this.call(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}`)
    if (res.status === 404) return null
    if (!res.ok) throw await driveError(res)
    return res.json()
  }

  private async startSession(id: string, name: string, parentId: string, size: number): Promise<string> {
    const res = await this.call(`${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'image/jpeg',
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ id, name, parents: [parentId], mimeType: 'image/jpeg' }),
    })
    if (!res.ok) throw await driveError(res)
    const loc = res.headers.get('Location')
    if (!loc) throw new DriveError('DRIVE_TRANSIENT', res.status, 'NO_LOCATION')
    return loc
  }

  /** Tanya offset yang sudah diterima untuk sesi resumable. -1 = sesi tidak berlaku. */
  private async queryOffset(uri: string, size: number): Promise<{ offset: number; done?: DriveFile }> {
    let res: Response
    try {
      res = await this.f(uri, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` } })
    } catch {
      throw new DriveError('DRIVE_TRANSIENT', 0, 'NETWORK')
    }
    if (res.status === 200 || res.status === 201) return { offset: size, done: await res.json() }
    if (res.status === 308) {
      const range = res.headers.get('Range')
      return { offset: range ? Number(range.split('-')[1]) + 1 : 0 }
    }
    if (res.status === 404 || res.status === 410) return { offset: -1 }
    throw await driveError(res)
  }

  async uploadResumable(a: Parameters<DriveApi['uploadResumable']>[0]): Promise<DriveFile> {
    const size = a.bytes.byteLength
    let uri = a.sessionUri ?? null
    let offset = 0
    if (uri) {
      const q = await this.queryOffset(uri, size)
      if (q.done) return q.done
      if (q.offset < 0) uri = null
      else offset = q.offset
    }
    if (!uri) {
      uri = await this.startSession(a.id, a.name, a.parentId, size)
      await a.onSessionUri?.(uri)
      offset = 0
    }
    // File kecil (1–8 MB): kirim sisa byte dalam satu permintaan. Byte diteruskan apa adanya.
    let res: Response
    try {
      res = await this.f(uri, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/jpeg',
          ...(offset > 0 ? { 'Content-Range': `bytes ${offset}-${size - 1}/${size}` } : {}),
        },
        body: offset > 0 ? a.bytes.slice(offset) : a.bytes,
      })
    } catch {
      throw new DriveError('DRIVE_TRANSIENT', 0, 'NETWORK')
    }
    if (res.status === 200 || res.status === 201) return res.json()
    if (res.status === 308) throw new DriveError('DRIVE_TRANSIENT', 308, 'INCOMPLETE')
    throw await driveError(res)
  }

  async download(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.call(`${API}/files/${encodeURIComponent(id)}?alt=media`)
    if (!res.ok) throw await driveError(res)
    return new Uint8Array(await res.arrayBuffer())
  }

  async createFolder(name: string, parentId?: string): Promise<string> {
    const res = await this.call(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }),
    })
    if (!res.ok) throw await driveError(res)
    return (await res.json()).id
  }

  async about() {
    const res = await this.call(`${API}/about?fields=user(emailAddress),storageQuota(limit,usage)`)
    if (!res.ok) throw await driveError(res)
    const j = await res.json()
    return {
      email: j.user?.emailAddress ?? null,
      limit: j.storageQuota?.limit ? Number(j.storageQuota.limit) : null,
      usage: j.storageQuota?.usage ? Number(j.storageQuota.usage) : null,
    }
  }
}
