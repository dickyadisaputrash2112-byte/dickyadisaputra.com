// Teks produk wajib (PRD §5.1).
export const COPY = {
  consent: 'Semua jepretan, termasuk foto yang kamu ulang, akan tersimpan privat untuk pengantin.',
  queued: 'Foto aman di perangkat ini dan sedang menunggu dikirim. Tetap buka halaman sampai selesai.',
  success: 'Foto pilihanmu sudah tersimpan untuk pengantin.',
  pending: (n: number) => `Masih ada ${n} foto yang menunggu dikirim.`,
  offline: 'Koneksi terputus. Kami akan mencoba lagi saat tersambung.',
  cameraDenied: 'Izinkan kamera melalui pengaturan browser, lalu coba lagi.',
  inApp: 'Jika kamera tidak terbuka, buka tautan ini di Safari atau Chrome.',
  localFail: 'Perangkat belum bisa menyimpan antrean foto. Coba lagi sebelum mengambil foto.',
  localStorage: 'Tersimpan di perangkat · Google Drive belum terhubung',
  needsAction: 'Pengiriman tertunda. Foto tetap aman di perangkat ini.',
  closed: 'Memories sudah ditutup. Terima kasih sudah hadir!',
}

export function cameraErrorText(e: string): string {
  switch (e) {
    case 'denied':
      return COPY.cameraDenied
    case 'not_found':
      return 'Kamera tidak ditemukan di perangkat ini.'
    case 'in_use':
      return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut, lalu coba lagi.'
    case 'insecure':
      return 'Kamera hanya bisa dibuka melalui alamat https.'
    case 'unsupported':
      return 'Browser ini belum mendukung kamera. ' + COPY.inApp
    default:
      return 'Kamera belum bisa dibuka. Coba lagi.'
  }
}
