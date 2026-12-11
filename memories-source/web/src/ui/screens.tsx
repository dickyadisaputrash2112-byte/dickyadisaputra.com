import { useEffect, useMemo, useRef, useState } from 'react'
import { activeOptions } from '../config/defaults'
import type { FilterId, PublicEventConfig } from '../config/types'
import { useCamera } from '../lib/camera'
import { IS_DEMO, isInAppBrowser, isIOS } from '../lib/env'
import { resolveTakeChoice, TakeController, type TakeChoice } from '../lib/take'
import type { AssetKind, PBDatabase, SessionRecord } from '../queue/db'
import { LocalPersistError, type ArchiveQueue, type QueueSnapshot } from '../queue/engine'
import { captureSourceFrame, ensureFonts } from '../render/compose'
import { sampleImage } from '../render/sample'
import { cameraErrorText, COPY } from './copy'

export interface FinalResult {
  assetId: string
  blob: Blob
  kind: AssetKind
  takeId: string
  width: number
  height: number
}

// ---------------- Landing ----------------

export function LandingScreen({ cfg, closed, onStart }: { cfg: PublicEventConfig; closed: boolean; onStart: () => void }) {
  const o = activeOptions(cfg)
  const t = o.templates.find((x) => x.id === cfg.defaults.templateId) ?? o.templates[0]
  const p = o.palettes.find((x) => x.id === cfg.defaults.paletteId) ?? o.palettes[0]
  const f = (o.filters.find((x) => x.id === cfg.defaults.filterId) ?? o.filters[0])?.id ?? 'natural'
  const [img, setImg] = useState<string | null>(null)
  useEffect(() => {
    if (!t || !p) return
    ensureFonts().then(() => setImg(sampleImage(t, f, p, cfg.identity)))
  }, [t, p, f, cfg.identity])
  return (
    <section className="screen landing">
      <p className="eyebrow">Memories</p>
      <h1 className="names">{cfg.identity.coupleNames}</h1>
      <p className="date">{cfg.identity.dateLabel}</p>
      {img && <img className="sample" src={img} alt="Contoh hasil foto" />}
      {closed ? (
        <p className="card center">{COPY.closed}</p>
      ) : (
        <button className="btn primary big" onClick={onStart}>Mulai foto</button>
      )}
      {isInAppBrowser() && <p className="hint">{COPY.inApp}</p>}
    </section>
  )
}

// ---------------- Pemberitahuan ----------------

export function NoticeScreen({ busy, error, onAccept, onBack }: { busy: boolean; error: string | null; onAccept: () => void; onBack: () => void }) {
  return (
    <section className="screen notice">
      <h2>Sebelum mulai</h2>
      <div className="card">
        <p className="lead">{IS_DEMO ? 'Semua jepretan, termasuk yang kamu ulang, disimpan di perangkat ini. Google Drive belum dihubungkan.' : COPY.consent}</p>
        <ul className="plain">
          <li>{IS_DEMO ? 'Foto tidak dibagikan dan belum masuk ke album pengantin.' : 'Foto hanya bisa dilihat pengantin, tidak dipajang di galeri publik.'}</li>
          <li>Kamu bisa mengunduh hasil pilihanmu sendiri.</li>
          <li>Tidak perlu akun, nama, email, atau nomor HP.</li>
        </ul>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy} onClick={onAccept}>
        {busy ? 'Menyiapkan…' : 'Saya mengerti, lanjut foto'}
      </button>
      <button className="btn ghost" onClick={onBack}>Kembali</button>
    </section>
  )
}

// ---------------- Pilih gaya ----------------

