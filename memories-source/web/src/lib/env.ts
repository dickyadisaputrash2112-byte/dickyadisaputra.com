import { ApiBackend } from '../backend/apiBackend'
import { DemoBackend } from '../backend/demoBackend'
import type { ArchiveBackend } from '../backend/types'

export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.trim() || ''
export const EVENT_SLUG = (import.meta.env.VITE_EVENT_SLUG as string | undefined)?.trim() || 'demo'
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || ''
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || ''

/** Mode demo aktif bila API belum dikonfigurasi. */
export const IS_DEMO = !API_BASE

let backend: ArchiveBackend | null = null
export function getBackend(): ArchiveBackend {
  if (!backend) backend = IS_DEMO ? new DemoBackend() : new ApiBackend(API_BASE, EVENT_SLUG)
  return backend
}

export const DB_NAME = `photobooth-${EVENT_SLUG}`

export function isInAppBrowser(ua = navigator.userAgent): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|TikTok|musical_ly|Snapchat|GSA\/|; wv\)/i.test(ua)
}

export function isIOS(ua = navigator.userAgent): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && typeof document !== 'undefined' && 'ontouchend' in document)
}
