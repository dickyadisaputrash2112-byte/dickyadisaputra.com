# Status Memories

Tanggal: 11 Desember 2026.

## Siap pada versi demo

- Nama produk Memories, URL utama `/memories/`, admin `/memories/admin/`.
- Kamera langsung dari browser, satu foto dan strip tiga foto.
- Natural, Warm, Black & White, Soft Film; enam warna bingkai.
- Semua jepretan otomatis diarsipkan ke penyimpanan demo di perangkat, termasuk sebelum foto ulang.
- Hasil JPG yang sama untuk preview, unduhan, dan antrean; kode backend Drive tetap tersedia.
- Pemulihan antrean dan penanda pilihan saat jaringan kembali, tanpa unggah ulang file yang sudah tersimpan.
- Service worker hanya mengelola `/memories/` dan cache berawalan `memories-shell-`.
- QR admin mengarah ke `/memories/`, bukan beranda domain.
- Admin demo menyimpan konfigurasi hanya di browser pemilik yang sedang digunakan.

## Validasi yang dijalankan ulang

- 48 tes Vitest pada 5 berkas: lulus.
- TypeScript dan build Vite: lulus.
- Audit bundle: tidak ditemukan kredensial backend atau endpoint unggah Drive di browser.
- Dua tes tambahan menguji konfirmasi pilihan setelah koneksi putus.
- Empat tes tambahan menguji scope, precache, fallback offline, dan isolasi cache Memories.

Pengujian Chrome otomatis, Deno, dan PostgreSQL dalam laporan paket awal tidak diklaim
sebagai hasil sesi ini. Pratinjau browser lokal mengalami keterbatasan pemuatan modul;
hasil build dan unit test tidak dianggap sebagai bukti kamera fisik.

## Koneksi Drive yang ditunda

Pemilik memilih menyiapkan Google OAuth Client ID dan Client Secret nanti.
Selama itu, mode demo tidak menampilkan klaim bahwa file sudah masuk Drive.
Tidak ada migrasi atau deployment Supabase produksi yang dijalankan dalam sesi ini.

Langkah berikutnya setelah kredensial siap:

1. Aktifkan Google Drive API dan buat OAuth Client tipe Web application.
2. Pasang kredensial hanya sebagai secret backend. Jangan menaruh Client Secret di GitHub,
   variabel VITE_, pengaturan tema, atau chat.
3. Pilih proyek backend dan periksa benturan tabel/fungsi sebelum menjalankan migrasi.
   Proyek yang dipakai situs pribadi saat ini adalah `icpirkkojrzoaoyibpiz`; ini bukan
   persetujuan untuk menimpa atau mengubah modul lain di dalamnya.
4. Deploy API dan callback dengan nama khusus Memories. Sesuaikan nama rute dan redirect URI.
5. Isi frontend API base, slug, URL Supabase, dan publishable key melalui variabel build.
6. Daftarkan pemilik yang sudah ada sebagai admin dengan pemeriksaan server, lalu login admin.
7. Hubungkan akun Google pemilik, siapkan folder privat, dan jalankan tes unggah/unduh nyata.
8. Bandingkan SHA-256 JPG unduhan dengan JPG dari Drive. Ulangi foto dan retry untuk memastikan
   semua jepretan tersimpan tanpa duplikasi. Barulah nyatakan koneksi Drive aktif.

## Sebelum dipakai pada acara

Isi nama pasangan, tanggal, dan tema. Uji iPhone/Android fisik, jaringan venue, izin kamera,
mirror, unduhan, refresh offline, kapasitas Drive, dan QR cetak. Nilai contoh masih bertanda demo.
