# Memories

Demo pada domain pemilik: `https://dickyadisaputra.com/memories/`.
Admin demo: `https://dickyadisaputra.com/memories/admin/`.

Versi lanjutan ini mempertahankan kamera, empat gaya foto, sepuluh filter, enam warna,
JPG final yang sama untuk preview/unduh/arsip, serta arsip semua jepretan termasuk foto ulang.
Google OAuth ditunda atas arahan pemilik. Selama mode demo, foto disimpan hanya di browser
dan antarmuka selalu menyebut bahwa Google Drive belum aktif. Jangan memakai mode demo
untuk mengklaim album pengantin sudah menerima foto.

Validasi sesi pengembangan ini: 66 tes unit/integrasi lulus, build TypeScript/Vite lulus,
dan audit bundle bersih. Lihat `docs/STATUS_MEMORIES.md` untuk batas pengujian dan langkah Drive.

Jalankan dari root: `npm run install:ci`, lalu `npm run dev` dan buka `/memories/`.
`npm run build` menghasilkan `dist/memories/`, termasuk halaman admin fisik untuk GitHub Pages.
Deployment domain pribadi dikerjakan oleh workflow `.github/workflows/pages.yml` pada repo domain.

---

## Dokumentasi dasar dari paket awal

Web photobooth pribadi untuk satu acara pernikahan (implementasi PRD v1.0, 11 Desember 2026).
Tamu memindai QR, membuka situs di HP tanpa login, memilih gaya/filter/warna, lalu memotret
langsung dari kamera browser. Setiap jepretan dirender menjadi JPG final di browser,
dipersistenkan ke IndexedDB, lalu dikirim otomatis ke Google Drive privat pengantin melalui
Supabase Edge Functions.

> Laporan `docs/HASIL_PENGUJIAN.md` berasal dari paket awal. Hasil historis di sana
> tidak semuanya dijalankan ulang dalam sesi ini; gunakan status terbaru di atas.

## Struktur

```
web/                      Frontend React + TypeScript + Vite
  src/config/             Tipe & default konfigurasi (2 layout, 4 filter, 6 warna)
  src/render/             Pipeline render tunggal: crop/mirror → filter piksel → bingkai/teks → JPG
  src/queue/              IndexedDB + antrean unggah (backoff, maks 2 paralel, pemulihan)
  src/backend/            Adapter ApiBackend (server) dan DemoBackend (penyimpanan lokal)
  src/ui/                 Alur tamu: pembuka → pemberitahuan → gaya → kamera → preview → selesai
  src/admin/              Dashboard admin (Supabase Auth + allowlist server)
  public/sw.js            Service worker cangkang aplikasi (refresh offline tetap memulihkan antrean)
  tests/                  Vitest (unit + integrasi klien↔logika server) dan E2E Chrome
supabase/
  migrations/             Skema metadata, fungsi atomik, RLS, Vault untuk refresh token
  functions/api/          Semua endpoint tamu & admin (PRD §9.2)
  functions/drive-oauth/  Callback OAuth pemilik
  functions/_shared/      Logika aset, klien Drive, token, validasi JPEG, konfigurasi
  seed.sql                Acara DEMO (dihasilkan dari default frontend)
scripts/                  gen-seed.mjs, audit-bundle.mjs
docs/                     Hasil pengujian & checklist hari acara
```

## Menjalankan lokal (mode demo, tanpa kredensial)

```bash
cd web
npm install
npm run dev            # http://localhost:5173  (admin: /admin)
```

Tanpa `VITE_API_BASE`, aplikasi berjalan dalam **mode demo**: semua alur bisa ditinjau, tetapi
foto disimpan di IndexedDB browser saja dan setiap layar menampilkan label
**“Tersimpan di perangkat · Google Drive belum terhubung”**. Di laptop tanpa kamera tersedia tombol “Pakai kamera contoh”.
Admin demo (`/admin`) dapat mengubah konfigurasi dan mensimulasikan gangguan
(jaringan putus, kuota Drive penuh, Drive sukses/DB gagal).

Kamera hanya berjalan di `https://` atau `localhost`. Untuk mencoba dari HP di jaringan lokal,
gunakan tunnel HTTPS atau `npm run dev -- --host` dengan sertifikat.

## Setup produksi

### 1. Supabase

```bash
supabase init                     # jika belum, lalu gabungkan supabase/config.toml dari repo ini
supabase link --project-ref [PROJECT_REF]
node --experimental-strip-types scripts/gen-seed.mjs [SLUG_ACARA]   # dari folder root repo
supabase db push                  # menjalankan migrations/
psql "$DATABASE_URL" -f supabase/seed.sql
```

Migrasi membutuhkan ekstensi **Vault** (aktif secara default di proyek Supabase). Buat akun admin
di Supabase Auth (Dashboard → Authentication → Add user), lalu daftarkan ke allowlist:

```sql
insert into public.admin_members (user_id, role) values ('[UUID_USER]', 'owner');
```

### 2. Google Cloud (OAuth pemilik)

1. Buat proyek di Google Cloud Console, aktifkan **Google Drive API**.
2. OAuth consent screen: tambahkan scope `https://www.googleapis.com/auth/drive.file` saja.
3. Buat OAuth Client ID tipe *Web application* dengan redirect URI
   `https://[PROJECT_REF].supabase.co/functions/v1/drive-oauth`.
