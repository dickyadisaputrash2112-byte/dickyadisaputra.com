// Edge Function `drive-oauth` — callback OAuth pemilik (server-side).
// Tamu tidak pernah melewati alur ini. Refresh token disimpan di Supabase Vault.

import { exchangeCode, DRIVE_SCOPE } from '../_shared/drive.ts'
import { adminClient } from '../_shared/repo.ts'

const db = adminClient()
const env = (k: string) => {
  const v = Deno.env.get(k)
  if (!v) throw new Error(`ENV ${k} belum diisi`)
  return v
}

function back(status: string) {
  const u = new URL(env('ADMIN_REDIRECT_URL'))
  u.searchParams.set('drive', status)
  return new Response(null, { status: 302, headers: { Location: u.toString(), 'Cache-Control': 'no-store' } })
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const state = url.searchParams.get('state')
  const code = url.searchParams.get('code')
  if (url.searchParams.get('error') || !state || !code) return back('cancelled')

  // State sekali pakai, berumur 10 menit, dibuat oleh admin terverifikasi.
  const st = await db.from('oauth_states').delete().eq('state', state).select('*').maybeSingle()
  if (!st.data || Date.parse(st.data.expires_at) < Date.now()) return back('invalid_state')

  try {
    const tok = await exchangeCode(
      { clientId: env('GOOGLE_CLIENT_ID'), clientSecret: env('GOOGLE_CLIENT_SECRET'), redirectUri: env('GOOGLE_REDIRECT_URI') },
      code,
    )
    if (!tok.scope?.split(' ').includes(DRIVE_SCOPE)) return back('scope_missing')
    const r = await db.rpc('drive_token_set', { p_event_id: st.data.event_id, p_token: tok.refreshToken })
    if (r.error) return back('store_failed')
    await db.from('drive_status').upsert(
      { event_id: st.data.event_id, connected: true, last_error: null, updated_at: new Date().toISOString() },
      { onConflict: 'event_id' },
    )
    return back('connected')
  } catch {
    console.error(JSON.stringify({ route: 'drive-oauth', code: 'EXCHANGE_FAILED' }))
    return back('failed')
  }
})
