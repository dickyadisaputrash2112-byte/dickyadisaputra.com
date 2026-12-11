// Edge Function `api` — semua endpoint tamu & admin (PRD §9.2).
// Deploy dengan verify_jwt = false: token tamu adalah token sesi buatan server,
// dan admin diverifikasi manual (Supabase Auth + admin_members).

import {
  ApiError,
  assetStatus,
  downloadAsset,
  reserve,
  selectAsset,
  uploadContent,
  type Deps,
  type ReserveBody,
  type SessionRow,
} from '../_shared/assetService.ts'
import { applyAdminConfig, MAX_UPLOAD_BYTES, toPublicConfig, type AdminConfigInput, type EventRow } from '../_shared/config.ts'
import { randomSecret, safeEqual, sha256Hex, signGuestToken, verifyGuestToken } from '../_shared/crypto.ts'
import { authUrl, GoogleDrive, type DriveApi, type OAuthClient } from '../_shared/drive.ts'
import { bearer, clientIp, corsHeaders, json, logError, readBytes } from '../_shared/http.ts'
import { adminClient, SupabaseRepo } from '../_shared/repo.ts'

const env = (k: string, d?: string) => {
  const v = Deno.env.get(k) ?? d
  if (v === undefined) throw new Error(`ENV ${k} belum diisi`)
  return v
}

const db = adminClient()
const repo = new SupabaseRepo(db)
const TOKEN_SECRET = env('GUEST_TOKEN_SECRET')
const TOKEN_TTL_SEC = Number(env('GUEST_TOKEN_TTL_MIN', '30')) * 60
const SESSION_TTL_MS = Number(env('SESSION_TTL_HOURS', '72')) * 3600_000
const EVENT_SLUG = env('EVENT_SLUG')

const oauth = (): OAuthClient => ({
  clientId: env('GOOGLE_CLIENT_ID'),
  clientSecret: env('GOOGLE_CLIENT_SECRET'),
  redirectUri: env('GOOGLE_REDIRECT_URI'),
})

const drives = new Map<string, DriveApi>()
function driveFor(eventId: string): DriveApi {
  let d = drives.get(eventId)
  if (!d) {
    d = new GoogleDrive(oauth(), async () => {
      const r = await db.rpc('drive_token_get', { p_event_id: eventId })
      return (r.data as string | null) ?? null
    })
    drives.set(eventId, d)
  }
  return d
}

const deps = (eventId: string): Deps => ({ repo, drive: driveFor(eventId) })

// ------------------------------------------------------------------ auth helpers

async function guest(req: Request): Promise<{ session: SessionRow; event: EventRow }> {
  const t = bearer(req)
  const claims = t ? await verifyGuestToken(t, TOKEN_SECRET) : null
  if (!claims) throw new ApiError(401, 'TOKEN_INVALID')
  const session = await repo.getSession(claims.sid)
  if (!session || session.event_id !== claims.eid) throw new ApiError(401, 'TOKEN_INVALID')
  if (Date.parse(session.expires_at) < Date.now()) throw new ApiError(410, 'SESSION_EXPIRED')
  const event = await repo.getEvent(session.event_id)
  if (!event) throw new ApiError(404, 'NO_EVENT')
  // Batas per sesi & per acara; batas IP sengaja longgar (banyak tamu satu Wi-Fi).
  const ok =
    (await repo.rateLimit(`s:${session.id}`, 120, 60)) &&
    (await repo.rateLimit(`e:${event.id}`, 6000, 60))
  if (!ok) throw new ApiError(429, 'RATE_LIMITED')
  return { session, event }
}

async function admin(req: Request): Promise<{ userId: string; event: EventRow }> {
  const t = bearer(req)
  if (!t) throw new ApiError(401, 'NO_TOKEN')
  const { data, error } = await db.auth.getUser(t)
  if (error || !data.user) throw new ApiError(401, 'TOKEN_INVALID')
  const m = await db.from('admin_members').select('active').eq('user_id', data.user.id).maybeSingle()
  if (!m.data?.active) throw new ApiError(403, 'NOT_ADMIN')
  const event = await repo.getEventBySlug(EVENT_SLUG)
  if (!event) throw new ApiError(404, 'NO_EVENT')
  return { userId: data.user.id, event }
}

// ------------------------------------------------------------------ guest handlers

