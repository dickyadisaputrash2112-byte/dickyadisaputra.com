// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEMO_CONFIG_KEY, readDemoConfig, writeDemoConfig } from '../../src/backend/demoBackend'
import { DEFAULT_CONFIG } from '../../src/config/defaults'
import type { PublicEventConfig } from '../../src/config/types'
import { resolveTakeChoice, type TakeChoice } from '../../src/lib/take'
import { DB_NAME, getBackend } from '../../src/lib/env'
import { openQueueDb, type PBDatabase, type SessionRecord } from '../../src/queue/db'
import GuestApp from '../../src/ui/GuestApp'
import type { FinalResult } from '../../src/ui/screens'

vi.mock('../../src/lib/env', async () => {
  const { DemoBackend } = await import('../../src/backend/demoBackend')
  const backend = new DemoBackend({ dbName: 'admin-sync-archive', latencyMs: 0 })
  return { IS_DEMO: true, DB_NAME: 'admin-sync-guest', getBackend: () => backend }
})

// Isolasi kamera/canvas; alur GuestApp, penyimpanan admin, sesi, dan antrean tetap asli.
vi.mock('../../src/ui/screens', async () => {
  const { createElement: h } = await import('react')
  const identity = (cfg: PublicEventConfig) => h('h1', null, `${cfg.identity.coupleNames} | ${cfg.identity.dateLabel}`)
  return {
    LandingScreen: ({ cfg, onStart }: { cfg: PublicEventConfig; onStart: () => void }) =>
      h('div', null, identity(cfg), h('button', { onClick: onStart }, 'Mulai')),
    NoticeScreen: () => h('p', null, 'Notice'),
    StyleScreen: ({ cfg, onNext }: { cfg: PublicEventConfig; onNext: (c: TakeChoice) => void }) =>
      h('div', null, identity(cfg), h('button', { onClick: () => onNext(resolveTakeChoice(cfg, null)) }, 'Kamera')),
    CameraScreen: ({ session, choice, onCancel }: { session: SessionRecord; choice: TakeChoice; onCancel: () => void }) =>
      h('div', null, identity(session.configSnapshot), h('p', null, `Warna ${choice.palette.frame}`), h('button', { onClick: onCancel }, 'Batal')),
    PreviewScreen: ({ final, configUpdated, onRestyle }: { final: FinalResult; configUpdated: boolean; onRestyle: () => void }) =>
      h('div', null, h('p', null, `Hasil ${final.assetId} ${configUpdated ? 'pengaturan baru' : ''}`), h('button', { onClick: onRestyle }, 'Ganti gaya')),
    DoneScreen: () => h('p', null, 'Done'),
  }
})

let db: PBDatabase
let root: Root
let container: HTMLDivElement
let original: SessionRecord
const latest = (version = 2) => ({
  ...structuredClone(DEFAULT_CONFIG), configVersion: version,
  identity: { ...DEFAULT_CONFIG.identity, coupleNames: `Nama Baru ${version}`, eventDate: '2027-01-17', dateLabel: '17 . 01 . 2027' },
})
const settle = async (action?: () => void) => {
  await act(async () => { action?.(); await new Promise((r) => setTimeout(r, 25)) })
}
const click = async (label: string) => {
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(button).toBeTruthy()
  await settle(() => button!.click())
}
const mount = async () => {
  await act(async () => root.render(createElement(GuestApp)))
  await vi.waitFor(async () => {
    await settle()
    expect(container.textContent).not.toBe('Memuat…')
  })
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  db = await openQueueDb(DB_NAME)
  for (const store of ['assets', 'takes', 'selections', 'session'] as const) await db.clear(store)
  const info = await getBackend().createSession(DEFAULT_CONFIG.consentVersion)
  original = {
    key: 'current', sessionId: info.sessionId, token: info.token, tokenExpiresAt: info.tokenExpiresAt,
    recoverySecret: info.recoverySecret, expiresAt: info.expiresAt, configSnapshot: info.config,
    consentAt: new Date().toISOString(), consentVersion: DEFAULT_CONFIG.consentVersion, backend: 'demo',
  }
  await db.put('session', original)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  db.close()
})

