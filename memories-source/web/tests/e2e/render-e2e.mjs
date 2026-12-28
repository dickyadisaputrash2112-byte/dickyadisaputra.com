// E2E di Chrome nyata (kamera palsu Chrome) terhadap build mode DEMO.
// Memverifikasi kontrak kesamaan hasil: preview, unduhan, antrean lokal, dan
// file arsip (adapter demo) memakai byte JPG yang sama.
//
// Jalankan: npm run build && (npx vite preview --port 4173 &) && npm run test:e2e
// Butuh paket `playwright` dan Chrome/Chromium.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const BASE = (process.env.E2E_BASE ?? 'http://localhost:4173/memories').replace(/\/$/, '')
const OUT = process.env.E2E_OUT ?? 'tests/e2e/out'
mkdirSync(OUT, { recursive: true })
const sha = (b) => createHash('sha256').update(b).digest('hex')
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'LULUS' : 'GAGAL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

function jpegInfo(buf) {
  const magic = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  let i = 2
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue }
    const m = buf[i + 1]
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m))
      return { magic, width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
    i += 2 + buf.readUInt16BE(i + 2)
  }
  return { magic }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
})
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true })
await ctx.grantPermissions(['camera'], { origin: new URL(BASE).origin })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

async function dumpDbs() {
  return page.evaluate(async () => {
    const open = (n) => new Promise((res, rej) => { const r = indexedDB.open(n); r.onsuccess = () => res(r.result); r.onerror = rej })
    const all = (db, s) => new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result) })
    const hex = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const q = await open('photobooth-demo')
    const assets = await all(q, 'assets')
    const sels = await all(q, 'selections')
    const d = await open('photobooth-demo-drive')
    const files = await all(d, 'files')
    return {
      assets: await Promise.all(assets.map(async (a) => ({ id: a.assetId, kind: a.kind, status: a.status, sha: a.sha256, blobSha: a.blob ? await hex(a.blob) : null, w: a.width, h: a.height, take: a.takeId, src: a.sourceAssetIds, filter: a.filterId, palette: a.paletteId }))),
      selections: sels.map((s) => ({ id: s.assetId, status: s.status })),
      archive: await Promise.all(files.map(async (f) => ({ id: f.assetId, saved: f.saved && f.dbCommitted, sha: f.blob ? await hex(f.blob) : null }))),
    }
  })
}

async function previewSha() {
  return page.evaluate(async () => {
    const img = document.querySelector('img.result')
    const blob = await (await fetch(img.src)).blob()
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('')
    return { src: img.src.slice(0, 5), sha: h, type: blob.type }
  })
}

async function waitSaved(n, timeout = 20000) {
  const t0 = Date.now()
  for (;;) {
    const s = await dumpDbs()
    if (s.assets.length >= n && s.assets.every((a) => a.status === 'saved')) return s
    if (Date.now() - t0 > timeout) return s
    await page.waitForTimeout(250)
  }
}