async function getEventConfig(req: Request) {
  const slug = new URL(req.url).searchParams.get('slug') ?? EVENT_SLUG
  const ev = await repo.getEventBySlug(slug)
  if (!ev) throw new ApiError(404, 'NO_EVENT')
  return json(req, 200, toPublicConfig(ev), { 'Cache-Control': 'public, max-age=30' })
}

async function createSession(req: Request) {
  const body = await req.json().catch(() => null)
  const ev = await repo.getEventBySlug(body?.slug ?? EVENT_SLUG)
  if (!ev) throw new ApiError(404, 'NO_EVENT')
  if (ev.status !== 'open') throw new ApiError(410, 'EVENT_CLOSED')
  const ipKey = (await sha256Hex(clientIp(req))).slice(0, 16)
  const ok = (await repo.rateLimit(`new:e:${ev.id}`, 600, 60)) && (await repo.rateLimit(`new:ip:${ipKey}`, 60, 600))
  if (!ok) throw new ApiError(429, 'RATE_LIMITED')
  const cfg = toPublicConfig(ev)
  if (body?.consentVersion !== cfg.consentVersion) throw new ApiError(422, 'CONSENT_REQUIRED')

  const recoverySecret = randomSecret()
  const now = Date.now()
  const ins = await db
    .from('guest_sessions')
    .insert({
      event_id: ev.id,
      config_version: ev.config_version,
      config_snapshot: cfg,
      recovery_secret_hash: await sha256Hex(recoverySecret),
      expires_at: new Date(now + SESSION_TTL_MS).toISOString(),
      consent_at: new Date(now).toISOString(),
      consent_version: cfg.consentVersion,
    })
    .select('id, expires_at')
    .single()
  if (ins.error) throw new ApiError(500, 'DB')
  const exp = Math.floor(now / 1000) + TOKEN_TTL_SEC
  const token = await signGuestToken({ sid: ins.data.id, eid: ev.id, exp, typ: 'guest' }, TOKEN_SECRET)
  return json(req, 201, {
    sessionId: ins.data.id,
    token,
    tokenExpiresAt: exp * 1000,
    recoverySecret,
    expiresAt: Date.parse(ins.data.expires_at),
    config: cfg,
  })
}

async function refreshSession(req: Request) {
  const body = await req.json().catch(() => null)
  if (typeof body?.sessionId !== 'string' || typeof body?.recoverySecret !== 'string') throw new ApiError(422, 'BAD_BODY')
  const s = await repo.getSession(body.sessionId).catch(() => null)
  if (!s || !safeEqual(await sha256Hex(body.recoverySecret), s.recovery_secret_hash)) throw new ApiError(403, 'BAD_RECOVERY')
  if (Date.parse(s.expires_at) < Date.now()) throw new ApiError(410, 'SESSION_EXPIRED')
  if (!(await repo.rateLimit(`refresh:${s.id}`, 30, 600))) throw new ApiError(429, 'RATE_LIMITED')
  const exp = Math.min(Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC, Math.floor(Date.parse(s.expires_at) / 1000))
  const token = await signGuestToken({ sid: s.id, eid: s.event_id, exp, typ: 'guest' }, TOKEN_SECRET)
  return json(req, 200, { token, tokenExpiresAt: exp * 1000 })
}

// ------------------------------------------------------------------ admin handlers

async function adminSummary(req: Request) {
  const { event } = await admin(req)
  const count = async (status?: string) => {
    let q = db.from('photo_assets').select('asset_id', { count: 'exact', head: true }).eq('event_id', event.id)
    if (status) q = q.eq('upload_status', status)
    return (await q).count ?? 0
  }
  const kindCount = async (kind: string) =>
    (await db.from('photo_assets').select('asset_id', { count: 'exact', head: true }).eq('event_id', event.id).eq('kind', kind)).count ?? 0
  const [registered, saved, failed, reserved, uploading, ic, cc, sc] = await Promise.all([
    count(), count('saved'), count('failed'), count('reserved'), count('uploading'),
    kindCount('individual_shot'), kindCount('composition'), kindCount('single_final'),
  ])
  const sessions = (await db.from('guest_sessions').select('id', { count: 'exact', head: true }).eq('event_id', event.id)).count ?? 0
  const selections =
    (await db.from('guest_selections').select('id, guest_sessions!inner(event_id)', { count: 'exact', head: true }).eq('guest_sessions.event_id', event.id)).count ?? 0
  const ds = (await db.from('drive_status').select('*').eq('event_id', event.id).maybeSingle()).data
  const token = (await db.rpc('drive_token_get', { p_event_id: event.id })).data
  return json(req, 200, {
    registered,
    saved,
    pending: reserved + uploading,
    failed,
    selections,
    sessions,
    byKind: { individual_shot: ic, composition: cc, single_final: sc },
    drive: {
      connected: !!token,
      lastTestAt: ds?.last_test_at ?? null,
      lastTestOk: ds?.last_test_ok ?? null,
      lastError: ds?.last_error ?? null,
      folderUrl: event.folder_mapping?.root ? `https://drive.google.com/drive/folders/${event.folder_mapping.root}` : null,
    },
    eventStatus: event.status,
    uploadGraceUntil: event.upload_grace_until,
  })
}