describe('pengaturan admin pada sesi foto yang sudah ada', () => {
  it('memakai nama dan tanggal terbaru saat halaman dibuka lagi, tanpa mengganti sesi', async () => {
    writeDemoConfig(latest())
    await mount()
    expect(container.querySelector('h1')?.textContent).toBe('Nama Baru 2 | 17 . 01 . 2027')
    await click('Mulai')
    await click('Kamera')
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 2')
    expect((await db.get('session', 'current'))?.sessionId).toBe(original.sessionId)
  })

  it('membaca simpanan dari tab admin lain dan saat tab mendapat fokus kembali', async () => {
    await mount()
    await settle(() => {
      localStorage.setItem(DEMO_CONFIG_KEY, JSON.stringify(latest()))
      window.dispatchEvent(new StorageEvent('storage', { key: DEMO_CONFIG_KEY }))
    })
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 2')
    await settle(() => {
      localStorage.setItem(DEMO_CONFIG_KEY, JSON.stringify(latest(3)))
      window.dispatchEvent(new Event('focus'))
    })
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 3')
  })

  it('menuntaskan konfigurasi rangkaian kamera lalu memakai identitas dan palet baru untuk rangkaian berikutnya', async () => {
    await mount()
    await click('Mulai')
    await click('Kamera')
    const edited = latest()
    edited.lockedPaletteId = 'navy'
    edited.palettes.find((p) => p.id === 'navy')!.frame = '#112233'
    await settle(() => writeDemoConfig(edited))
    expect(container.querySelector('h1')?.textContent).toContain('Nama & Pasangan')
    await click('Batal')
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 2')
    await click('Kamera')
    expect(container.textContent).toContain('Warna #112233')
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 2')
  })

  it('memulihkan JPG lama tanpa mengubah byte, hash, metadata, atau penanda pilihannya', async () => {
    const blob = new Blob(['JPG asli'], { type: 'image/jpeg' })
    const asset = {
      assetId: 'old-jpg', sessionId: original.sessionId, takeId: 'old-take', kind: 'single_final' as const,
      shotIndex: 0, sourceAssetIds: [], templateId: 'guest-portrait', filterId: 'natural' as const, paletteId: 'ivory',
      renderVersion: 'r2', grainSeed: 77, width: 1080, height: 1350, byteSize: blob.size, sha256: 'original-hash',
      configVersion: 1, createdAt: new Date().toISOString(), blob, status: 'saved' as const,
      attempts: 0, roundAttempts: 0, nextAttemptAt: 0, lastError: null, savedAt: new Date().toISOString(),
    }
    await db.put('assets', asset)
    await db.put('takes', { takeId: asset.takeId, sessionId: original.sessionId, templateId: asset.templateId,
      filterId: asset.filterId, paletteId: asset.paletteId, createdAt: asset.createdAt,
      shotAssetIds: [asset.assetId], finalAssetId: asset.assetId, state: 'complete' })
    const stored = await db.get('assets', asset.assetId)
    writeDemoConfig(latest())
    await mount()
    expect(container.textContent).toContain('Hasil old-jpg pengaturan baru')
    expect(await db.get('assets', asset.assetId)).toEqual(stored)
    expect(await db.getAll('selections')).toEqual([])
    await click('Ganti gaya')
    expect(container.querySelector('h1')?.textContent).toContain('Nama Baru 2')
    expect(await db.get('assets', asset.assetId)).toEqual(stored)
  })

  it('menghapus label placeholder lama dan mempertahankan teks tanggal khusus', () => {
    const config = latest()
    config.identity.dateLabel = 'DEMO · TANGGAL ACARA'
    writeDemoConfig(config)
    expect(readDemoConfig().identity.dateLabel).toBe('TANGGAL ACARA')
    config.identity.dateLabel = 'Ahad, 17 Januari 2027'
    writeDemoConfig(config)
    expect(readDemoConfig().identity.dateLabel).toBe('Ahad, 17 Januari 2027')
    expect(readDemoConfig().identity.coupleNames).toBe('Nama Baru 2')
  })
})
