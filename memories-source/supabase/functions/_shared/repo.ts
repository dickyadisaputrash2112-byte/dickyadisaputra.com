// Implementasi Repo dengan supabase-js (service role, hanya di server).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'
import type { AssetRow, Repo, SessionRow } from './assetService.ts'
import type { EventRow } from './config.ts'

export function adminClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('SUPABASE env belum diisi')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function must<T>(r: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (r.error) throw new Error(`DB:${r.error.code ?? ''}`)
  return r.data as T
}

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  async insertAssetIfAbsent(row: Parameters<Repo['insertAssetIfAbsent']>[0]): Promise<AssetRow> {
    // ON CONFLICT DO NOTHING lalu baca baris yang tersimpan (milik siapa pun).
    const ins = await this.db.from('photo_assets').upsert(row, { onConflict: 'asset_id', ignoreDuplicates: true })
    if (ins.error) throw new Error(`DB:${ins.error.code ?? ''}`)
    const got = must(await this.db.from('photo_assets').select('*').eq('asset_id', row.asset_id).single())
    return got as unknown as AssetRow
  }

  async getAsset(assetId: string) {
    const r = await this.db.from('photo_assets').select('*').eq('asset_id', assetId).maybeSingle()
    return must(r) as AssetRow | null
  }

  async getAssets(ids: string[]) {
    if (!ids.length) return []
    return must(await this.db.from('photo_assets').select('*').in('asset_id', ids)) as AssetRow[]
  }

  async setReservedDriveId(assetId: string, driveId: string) {
    return must(await this.db.rpc('set_reserved_drive_id', { p_asset_id: assetId, p_drive_id: driveId })) as string
  }

  async claimUpload(assetId: string, sessionId: string, leaseSeconds: number) {
    const rows = must(
      await this.db.rpc('claim_asset_upload', { p_asset_id: assetId, p_session_id: sessionId, p_lease_seconds: leaseSeconds }),
    ) as AssetRow[]
    return rows[0] ?? null
  }

  async updateAsset(assetId: string, patch: Partial<AssetRow>) {
    must(await this.db.from('photo_assets').update(patch).eq('asset_id', assetId))
  }

  async insertSelectionIfAbsent(sessionId: string, assetId: string) {
    const ins = await this.db
      .from('guest_selections')
      .upsert({ session_id: sessionId, asset_id: assetId }, { onConflict: 'session_id,asset_id', ignoreDuplicates: true })
    if (ins.error) throw new Error(`DB:${ins.error.code ?? ''}`)
    return must(
      await this.db.from('guest_selections').select('confirmed_at').eq('session_id', sessionId).eq('asset_id', assetId).single(),
    ) as { confirmed_at: string | null }
  }

  async confirmSelection(assetId: string) {
    must(
      await this.db
        .from('guest_selections')
        .update({ confirmed_at: new Date().toISOString() })
        .eq('asset_id', assetId)
        .is('confirmed_at', null),
    )
  }

  async hasSelection(assetId: string) {
    const r = await this.db.from('guest_selections').select('id').eq('asset_id', assetId).limit(1)
    return (must(r) as unknown[]).length > 0
  }

  async recordDriveError(eventId: string, code: string | null) {
    must(
      await this.db
        .from('drive_status')
        .upsert({ event_id: eventId, last_error: code, updated_at: new Date().toISOString() }, { onConflict: 'event_id' }),
    )
  }

  // ---- sesi & event ----

  async getEventBySlug(slug: string) {
    return must(await this.db.from('event_config').select('*').eq('slug', slug).maybeSingle()) as EventRow | null
  }

  async getEvent(id: string) {
    return must(await this.db.from('event_config').select('*').eq('id', id).maybeSingle()) as EventRow | null
  }

  async getSession(id: string) {
    return must(await this.db.from('guest_sessions').select('*').eq('id', id).maybeSingle()) as SessionRow | null
  }

  async rateLimit(bucket: string, max: number, windowSeconds: number): Promise<boolean> {
    const r = await this.db.rpc('rate_limit_hit', { p_bucket: bucket, p_max: max, p_window_seconds: windowSeconds })
    if (r.error) return true // jangan memblokir tamu karena kegagalan limiter
    return r.data as boolean
  }
}