async function adminGetConfig(req: Request) {
  const { event } = await admin(req)
  return json(req, 200, { ...toPublicConfig(event), uploadGraceHours: event.upload_grace_hours })
}

async function adminPatchConfig(req: Request) {
  const { event, userId } = await admin(req)
  const input = (await req.json().catch(() => null)) as AdminConfigInput | null
  if (!input) throw new ApiError(422, 'BAD_BODY')
  const r = applyAdminConfig(event, input)
  if (!r.ok) throw new ApiError(422, r.error)
  const n = r.row
  // Optimistic concurrency: gagal jika versi sudah berubah.
  const upd = await db
    .from('event_config')
    .update({
      couple_names: n.couple_names,
      event_date: n.event_date,
      timezone: n.timezone,
      status: n.status,
      templates: n.templates,
      filters: n.filters,
      palettes: n.palettes,
      default_choices: n.default_choices,
      settings: n.settings,
      upload_grace_hours: n.upload_grace_hours,
      upload_grace_until: n.upload_grace_until,
      closed_at: n.closed_at,
      config_version: n.config_version,
      updated_at: new Date().toISOString(),
    })
    .eq('id', event.id)
    .eq('config_version', event.config_version)
    .select('*')
  if (upd.error) throw new ApiError(500, 'DB')
  if (!upd.data?.length) throw new ApiError(409, 'CONFIG_CHANGED')
  const saved = upd.data[0] as EventRow
  await db.from('event_config_versions').insert({
    event_id: event.id,
    config_version: saved.config_version,
    public_config: toPublicConfig(saved),
    created_by: userId,
  })
  return json(req, 200, { ...toPublicConfig(saved), uploadGraceHours: saved.upload_grace_hours })
}

