import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { activeOptions } from '../config/defaults'
import { upgradeDemoCatalog } from '../config/catalog'
import type { PublicEventConfig } from '../config/types'
import { BackendError } from '../backend/types'
import { DB_NAME, getBackend, IS_DEMO } from '../lib/env'
import type { TakeChoice } from '../lib/take'
import { openQueueDb, requestPersistence, type PBDatabase, type SessionRecord } from '../queue/db'
import { ArchiveQueue, type QueueSnapshot } from '../queue/engine'
import { COPY } from './copy'
import { CameraScreen, DoneScreen, LandingScreen, NoticeScreen, PreviewScreen, StyleScreen, type FinalResult } from './screens'

type Screen = 'loading' | 'landing' | 'notice' | 'style' | 'camera' | 'preview' | 'done' | 'fatal'

export default function GuestApp() {
  const backend = getBackend()
  const [screen, setScreen] = useState<Screen>('loading')
  const [cfg, setCfg] = useState<PublicEventConfig | null>(null)
  const [db, setDb] = useState<PBDatabase | null>(null)
  const [queue, setQueue] = useState<ArchiveQueue | null>(null)
  const [session, setSession] = useState<SessionRecord | null>(null)
  const [snap, setSnap] = useState<QueueSnapshot | null>(null)
  const [choice, setChoice] = useState<TakeChoice | null>(null)
  const [final, setFinal] = useState<FinalResult | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  const [fatal, setFatal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const queueRef = useRef<ArchiveQueue | null>(null)

  // ---------- inisialisasi & pemulihan sesi ----------
  useEffect(() => {
    let unsub: (() => void) | undefined
    ;(async () => {
      let database: PBDatabase
      try {
        database = await openQueueDb(DB_NAME)
      } catch {
        setFatal(COPY.localFail)
        setScreen('fatal')
        return
      }
      void requestPersistence()
      const q = new ArchiveQueue(database, backend)
      queueRef.current = q
      setDb(database)
      setQueue(q)
      unsub = q.subscribe(setSnap)

      let s = await database.get('session', 'current')
      let config: PublicEventConfig
      if (s && s.expiresAt > Date.now()) {
        if (IS_DEMO) {
          const upgraded = upgradeDemoCatalog(s.configSnapshot)
          if (upgraded !== s.configSnapshot) {
            s = { ...s, configSnapshot: upgraded }
            await database.put('session', s)
          }
        }
        config = s.configSnapshot // sesi berjalan memakai snapshot konfigurasi
        setSession(s)
      } else {
        try {
          config = await backend.getConfig()
        } catch {
          setFatal('Halaman acara belum bisa dimuat. Periksa koneksi lalu muat ulang.')
          setScreen('fatal')
          return
        }
      }
      setCfg(config)
      await q.resume()

      // Pulihkan preview hasil terakhir yang belum dipilih.
      if (s && s.expiresAt > Date.now()) {
        const takes = (await database.getAllFromIndex('takes', 'bySession', s.sessionId)).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        )
        const last = takes[0]
        if (last?.state === 'complete' && last.finalAssetId && !(await database.get('selections', last.finalAssetId))) {
          const a = await database.get('assets', last.finalAssetId)
          if (a?.blob) {
            setFinal({ assetId: a.assetId, blob: a.blob, kind: a.kind, takeId: a.takeId, width: a.width, height: a.height })
            const t = config.templates.find((x) => x.id === last.templateId)
            const p = config.palettes.find((x) => x.id === last.paletteId)
            if (t && p) setChoice({ template: t, filterId: last.filterId, palette: p })
            setScreen('preview')
            return
          }
        }
        setScreen('landing')
        return
      }
      setScreen('landing')
    })()

    const on = () => {
      setOnline(true)
      void queueRef.current?.resume()
    }
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    const vis = () => document.visibilityState === 'visible' && queueRef.current?.resume()
    document.addEventListener('visibilitychange', vis)
    return () => {
      unsub?.()
      queueRef.current?.stop()
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [backend])

  // Peringatkan bila menutup halaman saat antrean belum kosong.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (snap && snap.pendingCount > 0) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [snap])

  const accept = useCallback(async () => {
    if (!cfg || !db) return
    setBusy(true)
    setNotice(null)
    try {
      const info = await backend.createSession(cfg.consentVersion)
      const rec: SessionRecord = {
        key: 'current',
        sessionId: info.sessionId,
        token: info.token,
        tokenExpiresAt: info.tokenExpiresAt,
        recoverySecret: info.recoverySecret,
        expiresAt: info.expiresAt,
        configSnapshot: info.config,
        consentAt: new Date().toISOString(),
        consentVersion: cfg.consentVersion,
        backend: backend.mode,
      }
      try {
        await db.put('session', rec)
      } catch {
        setNotice(COPY.localFail)
        return
      }
      setSession(rec)
      setCfg(info.config)
      setScreen('style')
    } catch (e) {
      if (e instanceof BackendError && e.code === 'EVENT_CLOSED') setNotice(COPY.closed)
      else setNotice('Belum bisa memulai sesi. Periksa koneksi, lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }, [backend, cfg, db])

  const opts = useMemo(() => (cfg ? activeOptions(cfg) : null), [cfg])

  if (screen === 'fatal') return <Shell><div className="card center"><p>{fatal}</p></div></Shell>
  if (screen === 'loading' || !cfg || !opts) return <Shell><div className="loading">Memuat…</div></Shell>

  const banner = session && snap ? <QueueBanner snap={snap} online={online} onRetry={() => queue?.retryAll()} /> : null

  return (
    <Shell demo={IS_DEMO}>
      {banner}
      {screen === 'landing' && (
        <LandingScreen
          cfg={cfg}
          closed={cfg.status !== 'open' && !session}
          onStart={() => setScreen(session ? 'style' : 'notice')}
        />
      )}
      {screen === 'notice' && <NoticeScreen busy={busy} error={notice} onAccept={accept} onBack={() => setScreen('landing')} />}
      {screen === 'style' && (
        <StyleScreen
          cfg={cfg}
          initial={choice}
          onNext={(c) => {
            setChoice(c)
            setScreen('camera')
          }}
        />
      )}
      {screen === 'camera' && db && queue && session && choice && (
        <CameraScreen
          db={db}
          queue={queue}
          session={session}
          choice={choice}
          testCamera={IS_DEMO}
          onCancel={() => setScreen('style')}
          onDone={(f) => {
            setFinal(f)
            setScreen('preview')
          }}
        />
      )}
      {screen === 'preview' && final && queue && snap && (
        <PreviewScreen
          final={final}
          snap={snap}
          queue={queue}
          onRetake={() => setScreen('camera')}
          onRestyle={() => setScreen('style')}
          onSelected={() => setScreen('done')}
        />
      )}
      {screen === 'done' && final && snap && queue && (
        <DoneScreen final={final} snap={snap} queue={queue} onAgain={() => setScreen('style')} />
      )}
    </Shell>
  )
}

function Shell({ children, demo }: { children: React.ReactNode; demo?: boolean }) {
  return (
    <div className="app">
      {demo && <div className="demo-badge" role="status">{COPY.demo}</div>}
      <main>{children}</main>
    </div>
  )
}

function QueueBanner({ snap, online, onRetry }: { snap: QueueSnapshot; online: boolean; onRetry: () => void }) {
  if (!online)
    return (
      <div className="banner warn" role="status">
        <span aria-hidden>⚠︎</span> {COPY.offline}
        {snap.pendingCount > 0 && <div className="small">{COPY.pending(snap.pendingCount)}</div>}
      </div>
    )
  if (snap.needsAction)
    return (
      <div className="banner warn" role="alert">
        <span aria-hidden>⚠︎</span> {COPY.needsAction}
        <div className="small">{COPY.pending(snap.pendingCount)}</div>
        <button className="btn small-btn" onClick={onRetry}>Coba kirim lagi</button>
      </div>
    )
  if (snap.pendingCount > 0)
    return (
      <div className="banner" role="status">
        <span className="spinner" aria-hidden /> {COPY.pending(snap.pendingCount)}
      </div>
    )
  return null
}
