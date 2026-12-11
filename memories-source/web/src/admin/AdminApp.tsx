import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import QRCode from 'qrcode'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { DemoBackend, DEMO_FAULT_KEY, readDemoConfig, writeDemoConfig, type DemoFault } from '../backend/demoBackend'
import type { FilterId } from '../config/types'
import { contrastRatio, isHex } from '../lib/contrast'
import { API_BASE, getBackend, IS_DEMO, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/env'
import { AdminApi, type AdminEventConfig, type AdminSummary } from './adminApi'
import { COPY } from '../ui/copy'

let sb: SupabaseClient | null = null
function supabase() {
  if (!sb) sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  return sb
}

export default function AdminApp() {
  return IS_DEMO ? <DemoAdmin /> : <RealAdmin />
}

// ---------------- Admin nyata (Supabase Auth + allowlist server) ----------------

function RealAdmin() {
  const [token, setToken] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return
    supabase().auth.getSession().then(({ data }) => setToken(data.session?.access_token ?? null))
    const { data } = supabase().auth.onAuthStateChange((_e, s) => setToken(s?.access_token ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  const api = useMemo(
    () => new AdminApi(API_BASE, async () => (await supabase().auth.getSession()).data.session?.access_token ?? null),
    [],
  )

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY)
    return <AdminShell><p className="error">VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum diisi.</p></AdminShell>

  if (!token)
    return (
      <AdminShell>
        <form
          className="card admin-login"
          onSubmit={async (e) => {
            e.preventDefault()
            setErr(null)
            const { error } = await supabase().auth.signInWithPassword({ email, password })
            if (error) setErr('Login gagal.')
          }}
        >
          <h2>Masuk admin</h2>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label>Kata sandi<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {err && <p className="error">{err}</p>}
          <button className="btn primary">Masuk</button>
        </form>
      </AdminShell>
    )

  return (
    <AdminShell onLogout={() => supabase().auth.signOut()}>
      <Dashboard
        load={() => api.getConfig()}
        save={(c) => api.saveConfig(c)}
        summary={() => api.summary()}
        drive={{
          connect: async () => {
            const { url } = await api.driveConnectUrl()
            window.location.href = url
          },
          setup: () => api.driveSetupFolders().then(() => undefined),
          test: async () => {
            const r = await api.driveTest()
            return r.ok && r.sha256Match
              ? `Tes unggah & unduh berhasil; hash identik.${r.freeBytes != null ? ` Sisa kapasitas ±${(r.freeBytes / 1e9).toFixed(1)} GB.` : ''}`
              : 'Tes gagal. Periksa koneksi Drive.'
          },
        }}
      />
    </AdminShell>
  )
}

// ---------------- Admin demo (lokal, tanpa autentikasi) ----------------

function DemoAdmin() {
  const demo = getBackend() as DemoBackend
  const [fault, setFault] = useState<DemoFault>((localStorage.getItem(DEMO_FAULT_KEY) as DemoFault) || 'none')
  return (
    <AdminShell demo>
      <div className="card warn-card">
        <strong>Pengaturan lokal.</strong> Tanpa autentikasi dan hanya tersimpan di browser ini. Foto <em>belum</em> tersimpan ke
        Drive. Kamu bisa mencoba tema, kamera, dan mengunduh JPG sekarang.
      </div>
      <section className="card">
        <h3>Koneksi Google Drive</h3>
        <p>Belum diaktifkan. Setelah kredensial Google siap, backend akan dihubungkan ke akun pemilik dan folder privat acara.</p>
        <p className="hint">Client Secret hanya dipasang di backend. Jangan masukkan secret pada nama acara, palet, atau pengaturan ini.</p>
      </section>
      <Dashboard
        load={async () => ({ ...readDemoConfig(), uploadGraceHours: 48 })}
        save={async (c) => {
          const next = { ...c, configVersion: c.configVersion + 1 }
          writeDemoConfig(next)
          return next
        }}
        summary={async () => {
          const s = await demo.summary()
          const cfg = readDemoConfig()
          return {
            registered: s.registered,
            saved: s.saved,
            pending: s.pending,
            failed: 0,
            selections: s.selections,
            sessions: 0,
            byKind: s.byKind,
            drive: { connected: false, lastTestAt: null, lastTestOk: null, lastError: 'Penyimpanan di perangkat', folderUrl: null },
            eventStatus: cfg.status,
            uploadGraceUntil: null,
          }
        }}
      />
      <section className="card">
        <h3>Simulasi gangguan</h3>
        <p className="small">Untuk meninjau perilaku antrean tanpa backend nyata.</p>
        <select
          value={fault}
          onChange={(e) => {
            const v = e.target.value as DemoFault
            setFault(v)
            localStorage.setItem(DEMO_FAULT_KEY, v)
          }}
        >
          <option value="none">Normal</option>
          <option value="offline">Jaringan putus</option>
          <option value="quota">Kuota Drive penuh</option>
          <option value="db-after-drive">Drive sukses, update DB gagal sekali</option>
        </select>
      </section>
    </AdminShell>
  )
}

function AdminShell({ children, demo, onLogout }: { children: React.ReactNode; demo?: boolean; onLogout?: () => void }) {
  return (
    <div className="app admin">
      {demo && <div className="demo-badge">{COPY.localStorage}</div>}
      <header className="admin-head">
        <h1>Admin Memories</h1>
        {onLogout && <button className="btn ghost" onClick={onLogout}>Keluar</button>}
      </header>
      <main>{children}</main>
    </div>
  )
}

// ---------------- Dashboard bersama ----------------

interface DriveActions {
  connect: () => Promise<void>
  setup: () => Promise<void>
  test: () => Promise<string>
}

function Dashboard({
  load,
  save,
  summary,
  drive,
}: {
  load: () => Promise<AdminEventConfig>
  save: (c: AdminEventConfig) => Promise<AdminEventConfig>
  summary: () => Promise<AdminSummary>
  drive?: DriveActions
}) {
  const [cfg, setCfg] = useState<AdminEventConfig | null>(null)
  const [sum, setSum] = useState<AdminSummary | null>(null)
  const driveParam = new URLSearchParams(window.location.search).get('drive')
  const [msg, setMsg] = useState<string | null>(driveParam === 'connected' ? 'Google Drive terhubung. Lanjutkan dengan “Siapkan folder” lalu “Tes unggah”.' : null)
  const [err, setErr] = useState<string | null>(driveParam && driveParam !== 'connected' ? `Koneksi Drive gagal (${driveParam}).` : null)
  const [qr, setQr] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSum(await summary())
    } catch (e) {
      setErr(String((e as Error).message))
    }
  }, [summary])

  useEffect(() => {
    load().then(setCfg).catch((e) => setErr(String(e.message)))
    void refresh()
    const id = setInterval(refresh, 10_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const eventUrl = new URL(import.meta.env.BASE_URL, window.location.origin).href
  useEffect(() => {
    QRCode.toDataURL(eventUrl, { width: 1024, margin: 2, errorCorrectionLevel: 'M' }).then(setQr)
  }, [eventUrl])

  if (!cfg) return <p>{err ?? 'Memuat…'}</p>

  const set = (p: Partial<AdminEventConfig>) => setCfg({ ...cfg, ...p })
  const setId = (p: Partial<AdminEventConfig['identity']>) => set({ identity: { ...cfg.identity, ...p } })
  const badContrast = cfg.palettes.filter((p) => p.enabled && contrastRatio(p.frame, p.text) < 4.5)
  const invalidHex = cfg.palettes.some((p) => !isHex(p.frame) || !isHex(p.text) || !isHex(p.accent))

  const onSave = async () => {
    setErr(null)
    setMsg(null)
    if (invalidHex) return setErr('Kode warna harus format #RRGGBB.')
    if (!cfg.templates.some((t) => t.enabled) || !cfg.filters.some((f) => f.enabled) || !cfg.palettes.some((p) => p.enabled))
      return setErr('Minimal satu template, filter, dan warna harus aktif.')
    if (!cfg.templates.some((t) => t.enabled && t.shots === 1)) return setErr('Konsep satu foto wajib tetap aktif.')
    try {
      const next = await save(cfg)
      setCfg(next)
      setMsg(`Tersimpan sebagai versi ${next.configVersion}. ${IS_DEMO ? 'Berlaku untuk foto berikutnya di browser ini.' : 'Berlaku untuk sesi baru.'}`)
    } catch (e) {
      setErr(String((e as Error).message))
    }
  }

  return (
    <div className="dash">
      <section className="card">
        <h3>Ringkasan</h3>
        {sum ? (
          <>
            <div className="stats">
              <Stat label="Terdaftar" v={sum.registered} />
              <Stat label="Tersimpan" v={sum.saved} />
              <Stat label="Tertunda" v={sum.pending} />
              <Stat label="Gagal" v={sum.failed} />
              <Stat label="Pilihan tamu" v={sum.selections} />
            </div>
            <p className="small">
              Hanya mencakup foto yang sudah terdaftar ke server. Jepretan yang masih tersimpan offline di HP tamu belum terhitung.
            </p>
            <p className="small">
              Status acara: <strong>{sum.eventStatus === 'open' ? 'Dibuka' : 'Ditutup'}</strong>
              {sum.uploadGraceUntil && <> · masa tenggang unggah sampai {new Date(sum.uploadGraceUntil).toLocaleString('id-ID')}</>}
            </p>
          </>
        ) : (
          <p>Memuat…</p>
        )}
        <button className="btn ghost" onClick={refresh}>Muat ulang</button>
      </section>

      {drive && sum && (
        <section className="card">
          <h3>Google Drive</h3>
          <p>
            {sum.drive.connected ? '✓ Terhubung' : '✗ Belum terhubung'}
            {sum.drive.lastTestAt && (
              <> · tes terakhir {new Date(sum.drive.lastTestAt).toLocaleString('id-ID')} ({sum.drive.lastTestOk ? 'berhasil' : 'gagal'})</>
            )}
          </p>
          {sum.drive.lastError && <p className="error">{sum.drive.lastError}</p>}
          <div className="row">
            <button className="btn" onClick={() => drive.connect()}>{sum.drive.connected ? 'Hubungkan ulang' : 'Hubungkan Drive'}</button>
            <button className="btn" onClick={() => drive.setup().then(refresh).catch((e) => setErr(e.message))}>Siapkan folder</button>
            <button className="btn" onClick={() => drive.test().then(setMsg).catch((e) => setErr(e.message)).finally(refresh)}>Tes unggah</button>
            {sum.drive.folderUrl && <a className="btn ghost" href={sum.drive.folderUrl} target="_blank" rel="noreferrer">Buka folder</a>}
          </div>
        </section>
      )}

      <section className="card">
        <h3>Identitas acara</h3>
        <label>Nama pasangan<input value={cfg.identity.coupleNames} onChange={(e) => setId({ coupleNames: e.target.value })} /></label>
        <label>Tanggal acara<input type="date" value={cfg.identity.eventDate} onChange={(e) => setId({ eventDate: e.target.value, dateLabel: e.target.value.split('-').reverse().join(' . ') })} /></label>
        <label>Teks tanggal pada bingkai<input value={cfg.identity.dateLabel} onChange={(e) => setId({ dateLabel: e.target.value })} /></label>
        <label>Teks tambahan (strip)<input value={cfg.identity.caption} onChange={(e) => setId({ caption: e.target.value })} /></label>
        <label>Timezone<input value={cfg.identity.timezone} onChange={(e) => setId({ timezone: e.target.value })} /></label>
      </section>

      <section className="card">
        <h3>Acara & kamera</h3>
        <label>
          Status acara
          <select value={cfg.status} onChange={(e) => set({ status: e.target.value as 'open' | 'closed' })}>
            <option value="open">Dibuka</option>
            <option value="closed">Ditutup (tolak sesi baru)</option>
          </select>
        </label>
        <label>Masa tenggang unggah (jam)<input type="number" min={1} max={336} value={cfg.uploadGraceHours} onChange={(e) => set({ uploadGraceHours: Number(e.target.value) })} /></label>
        <label>Timer (detik)<input type="number" min={1} max={10} value={cfg.timerSeconds} onChange={(e) => set({ timerSeconds: Number(e.target.value) })} /></label>
        <label>Jeda antarfoto strip (detik)<input type="number" min={1} max={10} value={cfg.betweenShotsSeconds} onChange={(e) => set({ betweenShotsSeconds: Number(e.target.value) })} /></label>
      </section>

      <section className="card">
        <h3>Template & filter</h3>
        {cfg.templates.map((t, i) => (
          <label key={t.id} className="check">
            <input
              type="checkbox"
              checked={t.enabled}
              onChange={(e) => set({ templates: cfg.templates.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) })}
            />
            {t.label} ({t.shots} foto)
          </label>
        ))}
        <hr />
        {cfg.filters.map((f, i) => (
          <label key={f.id} className="check">
            <input
              type="checkbox"
              checked={f.enabled}
              onChange={(e) => set({ filters: cfg.filters.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) })}
            />
            {f.label}
          </label>
        ))}
        <label>
          Default gaya
          <select value={cfg.defaults.templateId} onChange={(e) => set({ defaults: { ...cfg.defaults, templateId: e.target.value } })}>
            {cfg.templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label>
          Default filter
          <select value={cfg.defaults.filterId} onChange={(e) => set({ defaults: { ...cfg.defaults, filterId: e.target.value as FilterId } })}>
            {cfg.filters.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
      </section>

      <section className="card">
        <h3>Palet warna</h3>
        <table className="pal">
          <thead>
            <tr><th>Aktif</th><th>Nama</th><th>Bingkai</th><th>Teks</th><th>Kontras</th></tr>
          </thead>
          <tbody>
            {cfg.palettes.map((p, i) => {
              const upd = (q: Partial<typeof p>) => set({ palettes: cfg.palettes.map((x, j) => (j === i ? { ...x, ...q } : x)) })
              const ratio = isHex(p.frame) && isHex(p.text) ? contrastRatio(p.frame, p.text) : 0
              return (
                <tr key={p.id}>
                  <td><input type="checkbox" checked={p.enabled} onChange={(e) => upd({ enabled: e.target.checked })} aria-label={`Aktifkan ${p.label}`} /></td>
                  <td><input value={p.label} onChange={(e) => upd({ label: e.target.value })} /></td>
                  <td><input type="color" value={isHex(p.frame) ? p.frame : '#000000'} onChange={(e) => upd({ frame: e.target.value.toUpperCase() })} /> <code>{p.frame}</code></td>
                  <td><input type="color" value={isHex(p.text) ? p.text : '#000000'} onChange={(e) => upd({ text: e.target.value.toUpperCase() })} /></td>
                  <td className={ratio < 4.5 ? 'error' : ''}>{ratio.toFixed(1)}{ratio < 4.5 ? ' ⚠︎' : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {badContrast.length > 0 && <p className="error">Kontras teks kurang dari 4.5 pada: {badContrast.map((p) => p.label).join(', ')}.</p>}
        <label>
          Default warna
          <select value={cfg.defaults.paletteId} onChange={(e) => set({ defaults: { ...cfg.defaults, paletteId: e.target.value } })}>
            {cfg.palettes.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label>
          Kunci satu tema
          <select value={cfg.lockedPaletteId ?? ''} onChange={(e) => set({ lockedPaletteId: e.target.value || null })}>
            <option value="">Tidak dikunci (tamu memilih)</option>
            {cfg.palettes.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </section>

      <div className="save-bar">
        {err && <p className="error" role="alert">{err}</p>}
        {msg && <p className="ok" role="status">{msg}</p>}
        <button className="btn primary big" onClick={onSave}>Simpan konfigurasi (versi baru)</button>
        <a className="btn ghost" href={eventUrl} target="_blank" rel="noreferrer">Buka halaman foto</a>
      </div>

      <section className="card">
        <h3>QR acara</h3>
        <p className="small">Mengarah ke <code>{eventUrl}</code>. Uji cetakan QR di Wi-Fi venue dan jaringan seluler.</p>
        {qr && <img src={qr} alt="QR acara" className="qr" />}
        <div className="row">
          {qr && <a className="btn" href={qr} download="qr-memories.png">Unduh PNG</a>}
          <button
            className="btn"
            onClick={async () => {
              const svg = await QRCode.toString(eventUrl, { type: 'svg', margin: 2 })
              const a = document.createElement('a')
              a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
              a.download = 'qr-memories.svg'
              a.click()
            }}
          >
            Unduh SVG
          </button>
        </div>
      </section>
    </div>
  )
}

function Stat({ label, v }: { label: string; v: number }) {
  return (
    <div className="stat">
      <strong>{v}</strong>
      <span>{label}</span>
    </div>
  )
}
