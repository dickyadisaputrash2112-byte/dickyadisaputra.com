-- Photobooth Pernikahan — skema metadata.
-- Tidak ada kolom biner/base64 foto. Foto permanen hanya di Google Drive.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- event_config
create table public.event_config (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  couple_names         text not null,
  event_date           date not null,
  timezone             text not null default 'Asia/Jakarta',
  config_version       integer not null default 1 check (config_version > 0),
  status               text not null default 'open' check (status in ('open', 'closed')),
  templates            jsonb not null,
  filters              jsonb not null,
  palettes             jsonb not null,
  default_choices      jsonb not null,
  settings             jsonb not null default '{}'::jsonb, -- dateLabel, caption, timer, export, consentVersion, lockedPaletteId
  upload_grace_hours   integer not null default 48 check (upload_grace_hours between 1 and 336),
  upload_grace_until   timestamptz,
  folder_mapping       jsonb,                              -- hanya backend/admin
  closed_at            timestamptz,
  updated_at           timestamptz not null default now()
);

-- Snapshot konfigurasi per versi (sesi berjalan memakai snapshot lama).
create table public.event_config_versions (
  event_id        uuid not null references public.event_config(id) on delete cascade,
  config_version  integer not null,
  public_config   jsonb not null,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  primary key (event_id, config_version)
);

-- ---------------------------------------------------------------- sesi tamu
create table public.guest_sessions (
  id                    uuid primary key default gen_random_uuid(),
  event_id              uuid not null references public.event_config(id) on delete cascade,
  config_version        integer not null,
  config_snapshot       jsonb not null,
  recovery_secret_hash  text not null,          -- sha256 hex; secret asli tidak disimpan
  expires_at            timestamptz not null,
  created_at            timestamptz not null default now(),
  consent_at            timestamptz not null,
  consent_version       text not null
);
create index guest_sessions_event_idx on public.guest_sessions(event_id);

-- ---------------------------------------------------------------- aset foto
create table public.photo_assets (
  asset_id                uuid primary key,     -- dibuat klien; unique = idempotensi
  session_id              uuid not null references public.guest_sessions(id) on delete cascade,
  event_id                uuid not null references public.event_config(id) on delete cascade,
  take_id                 uuid not null,
  kind                    text not null check (kind in ('individual_shot', 'composition', 'single_final')),
  shot_index              integer check (shot_index between 0 and 11),
  source_asset_ids        uuid[] not null default '{}',
  template_id             text not null,
  filter_id               text not null,
  palette_id              text not null,
  render_version          text not null,
  grain_seed              bigint not null,
  width                   integer not null check (width between 100 and 6000),
  height                  integer not null check (height between 100 and 6000),
  byte_size               integer not null check (byte_size > 0),
  sha256                  text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  reserved_drive_file_id  text unique,
  drive_folder_id         text,
  upload_session_uri      text,                 -- sesi resumable upload Drive (server-side)
  upload_status           text not null default 'reserved'
                          check (upload_status in ('reserved', 'uploading', 'saved', 'failed')),
  claim_until             timestamptz,
  attempt_count           integer not null default 0,
  last_error_code         text,
  created_at              timestamptz not null,
  registered_at           timestamptz not null default now(),
  saved_at                timestamptz
);
create index photo_assets_session_idx on public.photo_assets(session_id);
create index photo_assets_event_status_idx on public.photo_assets(event_id, upload_status);

-- ---------------------------------------------------------------- pilihan tamu
create table public.guest_selections (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.guest_sessions(id) on delete cascade,
  asset_id      uuid not null references public.photo_assets(asset_id) on delete cascade,
  requested_at  timestamptz not null default now(),
  confirmed_at  timestamptz,
  unique (session_id, asset_id)
);

-- ---------------------------------------------------------------- admin & Drive
create table public.admin_members (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  role     text not null default 'owner' check (role in ('owner', 'staff')),
  active   boolean not null default true
);

create table public.drive_status (
  event_id      uuid primary key references public.event_config(id) on delete cascade,
  connected     boolean not null default false,
  account_email text,
  last_test_at  timestamptz,
  last_test_ok  boolean,
  last_error    text,
  updated_at    timestamptz not null default now()
);