export function StyleScreen({ cfg, initial, onNext }: { cfg: PublicEventConfig; initial: TakeChoice | null; onNext: (c: TakeChoice) => void }) {
  const o = activeOptions(cfg)
  const startingChoice = resolveTakeChoice(cfg, initial)
  const [templateId, setTemplateId] = useState(startingChoice.template.id)
  const [filterId, setFilterId] = useState<FilterId>(startingChoice.filterId)
  const [paletteId, setPaletteId] = useState(startingChoice.palette.id)
  const template = o.templates.find((t) => t.id === templateId) ?? o.templates[0]
  const palette = o.palettes.find((p) => p.id === paletteId) ?? o.palettes[0]
  const [img, setImg] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    ensureFonts().then(() => live && setImg(sampleImage(template, filterId, palette, cfg.identity)))
    return () => {
      live = false
    }
  }, [template, filterId, palette, cfg.identity])

  return (
    <section className="screen style">
      <h2>Pilih tampilan</h2>
      <p className="hint center">{cfg.identity.coupleNames} · {cfg.identity.dateLabel}</p>
      <div className="style-grid">
        <div className="sample-wrap">{img && <img className={`sample ${template.layout.height / template.layout.width > 1.65 ? 'tall' : ''}`} src={img} alt={`Contoh ${template.label}`} />}</div>
        <div className="choices">
          <fieldset>
            <legend>Gaya foto</legend>
            <div className="seg template-options">
              {o.templates.map((t) => (
                <button key={t.id} className={`chip ${t.id === templateId ? 'on' : ''}`} aria-pressed={t.id === templateId} onClick={() => setTemplateId(t.id)}>
                  <strong>{t.label}</strong>
                  <span>{t.shots === 1 ? '1 foto' : `${t.shots} foto`}</span>
                  <span className="template-description">{t.description}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Filter</legend>
            <div className="seg">
              {o.filters.map((f) => (
                <button key={f.id} className={`chip ${f.id === filterId ? 'on' : ''}`} aria-pressed={f.id === filterId} onClick={() => setFilterId(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
            <p className="hint filter-description">{o.filters.find((f) => f.id === filterId)?.description}</p>
          </fieldset>
          {o.palettes.length > 1 && (
            <fieldset>
              <legend>Warna bingkai</legend>
              <div className="swatches">
                {o.palettes.map((p) => (
                  <button
                    key={p.id}
                    className={`swatch ${p.id === paletteId ? 'on' : ''}`}
                    aria-pressed={p.id === paletteId}
                    aria-label={p.label}
                    onClick={() => setPaletteId(p.id)}
                  >
                    <span style={{ background: p.frame }} />
                    <small>{p.label}</small>
                  </button>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      </div>
      <button className="btn primary big" onClick={() => onNext({ template, filterId, palette })}>Buka kamera</button>
    </section>
  )
}

// ---------------- Kamera ----------------

type Phase = 'idle' | 'countdown' | 'processing' | 'between' | 'error'

export function CameraScreen(props: {
  db: PBDatabase
  queue: ArchiveQueue
  session: SessionRecord
  choice: TakeChoice
  testCamera: boolean
  onCancel: () => void
  onDone: (f: FinalResult) => void
}) {
  const { db, queue, session, choice, onCancel, onDone } = props
  const [useTest, setUseTest] = useState(false)
  const cam = useCamera(useTest)
  const cfg = session.configSnapshot
  const tpl = choice.template
  const slot = tpl.layout.slots[0]
  const [phase, setPhase] = useState<Phase>('idle')
  const [count, setCount] = useState(0)
  const [shot, setShot] = useState(0)
  const [thumbs, setThumbs] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const abort = useRef(false)
  const ctrl = useRef<TakeController | null>(null)

  useEffect(() => {
    void cam.start('user')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useTest])

  const thumbsRef = useRef<string[]>([])
  useEffect(() => {
    thumbsRef.current = thumbs
  }, [thumbs])
  useEffect(() => () => thumbsRef.current.forEach((u) => URL.revokeObjectURL(u)), [])

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  async function countdown(sec: number) {
    for (let s = sec; s > 0; s--) {
      if (abort.current) return
      setCount(s)
      await wait(1000)
    }
    setCount(0)
  }

  async function runSequence() {
    abort.current = false
    setErr(null)
    await ensureFonts()
    const c = await TakeController.start(db, queue, session, choice)
    ctrl.current = c
    try {
      for (let i = 0; i < tpl.shots; i++) {
        setShot(i + 1)
        setPhase('countdown')
        await countdown(cfg.timerSeconds)
        if (abort.current) break
        const v = cam.videoRef.current
        if (!v) throw new Error('EMPTY_FRAME')
        let src: HTMLCanvasElement
        try {
          src = captureSourceFrame(v, { w: slot.w, h: slot.h }, cam.mirror)
        } catch {
          // Shutter kosong tidak dianggap berhasil; ulangi slot ini.
          setErr('Kamera belum siap. Coba lagi.')
          i--
          await wait(800)
          if (abort.current) break
          continue
        }
        setFlash(true)
        setTimeout(() => setFlash(false), 180)
        setPhase('processing')
        const r = await c.recordShot(src)
        if (!c.isSingle) setThumbs((t) => [...t, URL.createObjectURL(r.blob)])
        if (c.isSingle) {
          onDone({ assetId: r.asset.assetId, blob: r.blob, kind: r.asset.kind, takeId: r.asset.takeId, width: r.asset.width, height: r.asset.height })
          return
        }
        if (i < tpl.shots - 1) {
          setPhase('between')
          await wait(cfg.betweenShotsSeconds * 1000)
        }
      }
      if (abort.current) {
        await c.cancel() // jepretan yang selesai tetap di antrean
        setPhase('idle')
        return
      }
      setPhase('processing')
      const comp = await c.compose()
      onDone({ assetId: comp.asset.assetId, blob: comp.blob, kind: comp.asset.kind, takeId: comp.asset.takeId, width: comp.asset.width, height: comp.asset.height })
    } catch (e) {
      setPhase('error')
      setErr(e instanceof LocalPersistError ? COPY.localFail : 'Terjadi kendala saat memproses foto. Coba lagi.')
      await c.cancel().catch(() => undefined)
    }
  }

  async function start() {
    // Hanya satu rangkaian pengambilan aktif per perangkat (lintas tab bila didukung).
    const locks = (navigator as Navigator & { locks?: LockManager }).locks
    if (locks?.request) {
      await locks.request('pb-capture', { ifAvailable: true }, async (lock) => {
        if (!lock) {
          setErr('Pengambilan foto sedang berjalan di tab lain.')
          return
        }
        await runSequence()
      })
    } else await runSequence()
  }

  const capturing = phase === 'countdown' || phase === 'processing' || phase === 'between'

  return (
    <section className="screen camera">
      <div className="cam-head">
        <span>{tpl.label}{tpl.shots > 1 && shot > 0 ? ` · Foto ${shot} dari ${tpl.shots}` : ''}</span>
      </div>
      <div className="viewfinder" style={{ aspectRatio: `${slot.w} / ${slot.h}` }}>
        <video ref={cam.videoRef} playsInline muted autoPlay className={cam.mirror ? 'mirror' : ''} />
        {count > 0 && <div className="count" aria-live="assertive">{count}</div>}
        {phase === 'between' && <div className="overlay-msg">Siap untuk foto {shot + 1} dari {tpl.shots}</div>}
        {phase === 'processing' && <div className="overlay-msg">Memproses…</div>}
        {flash && <div className="flash" />}
        {!cam.ready && !cam.error && <div className="overlay-msg">Membuka kamera…</div>}
      </div>
      {thumbs.length > 0 && (
        <div className="thumbs">
          {thumbs.map((u, i) => <img key={u} src={u} alt={`Jepretan ${i + 1}`} />)}
        </div>
      )}
      {cam.error && (
        <div className="card error-card" role="alert">
          <p>{cameraErrorText(cam.error)}</p>
          {isInAppBrowser() && <p className="small">{COPY.inApp}</p>}
          <button className="btn" onClick={() => cam.start(cam.facing)}>Coba lagi</button>
          {props.testCamera && !useTest && (
            <button className="btn ghost" onClick={() => setUseTest(true)}>Pakai kamera contoh</button>
          )}
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="cam-actions">
        {!capturing ? (
          <>
            <button className="btn ghost" onClick={onCancel}>Kembali</button>
            <button className="shutter" aria-label="Ambil foto" disabled={!cam.ready || phase === 'error' && err === COPY.localFail} onClick={start}>
              <span />
            </button>
            {cam.canSwitch ? (
              <button className="btn ghost" onClick={() => cam.switchCamera()}>Ganti kamera</button>
            ) : (
              <span className="spacer" />
            )}
          </>
        ) : (
          <button className="btn ghost wide" onClick={() => (abort.current = true)} disabled={phase === 'processing'}>
            Batalkan rangkaian
          </button>
        )}
      </div>
      <p className="hint center">Timer {cfg.timerSeconds} detik. Semua jepretan langsung diarsipkan privat.</p>
      {props.testCamera && !useTest && cam.ready && (
        <button className="btn link" onClick={() => setUseTest(true)}>Pakai kamera contoh</button>
      )}
    </section>
  )
}

// ---------------- Preview ----------------

function useObjectUrl(blob: Blob) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return url
}

function fileName(f: FinalResult) {
  return `photobooth_${f.takeId.slice(0, 8)}_${f.assetId.slice(0, 8)}.jpg`
}

export function DownloadButtons({ final }: { final: FinalResult }) {
  const [msg, setMsg] = useState<string | null>(null)
  const file = useMemo(() => new File([final.blob], fileName(final), { type: 'image/jpeg' }), [final])
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  const download = () => {
    const url = URL.createObjectURL(final.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName(final)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
    if (isIOS()) setMsg('Jika tidak tersimpan otomatis, tekan lama gambar lalu pilih “Simpan ke Foto”.')
  }
  const share = async () => {
    try {
      await navigator.share({ files: [file] })
    } catch {
      /* dibatalkan */
    }
  }
  return (
    <>
      <div className="row">
        <button className="btn" onClick={download}>Unduh JPG</button>
        {canShare && <button className="btn" onClick={share}>{isIOS() ? 'Simpan / Bagikan' : 'Bagikan'}</button>}
      </div>
      {msg && <p className="hint">{msg}</p>}
    </>
  )
}

export function PreviewScreen(props: {
  final: FinalResult
  snap: QueueSnapshot
  queue: ArchiveQueue
  configUpdated?: boolean
  onRetake: () => void
  onRestyle: () => void
  onSelected: () => void
}) {
  const { final, snap, queue } = props
  // Preview = <img> dari Blob final yang sama dengan unduhan dan unggahan.
  const url = useObjectUrl(final.blob)
  const [busy, setBusy] = useState(false)
  // Ref (bukan state) agar ketukan ganda sinkron tetap hanya diproses sekali.
  const once = useRef(false)
  const a = snap.assets.find((x) => x.assetId === final.assetId)
  const select = async () => {
    if (once.current) return
    once.current = true
    setBusy(true)
    try {
      await queue.select(final.assetId)
      props.onSelected()
    } catch {
      once.current = false
      setBusy(false)
    }
  }
  return (
    <section className="screen preview">
      <img className={`result ${final.height / final.width > 1.65 ? 'tall' : ''} ${final.width > final.height ? 'landscape' : ''}`} src={url} alt="Hasil foto final" />
      <p className="status-line" role="status">
        {a?.status === 'saved' ? (IS_DEMO ? 'Hasil foto tersimpan di perangkat ini.' : '✓ Arsip hasil ini sudah diterima.') : COPY.queued}
      </p>
      {props.configUpdated && <p className="hint center">Nama atau pengaturan acara sudah diperbarui. Pilih Foto ulang untuk memakai pengaturan terbaru.</p>}
      <button className="btn primary big" disabled={busy} onClick={select}>Simpan &amp; kirim ke pengantin</button>
      <DownloadButtons final={final} />
      <div className="row">
        <button className="btn ghost" onClick={props.onRetake}>Foto ulang</button>
        <button className="btn ghost" onClick={props.onRestyle}>Ganti gaya</button>
      </div>
      <p className="hint center">Foto ulang tidak menghapus foto sebelumnya; semuanya tetap diarsipkan untuk pengantin.</p>
    </section>
  )
}

// ---------------- Selesai ----------------

export function DoneScreen({ final, snap, queue, onAgain }: { final: FinalResult; snap: QueueSnapshot; queue: ArchiveQueue; onAgain: () => void }) {
  const sel = snap.selections.find((s) => s.assetId === final.assetId)
  const confirmed = sel?.status === 'confirmed'
  const others = snap.assets.filter((x) => x.status !== 'saved' && x.assetId !== final.assetId).length
  const url = useObjectUrl(final.blob)
  return (
    <section className="screen done">
      <img className={`result small ${final.height / final.width > 1.65 ? 'tall' : ''}`} src={url} alt="Hasil pilihanmu" />
      {confirmed ? (
        <h2 className="ok">{IS_DEMO ? 'Hasil foto siap diunduh' : `✓ ${COPY.success}`}</h2>
      ) : (
        <h2>Sedang mengirim…</h2>
      )}
      {!confirmed && <p className="status-line">{COPY.queued}</p>}
      {IS_DEMO && <p className="hint center">Google Drive belum aktif. Foto ini masih disimpan di perangkatmu.</p>}
      {others > 0 && <p className="status-line">{COPY.pending(others)}</p>}
      {(snap.needsAction || (!confirmed && snap.pendingCount === 0)) && (
        <button className="btn" onClick={() => queue.retryAll()}>Coba kirim lagi</button>
      )}
      <DownloadButtons final={final} />
      <button className="btn primary big" onClick={onAgain}>Foto lagi</button>
    </section>
  )
}