4. **Penting:** aplikasi berstatus *Testing* dengan tipe *External* memberikan refresh token yang
   kedaluwarsa setelah 7 hari. Publikasikan aplikasi (status *In production*) atau hubungkan ulang
   Drive kurang dari 7 hari sebelum acara, lalu jalankan “Tes unggah” di admin.

### 3. Secret Edge Functions & deploy

```bash
cp supabase/functions/.env.example supabase/functions/.env   # isi nilainya
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy api --no-verify-jwt
supabase functions deploy drive-oauth --no-verify-jwt
```

`--no-verify-jwt` diperlukan karena tamu memakai token sesi buatan server (bukan JWT Supabase) dan
admin diverifikasi di dalam fungsi (`auth.getUser` + `admin_members`).

### 4. Frontend & domain

```bash
cd web
cp .env.example .env.production   # isi VITE_API_BASE, VITE_EVENT_SLUG, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
npm run build                     # hasil di web/dist
node ../scripts/audit-bundle.mjs dist
```

Unggah `web/dist` ke hosting statis berbasis HTTPS di domain pemilik. `public/_redirects` dan
`public/_headers` siap untuk Cloudflare Pages/Netlify (fallback SPA untuk `/admin`, CSP, izin kamera).
Untuk hosting lain, pastikan semua rute mengarah ke `index.html` dan `sw.js`/`precache.json` tidak di-cache lama.

### 5. Menghubungkan Drive

Masuk ke `https://[DOMAIN]/admin` → **Hubungkan Drive** (login akun Google pemilik) →
**Siapkan folder** (membuat `Wedding_[SLUG]/Jepretan`, `Hasil_Layout`, `Tes`) → **Tes unggah**
(unggah + unduh file nyata ke folder Tes dan membandingkan SHA-256). Unduh QR dari halaman yang sama.

## Cara kerja inti

- **Satu Blob final per aset.** `renderLayout()` menggambar sumber frame, menerapkan filter ke
  piksel, lalu bingkai dan teks; `exportJpeg()` mengunci Blob (penurunan kualitas, bila perlu,
  terjadi sebelum dikunci). Blob yang sama dipakai untuk `<img>` preview, unduhan, IndexedDB, dan
  body `PUT`. Backend meneruskan byte apa adanya ke Drive.
- **Semua jepretan diarsipkan.** Single: 1 file (`single_final`). Strip: 3 `individual_shot`
  dengan bingkai pendamping + 1 `composition`. Komposisi dirender dari sumber frame asli (filter
  sekali), bukan dari JPG berbingkai. Batal/foto ulang tidak menghapus apa pun.
- **Tanpa duplikasi.** `asset_id` dibuat klien dan unik di DB; ID Drive dipesan sekali via
  `files.generateIds` dan disimpan atomik; unggahan memakai klaim atomik; konflik/timeout
  direkonsiliasi dengan `files.get` + verifikasi SHA-256 sebelum `saved`.
- **Status jujur.** “Foto aman di perangkat ini” hanya setelah tulis IndexedDB berhasil; “sudah
  tersimpan untuk pengantin” hanya setelah server mengonfirmasi file di Drive dan pilihan `confirmed`.
- **Privasi.** Tidak ada galeri publik atau link “anyone with the link”. Tabel ber-RLS tanpa
  policy (tamu tidak bisa query langsung); semua akses lewat API sesi. UUID bukan izin akses.
  Refresh token Google di Vault; access token tidak pernah sampai ke browser.

## Pengujian

```bash
cd web
npm test                                   # 42 tes Vitest
npm run build && npx vite preview --port 4173 &
npm run test:e2e                           # 17 pemeriksaan di Chrome dengan kamera palsu
node ../scripts/audit-bundle.mjs dist      # A13
```

Uji SQL (butuh Postgres lokal): `tests/sql/supabase_stubs.sql`, lalu migrasi, `seed.sql`,
dan `tests/sql/migration_test.sql`.

## Parameter yang masih harus diisi pemilik

| Parameter | Tempat |
| --- | --- |
| `[NAMA_PASANGAN]`, `[TANGGAL_ACARA]`, `[TEMA_FINAL]` | Admin → Identitas acara & Palet |
| `[DOMAIN]` | Hosting, `ALLOWED_ORIGINS`, `ADMIN_REDIRECT_URL` |
| `[SLUG_ACARA]` | `VITE_EVENT_SLUG`, `EVENT_SLUG`, `gen-seed.mjs` |
| `[AKUN_GOOGLE_PEMILIK]` | Admin → Hubungkan Drive |
| `[HOSTING]` | Pilihan pemilik (statis + HTTPS) |
| `[PERKIRAAN_TAMU]` | Perhitungan kapasitas Drive & uji beban |
| `[RETENSI_ARSIP]` | Kebijakan pemilik; penghapusan dilakukan di Drive |

Identitas di seed memakai placeholder “Nama & Pasangan” dan “TANGGAL ACARA”; ganti sebelum acara.
Pada penyimpanan lokal, perubahan admin berlaku untuk foto berikutnya di browser yang sama,
termasuk saat sesi lama dipulihkan. JPG sebelumnya tidak diubah. Konfigurasi tidak tersebar
ke perangkat lain sampai backend acara diaktifkan.
