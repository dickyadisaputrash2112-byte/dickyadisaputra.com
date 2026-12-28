// Utilitas kriptografi berbasis Web Crypto (berjalan di Deno & Node/Vitest).

const enc = new TextEncoder()

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data
  const buf = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function randomSecret(bytes = 32): string {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return b64url(a)
}

/** Perbandingan waktu-konstan untuk string berpanjang sama. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export interface GuestClaims {
  sid: string // session id
  eid: string // event id
  exp: number // epoch detik
  typ: 'guest'
}

/** Token tamu singkat (HS256), terikat ke event dan sesi. */
export async function signGuestToken(claims: GuestClaims, secret: string): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const payload = b64url(enc.encode(JSON.stringify(claims)))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${header}.${payload}`)))
  return `${header}.${payload}.${b64url(sig)}`
}

export async function verifyGuestToken(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<GuestClaims | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [h, p, s] = parts
  let ok = false
  try {
    ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64urlDecode(s), enc.encode(`${h}.${p}`))
  } catch {
    return null
  }
  if (!ok) return null
  try {
    const c = JSON.parse(new TextDecoder().decode(b64urlDecode(p))) as GuestClaims
    if (c.typ !== 'guest' || typeof c.sid !== 'string' || typeof c.eid !== 'string') return null
    if (typeof c.exp !== 'number' || c.exp < nowSec) return null
    return c
  } catch {
    return null
  }
}