create table public.oauth_states (
  state       text primary key,
  event_id    uuid not null references public.event_config(id) on delete cascade,
  user_id     uuid not null,
  expires_at  timestamptz not null
);

-- ---------------------------------------------------------------- rate limit
create table public.rate_limits (
  bucket        text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (bucket, window_start)
);

create or replace function public.rate_limit_hit(p_bucket text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into public.rate_limits as r (bucket, window_start, hits)
  values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning hits into n;
  return n <= p_max;
end;
$$;

-- Klaim unggahan atomik: hanya satu permintaan aktif per aset.
create or replace function public.claim_asset_upload(p_asset_id uuid, p_session_id uuid, p_lease_seconds integer)
returns setof public.photo_assets
language sql
security definer
set search_path = public
as $$
  update public.photo_assets
     set upload_status = 'uploading',
         claim_until = now() + make_interval(secs => p_lease_seconds),
         attempt_count = attempt_count + 1
   where asset_id = p_asset_id
     and session_id = p_session_id
     and upload_status <> 'saved'
     and (upload_status <> 'uploading' or claim_until is null or claim_until < now())
  returning *;
$$;

-- Set ID Drive sekali saja (pemenang pertama menang, retry memakai ID yang sama).
create or replace function public.set_reserved_drive_id(p_asset_id uuid, p_drive_id text)
returns text
language sql
security definer
set search_path = public
as $$
  with upd as (
    update public.photo_assets set reserved_drive_file_id = p_drive_id
     where asset_id = p_asset_id and reserved_drive_file_id is null
    returning reserved_drive_file_id
  )
  select coalesce((select reserved_drive_file_id from upd),
                  (select reserved_drive_file_id from public.photo_assets where asset_id = p_asset_id));
$$;

-- ---------------------------------------------------------------- secret Drive (Vault)
-- Refresh token pemilik disimpan di Supabase Vault, hanya dapat dibaca service role.
create or replace function public.drive_token_set(p_event_id uuid, p_token text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  n text := 'drive_refresh_token_' || p_event_id::text;
  existing uuid;
begin
  select id into existing from vault.secrets where name = n;
  if existing is null then
    perform vault.create_secret(p_token, n, 'Google Drive refresh token (photobooth)');
  else
    perform vault.update_secret(existing, p_token);
  end if;
end;
$$;

create or replace function public.drive_token_get(p_event_id uuid)
returns text
language sql
security definer
set search_path = public, vault
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'drive_refresh_token_' || p_event_id::text;
$$;

-- ---------------------------------------------------------------- RLS & hak akses
-- Tamu dan admin tidak mengakses tabel langsung; semua lewat Edge Function (service role).
alter table public.event_config            enable row level security;
alter table public.event_config_versions   enable row level security;
alter table public.guest_sessions          enable row level security;
alter table public.photo_assets            enable row level security;
alter table public.guest_selections        enable row level security;
alter table public.admin_members           enable row level security;
alter table public.drive_status            enable row level security;
alter table public.oauth_states            enable row level security;
alter table public.rate_limits             enable row level security;
-- Tanpa policy = akses ditolak untuk anon & authenticated.

-- Batasi perubahan hak akses pada tabel aplikasi ini saja agar modul lain aman.
revoke all on public.event_config, public.event_config_versions, public.guest_sessions,
  public.photo_assets, public.guest_selections, public.admin_members,
  public.drive_status, public.oauth_states, public.rate_limits from anon, authenticated;
grant all on public.event_config, public.event_config_versions, public.guest_sessions,
  public.photo_assets, public.guest_selections, public.admin_members,
  public.drive_status, public.oauth_states, public.rate_limits to service_role;
revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.claim_asset_upload(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.set_reserved_drive_id(uuid, text) from public, anon, authenticated;
revoke execute on function public.drive_token_set(uuid, text) from public, anon, authenticated;
revoke execute on function public.drive_token_get(uuid) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;
grant execute on function public.claim_asset_upload(uuid, uuid, integer) to service_role;
grant execute on function public.set_reserved_drive_id(uuid, text) to service_role;
grant execute on function public.drive_token_set(uuid, text) to service_role;
grant execute on function public.drive_token_get(uuid) to service_role;

-- Tidak mengubah default privileges seluruh schema public milik situs pribadi.