try {
  // 1. Landing → pemberitahuan → pilih gaya (A01: tanpa login)
  await page.goto(BASE)
  await page.evaluate(() => navigator.serviceWorker?.ready)
  await page.getByRole('button', { name: 'Mulai foto' }).click()
  await page.getByText('Semua jepretan, termasuk yang kamu ulang').waitFor()
  await page.screenshot({ path: `${OUT}/01-pemberitahuan.png` })
  await page.getByRole('button', { name: 'Saya mengerti, lanjut foto' }).click()
  await page.getByRole('button', { name: 'Warm' }).click()
  await page.getByRole('button', { name: 'Sage' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/02-pilih-gaya.png` })
  check('A01 kamera dapat dicapai tanpa login', true)

  // 2. The Guest Portrait
  await page.getByRole('button', { name: 'Buka kamera' }).click()
  await page.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true }))))
  await page.screenshot({ path: `${OUT}/03-kamera.png` })
  await page.getByRole('button', { name: 'Ambil foto' }).click()
  await page.locator('img.result').waitFor({ timeout: 15000 })
  await page.screenshot({ path: `${OUT}/04-preview-single.png` })
  const pv = await previewSha()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Unduh JPG' }).click()])
  const dlBuf = readFileSync(await dl.path())
  const info = jpegInfo(dlBuf)
  let s = await waitSaved(1)
  const single = s.assets.find((a) => a.kind === 'single_final')
  const arch = s.archive.find((f) => f.id === single?.id)
  check('Single: tepat 1 aset (jepretan = hasil lengkap)', s.assets.length === 1 && !!single, `aset=${s.assets.length}`)
  check('Single: JPEG asli 1080×1350', info.magic && info.width === 1080 && info.height === 1350, JSON.stringify(info))
  check('A02 preview = unduhan = antrean = arsip (SHA-256)', pv.sha === sha(dlBuf) && pv.sha === single.blobSha && pv.sha === single.sha && pv.sha === arch?.sha,
    pv.sha.slice(0, 12))
  check('Preview memakai blob: URL dari Blob final', pv.src === 'blob:' && pv.type === 'image/jpeg')
  check('A06 terarsip otomatis sebelum tombol simpan', arch?.saved === true)
  check('Filter & palet tercatat (Warm/Sage)', single.filter === 'warm' && single.palette === 'sage')

  // 3. Simpan & kirim (ketukan ganda)
  // Dua klik sinkron (ketukan ganda nyata) sebelum React sempat menonaktifkan tombol.
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('Simpan & kirim'))
    b.click()
    b.click()
  })
  await page.getByText('Hasil foto siap diunduh').waitFor({ timeout: 15000 })
  await page.screenshot({ path: `${OUT}/05-selesai.png` })
  s = await dumpDbs()
  check('A07 ketukan ganda → satu penanda pilihan, confirmed', s.selections.length === 1 && s.selections[0].status === 'confirmed')

  // 4. Happy Chaos
  await page.getByRole('button', { name: 'Foto lagi' }).click()
  await page.getByRole('button', { name: /Happy Chaos/ }).click()
  await page.getByRole('button', { name: 'Soft Film' }).click()
  await page.getByRole('button', { name: 'Buka kamera' }).click()
  await page.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true }))))
  await page.getByRole('button', { name: 'Ambil foto' }).click()
  await page.getByText(/Foto 2 dari 3/).waitFor({ timeout: 15000 })
  await page.screenshot({ path: `${OUT}/06-strip-berjalan.png` })
  await page.locator('img.result').waitFor({ timeout: 30000 })
  await page.screenshot({ path: `${OUT}/07-preview-strip.png` })
  const pv2 = await previewSha()
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Unduh JPG' }).click()])
  const dl2Buf = readFileSync(await dl2.path())
  s = await waitSaved(5)
  const comp = s.assets.find((a) => a.kind === 'composition')
  const shots = s.assets.filter((a) => a.kind === 'individual_shot' && a.take === comp?.take)
  check('A03 strip: 3 JPG jepretan + 1 JPG strip terarsip', shots.length === 3 && !!comp && s.archive.filter((f) => f.saved).length === 5)
  check('Happy Chaos: JPEG 1080×2160; jepretan 1080×810', jpegInfo(dl2Buf).width === 1080 && jpegInfo(dl2Buf).height === 2160 && shots.every((x) => x.w === 1080 && x.h === 810))
  check('Strip: komposisi merujuk 3 jepretan sumber', comp && comp.src.length === 3 && comp.src.every((id) => shots.some((x) => x.id === id)))
  check('A03 strip: preview = unduhan = arsip (SHA-256)', pv2.sha === sha(dl2Buf) && pv2.sha === s.archive.find((f) => f.id === comp.id)?.sha)

  // 5. Foto ulang: arsip lama tetap (A04)
  const before = s.assets.length
  await page.getByRole('button', { name: 'Foto ulang' }).click()
  await page.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true }))))
  // Batalkan rangkaian setelah jepretan pertama (A05 variasi)
  await page.getByRole('button', { name: 'Ambil foto' }).click()
  await page.getByText(/Siap untuk foto 2 dari 3/).waitFor({ timeout: 15000 })
  await page.getByRole('button', { name: 'Batalkan rangkaian' }).click()
  await page.waitForTimeout(3500)
  s = await waitSaved(before + 1)
  const newTakes = new Set(s.assets.map((a) => a.take))
  check('A04/A05 foto ulang + batal: arsip lama tetap, jepretan selesai tetap tersimpan, tanpa komposisi baru',
    s.assets.length === before + 1 && s.assets.filter((a) => a.kind === 'composition').length === 1 && newTakes.size === 3,
    `aset ${before} → ${s.assets.length}`)

  // 6. Offline → refresh → online (A08)
  await page.getByRole('button', { name: 'Kembali' }).click()
  await page.getByRole('button', { name: /Single Editorial/ }).click()
  await page.getByRole('button', { name: 'Buka kamera' }).click()
  await page.locator('video').evaluate((v) => new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true }))))
  await ctx.setOffline(true)
  await page.getByRole('button', { name: 'Ambil foto' }).click()
  await page.locator('img.result').waitFor({ timeout: 15000 })
  await page.getByText('Koneksi terputus').first().waitFor({ timeout: 5000 })
  await page.screenshot({ path: `${OUT}/08-offline.png` })
  const off = await dumpDbs()
  const pending = off.assets.filter((a) => a.status !== 'saved')
  check('Offline: foto aman di antrean lokal, belum saved', pending.length === 1 && !!pending[0].blobSha)
  const pendingSha = pending[0].sha
  await page.reload()
  await page.locator('img.result').waitFor({ timeout: 10000 })
  check('Refresh: preview hasil terakhir dipulihkan dari IndexedDB', (await previewSha()).sha === pendingSha)
  await ctx.setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  s = await waitSaved(off.assets.length, 30000)
  const rec = s.archive.find((f) => f.id === pending[0].id)
  check('A08 online kembali: terkirim tanpa render ulang', rec?.saved && rec.sha === pendingSha)

  check('Tidak ada error JavaScript di halaman', errors.length === 0, errors.join(' | '))

  // 7. Admin demo
  await page.goto(`${BASE}/admin`)
  await page.getByText('Pengaturan lokal.').waitFor()
  await page.setViewportSize({ width: 900, height: 1400 })
  await page.screenshot({ path: `${OUT}/09-admin.png`, fullPage: true })
} catch (e) {
  check('E2E berjalan tanpa exception', false, String(e))
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => undefined)
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} pemeriksaan lulus`)
process.exit(failed.length ? 1 : 0)