async function adminDriveConnect(req: Request) {
  const { event, userId } = await admin(req)
  const state = randomSecret(24)
  const ins = await db.from('oauth_states').insert({
    state,
    event_id: event.id,
    user_id: userId,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
  if (ins.error) throw new ApiError(500, 'DB')
  return json(req, 200, { url: authUrl(oauth(), state) })
}

async function adminDriveSetup(req: Request) {
  const { event } = await admin(req)
  const drive = driveFor(event.id)
  const m = event.folder_mapping
  if (m?.root && (await drive.getFile(m.root).catch(() => null))) {
    return json(req, 200, { ok: true, folderUrl: `https://drive.google.com/drive/folders/${m.root}` })
  }
  try {
    const root = await drive.createFolder(`Wedding_${event.slug.toUpperCase()}`)
    const [jepretan, hasilLayout, tes] = await Promise.all([
      drive.createFolder('Jepretan', root),
      drive.createFolder('Hasil_Layout', root),
      drive.createFolder('Tes', root),
    ])
    const upd = await db.from('event_config').update({ folder_mapping: { root, jepretan, hasilLayout, tes } }).eq('id', event.id)
    if (upd.error) throw new ApiError(500, 'DB')
    return json(req, 200, { ok: true, folderUrl: `https://drive.google.com/drive/folders/${root}` })
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError(502, (e as { code?: string }).code ?? 'DRIVE_ERROR')
  }
}

// JPEG 16x16 kecil untuk tes unggah/unduh nyata ke folder Tes.
const TEST_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6XooorA1P/9k='

async function adminDriveTest(req: Request) {
  const { event } = await admin(req)
  const drive = driveFor(event.id)
  const tes = event.folder_mapping?.tes
  if (!tes) throw new ApiError(409, 'DRIVE_NOT_READY')
  const bytes = Uint8Array.from(atob(TEST_JPEG_B64), (c) => c.charCodeAt(0))
  let ok = false
  let match = false
  let free: number | null = null
  let errCode: string | null = null
  try {
    const id = await drive.generateId()
    await drive.uploadResumable({ id, name: `tes_${new Date().toISOString()}.jpg`, parentId: tes, bytes })
    const back = await drive.download(id)
    match = (await sha256Hex(back)) === (await sha256Hex(bytes))
    const a = await drive.about()
    free = a.limit != null && a.usage != null ? a.limit - a.usage : null
    ok = true
    await db.from('drive_status').upsert({
      event_id: event.id, connected: true, account_email: a.email, last_test_at: new Date().toISOString(),
      last_test_ok: match, last_error: match ? null : 'HASH_MISMATCH', updated_at: new Date().toISOString(),
    }, { onConflict: 'event_id' })
  } catch (e) {
    errCode = (e as { code?: string }).code ?? 'DRIVE_ERROR'
    await db.from('drive_status').upsert({
      event_id: event.id, last_test_at: new Date().toISOString(), last_test_ok: false, last_error: errCode,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'event_id' })
  }
  return json(req, 200, { ok, sha256Match: match, freeBytes: free, error: errCode })
}

// ------------------------------------------------------------------ router

const ASSET_RE = /^\/assets\/([0-9a-f-]{36})\/(content|status|download)$/i

async function route(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) })
  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*?\/api(?=\/|$)/, '') || '/'
  const m = req.method

  if (m === 'GET' && path === '/event-config') return getEventConfig(req)
  if (m === 'POST' && path === '/guest-session') return createSession(req)
  if (m === 'POST' && path === '/guest-session/refresh') return refreshSession(req)

  if (m === 'POST' && path === '/assets/reserve') {
    const { session, event } = await guest(req)
    const body = (await req.json().catch(() => null)) as ReserveBody
    return json(req, 200, await reserve(deps(event.id), session, event, body))
  }
  const am = ASSET_RE.exec(path)
  if (am) {
    const [, id, op] = am
    const { session, event } = await guest(req)
    if (op === 'content' && m === 'PUT') {
      if ((req.headers.get('Content-Type') ?? '').split(';')[0] !== 'image/jpeg') throw new ApiError(415, 'NOT_JPEG')
      const bytes = await readBytes(req, MAX_UPLOAD_BYTES)
      if (!bytes) throw new ApiError(413, 'TOO_LARGE')
      return json(req, 200, await uploadContent(deps(event.id), session, event, id, bytes))
    }
    if (op === 'status' && m === 'GET') return json(req, 200, await assetStatus(deps(event.id), session, id))
    if (op === 'download' && m === 'GET') {
      const bytes = await downloadAsset(deps(event.id), session, id)
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': `attachment; filename="photobooth_${id.slice(0, 8)}.jpg"`,
          ...corsHeaders(req),
        },
      })
    }
  }
  if (m === 'POST' && path === '/selections') {
    const { session, event } = await guest(req)
    const body = await req.json().catch(() => null)
    return json(req, 200, await selectAsset(deps(event.id), session, body?.assetId))
  }

  if (m === 'GET' && path === '/admin/summary') return adminSummary(req)
  if (m === 'GET' && path === '/admin/event-config') return adminGetConfig(req)
  if (m === 'PATCH' && path === '/admin/event-config') return adminPatchConfig(req)
  if (m === 'POST' && path === '/admin/drive/connect') return adminDriveConnect(req)
  if (m === 'POST' && path === '/admin/drive/setup') return adminDriveSetup(req)
  if (m === 'POST' && path === '/admin/drive/test') return adminDriveTest(req)

  throw new ApiError(404, 'NOT_FOUND')
}

Deno.serve(async (req) => {
  try {
    return await route(req)
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status >= 500) logError(new URL(req.url).pathname.replace(/[0-9a-f-]{36}/gi, ':id'), e.code)
      return json(req, e.status, { error: e.code })
    }
    logError(new URL(req.url).pathname.replace(/[0-9a-f-]{36}/gi, ':id'), 'INTERNAL')
    return json(req, 500, { error: 'INTERNAL' })
  }
})
