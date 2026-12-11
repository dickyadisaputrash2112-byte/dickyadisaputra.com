# Hasil pengujian

> Laporan historis yang disertakan dalam ZIP awal. Tidak semua pemeriksaan di bawah
> dijalankan ulang dalam sesi lanjutan. Status terbaru ada di `STATUS_MEMORIES.md`.

Tanggal: 11 Desember 2026. Lingkungan: kontainer Linux (Node 22, Chrome headless, PostgreSQL 16, Deno 2).
Semua hasil di bawah ini **benar-benar dijalankan**. Yang belum dijalankan dicantumkan terpisah.

## Sudah diuji

| Lapisan | Perintah | Hasil |
| --- | --- | --- |
| Type-check frontend | `npx tsc -b` | Lulus |
| Type-check Edge Functions | `deno check supabase/functions/api/index.ts supabase/functions/drive-oauth/index.ts` | Lulus |
| Unit + integrasi | `npm test` (Vitest) | 42/42 lulus |
| E2E Chrome (mode demo, kamera palsu) | `npm run test:e2e` | 17/17 lulus |
| Migrasi SQL | migrasi + seed + `tests/sql/migration_test.sql` pada Postgres 16 dengan stub Supabase | Lulus |
| Audit bundle (A13) | `node scripts/audit-bundle.mjs web/dist` | Bersih |

### Pemetaan kriteria penerimaan

| ID | Bukti | Status |
| --- | --- | --- |
| A01 | E2E: alur sampai kamera tanpa akun | Lulus (desktop Chrome) |
| A02 | E2E: SHA-256 preview = unduhan = IndexedDB = arsip demo; Vitest: hash lokal = hash file Drive palsu | Lulus, **belum dengan Drive nyata** |
| A03 | E2E: 3 jepretan 900×900 + 1 strip 900×2400, strip identik dengan unduhan; Vitest: folder Jepretan/Hasil_Layout | Lulus |
| A04 | E2E + Vitest: foto ulang membuat aset baru, arsip lama tetap | Lulus |
| A05 | E2E: batal setelah jepretan 1 (jepretan tetap terarsip, tanpa komposisi); Vitest: batal setelah jepretan 2 | Lulus |
| A06 | E2E: aset `saved` sebelum tombol simpan ditekan | Lulus |
| A07 | E2E: dua klik sinkron → 1 penanda; Vitest: unggah bersamaan → klaim atomik, 1 file | Lulus |
| A08 | E2E: offline → refresh (service worker) → preview pulih → online → terkirim dengan hash sama | Lulus |
| A09 | Vitest: Drive sukses + update DB gagal → retry merekonsiliasi ID Drive yang sama | Lulus (logika server dengan repo/Drive palsu) |
| A10 | Vitest: kuota penuh → `needs_action`, Blob lokal tetap, tanpa sukses palsu; pulih setelah “Coba kirim lagi” | Lulus |
| A11 | Vitest: sesi lain ditolak untuk status/unggah/pilih/unduh/reservasi; SQL: anon/authenticated ditolak | Lulus |
| A12 | Kode: sesi menyimpan `config_snapshot` + `config_version`; reservasi menolak versi berbeda | Lulus (unit), belum E2E nyata |
| A13 | Audit bundle; SQL: tidak ada kolom `bytea` | Lulus |
| A14 | Kode: pesan per jenis error kamera, frame hitam ditolak (`EMPTY_FRAME`) | Belum diuji di perangkat |
| A15 | Vitest: acara tutup menolak setelah masa tenggang, menerima selama masa tenggang | Lulus |

## Belum diuji (membutuhkan akses pemilik / perangkat fisik)

- Unggah, unduh, dan verifikasi SHA-256 terhadap **Google Drive nyata** (butuh OAuth client dan akun pemilik).
- Deploy Edge Functions dan uji batas ukuran body gateway Supabase pada paket yang dipilih.
- **iPhone (Safari) dan Android (Chrome) fisik**: kamera depan/belakang, mirror dengan objek bertulisan,
  simpan gambar/share sheet, browser dalam aplikasi (WhatsApp/Instagram).
- Wi-Fi venue dan jaringan seluler; QR dari cetakan.
- Uji beban 50 sesi aktif terhadap backend nyata.

## Checklist uji fisik (isi saat dijalankan)

| Uji | iPhone | Android | Catatan |
| --- | --- | --- | --- |
| QR cetak terbuka di Safari/Chrome | ☐ | ☐ | |
| Izin kamera diminta setelah tombol; tolak → pesan jelas | ☐ | ☐ | |
| Kamera depan default; ganti ke belakang | ☐ | ☐ | |
| Mirror: tulisan di kertas terbaca sama di preview & hasil; teks bingkai tidak terbalik | ☐ | ☐ | |
| Single tiap filter + warna: hasil Drive = unduhan (hash) | ☐ | ☐ | |
| Strip 3 foto: 4 file di Drive | ☐ | ☐ | |
| Foto ulang & batal: file lama tetap di Drive | ☐ | ☐ | |
| Unduh / Simpan ke Foto / Bagikan | ☐ | ☐ | |
| Mode pesawat → foto → refresh → online → terkirim | ☐ | ☐ | |
| Browser dalam aplikasi (WhatsApp/Instagram) | ☐ | ☐ | |
| Rotasi layar saat hitung mundur | ☐ | ☐ | |
| Wi-Fi venue | ☐ | ☐ | |
| Jaringan seluler | ☐ | ☐ | |

## Persiapan hari acara (PRD §11.1)

1. Isi identitas acara & tema di admin; pastikan tidak ada teks “DEMO”.
2. Hubungkan Drive → Siapkan folder → Tes unggah (catat waktu & sisa kapasitas).
3. Hubungkan ulang Drive bila aplikasi OAuth masih berstatus *Testing* (token 7 hari).
4. Uji QR cetak di Wi-Fi venue dan seluler.
5. Jalankan checklist fisik di atas.
6. Siapkan petunjuk singkat di venue dan satu petugas yang paham izin kamera.
7. Setelah acara: pantau antrean, tutup acara (masa tenggang 48 jam), periksa folder Drive.
