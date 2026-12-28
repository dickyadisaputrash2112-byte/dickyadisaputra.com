import type { FilterConfig } from './types'

// Look digital yang terinspirasi gaya fotografi, bukan profil resmi stok film.
export const EXTRA_FILTERS: FilterConfig[] = [
  { id: 'flash90s', label: '90s Flash / Disposable Cam', description: 'Flash bergaya 90-an, warna hangat, grain, dan sudut gelap.', enabled: true },
  { id: 'retrofilm', label: 'Retro Kodak / Fuji Film', description: 'Warna film retro, hitam lembut, hijau dan kuning yang hangat.', enabled: true },
  { id: 'streetflash', label: 'Gritty Street Flash', description: 'Kontras kuat, warna redup, grain kasar, dan pusat lebih terang.', enabled: true },
  { id: 'shutterdrag', label: 'Slow Shutter Flash / Shutter Drag', description: 'Simulasi jejak cahaya dengan detail utama tetap tajam.', enabled: true },
  { id: 'night800t', label: 'CineStill 800T / Night Film', description: 'Bayangan biru kehijauan dan halo merah pada bagian terang.', enabled: true },
  { id: 'tealorange', label: 'Teal & Orange Flash', description: 'Bayangan teal dan bagian terang oranye dengan nuansa flash.', enabled: true },
]
