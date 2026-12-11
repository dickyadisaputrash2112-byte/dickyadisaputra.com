\set ON_ERROR_STOP on
-- Uji fungsi atomik dan RLS pada migrasi.
do $$
declare ev uuid; s1 uuid; s2 uuid; a uuid := gen_random_uuid(); r text; n int; ok boolean;
begin
  select id into ev from public.event_config where slug = 'demo';
  insert into public.guest_sessions (event_id, config_version, config_snapshot, recovery_secret_hash, expires_at, consent_at, consent_version)
    values (ev, 1, '{}'::jsonb, repeat('a',64), now() + interval '1 day', now(), 'arsip-v1') returning id into s1;
  insert into public.guest_sessions (event_id, config_version, config_snapshot, recovery_secret_hash, expires_at, consent_at, consent_version)
    values (ev, 1, '{}'::jsonb, repeat('b',64), now() + interval '1 day', now(), 'arsip-v1') returning id into s2;
  insert into public.photo_assets (asset_id, session_id, event_id, take_id, kind, shot_index, template_id, filter_id, palette_id,
     render_version, grain_seed, width, height, byte_size, sha256, created_at)
    values (a, s1, ev, gen_random_uuid(), 'single_final', 0, 'single-editorial', 'natural', 'ivory', 'r1', 1, 1080, 1350, 1000, repeat('c',64), now());

  -- set_reserved_drive_id: pemenang pertama tetap
  r := public.set_reserved_drive_id(a, 'drive-1'); assert r = 'drive-1', 'reserve 1';
  r := public.set_reserved_drive_id(a, 'drive-2'); assert r = 'drive-1', 'reserve tidak boleh berubah';

  -- claim: sesi lain ditolak, klaim kedua saat lease aktif ditolak
  select count(*) into n from public.claim_asset_upload(a, s2, 60); assert n = 0, 'sesi lain tidak boleh klaim';
  select count(*) into n from public.claim_asset_upload(a, s1, 60); assert n = 1, 'klaim pertama';
  select count(*) into n from public.claim_asset_upload(a, s1, 60); assert n = 0, 'klaim ganda ditolak';
  update public.photo_assets set claim_until = now() - interval '1 second' where asset_id = a;
  select count(*) into n from public.claim_asset_upload(a, s1, 60); assert n = 1, 'lease kedaluwarsa dapat diklaim ulang';
  update public.photo_assets set upload_status = 'saved' where asset_id = a;
  select count(*) into n from public.claim_asset_upload(a, s1, 60); assert n = 0, 'saved tidak diklaim';

  -- pilihan unik per (sesi, aset)
  insert into public.guest_selections (session_id, asset_id) values (s1, a);
  begin
    insert into public.guest_selections (session_id, asset_id) values (s1, a);
    raise exception 'duplikat pilihan lolos';
  exception when unique_violation then null; end;

  -- asset_id unik
  begin
    insert into public.photo_assets (asset_id, session_id, event_id, take_id, kind, template_id, filter_id, palette_id,
       render_version, grain_seed, width, height, byte_size, sha256, created_at)
      values (a, s1, ev, gen_random_uuid(), 'composition', 'photo-strip', 'natural', 'ivory', 'r1', 1, 900, 2400, 1000, repeat('d',64), now());
    raise exception 'duplikat aset lolos';
  exception when unique_violation then null; end;

  -- rate limit
  for i in 1..3 loop ok := public.rate_limit_hit('t', 3, 60); assert ok, 'dalam batas'; end loop;
  ok := public.rate_limit_hit('t', 3, 60); assert not ok, 'melebihi batas';

  -- vault
  perform public.drive_token_set(ev, 'rt-1'); perform public.drive_token_set(ev, 'rt-2');
  assert public.drive_token_get(ev) = 'rt-2', 'vault update';
  raise notice 'SEMUA ASSERT LULUS';
end $$;

-- Tamu (anon/authenticated) tidak dapat membaca tabel atau memanggil fungsi.
set role anon;
do $$ begin
  begin perform * from public.photo_assets; raise exception 'anon bisa baca aset'; exception when insufficient_privilege then null; end;
  begin perform public.drive_token_get(gen_random_uuid()); raise exception 'anon bisa baca token'; exception when insufficient_privilege then null; end;
  begin perform public.claim_asset_upload(gen_random_uuid(), gen_random_uuid(), 1); raise exception 'anon bisa klaim'; exception when insufficient_privilege then null; end;
  raise notice 'ANON DITOLAK';
end $$;
reset role;
set role authenticated;
do $$ begin
  begin perform * from public.event_config; raise exception 'authenticated bisa baca config'; exception when insufficient_privilege then null; end;
  raise notice 'AUTHENTICATED DITOLAK';
end $$;
reset role;
-- Tidak ada kolom bytea/foto di skema publik.
select 'KOLOM_BINER=' || count(*) from information_schema.columns where table_schema = 'public' and data_type = 'bytea';
