import { useCallback, useEffect, useRef, useState } from 'react'

export type Facing = 'user' | 'environment'
export type CameraError = 'denied' | 'not_found' | 'in_use' | 'insecure' | 'unsupported' | 'unknown'

export function describeCameraError(e: unknown): CameraError {
  if (!window.isSecureContext) return 'insecure'
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported'
  const name = (e as DOMException)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'not_found'
  if (name === 'NotReadableError' || name === 'AbortError') return 'in_use'
  return 'unknown'
}

/** Kamera uji untuk mode DEMO: pola bergerak dari canvas, berlabel jelas. */
export function makeTestStream(): MediaStream {
  const c = document.createElement('canvas')
  c.width = 1280
  c.height = 960
  const ctx = c.getContext('2d')!
  let t = 0
  const draw = () => {
    t += 1
    const g = ctx.createLinearGradient(0, 0, 1280, 960)
    g.addColorStop(0, `hsl(${(t * 0.6) % 360} 45% 70%)`)
    g.addColorStop(1, `hsl(${(t * 0.6 + 120) % 360} 40% 45%)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 1280, 960)
    // "wajah" sederhana + teks untuk menguji mirror
    ctx.fillStyle = '#f1d3bd'
    ctx.beginPath()
    ctx.arc(640 + Math.sin(t / 30) * 60, 430, 170, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#2b2b2b'
    ctx.font = 'bold 72px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText('KAMERA UJI ▶', 80, 140)
    ctx.font = '40px sans-serif'
    ctx.fillText(new Date().toLocaleTimeString('id-ID'), 80, 880)
  }
  draw()
  const id = setInterval(draw, 1000 / 24)
  const stream = c.captureStream(24)
  stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(id))
  ;(stream as MediaStream & { __stop?: () => void }).__stop = () => clearInterval(id)
  return stream
}

export function useCamera(useTestCamera: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [facing, setFacing] = useState<Facing>('user')
  const [error, setError] = useState<CameraError | null>(null)
  const [ready, setReady] = useState(false)
  const [canSwitch, setCanSwitch] = useState(false)

  const stop = useCallback(() => {
    const s = streamRef.current
    s?.getTracks().forEach((t) => t.stop())
    ;(s as (MediaStream & { __stop?: () => void }) | null)?.__stop?.()
    streamRef.current = null
    setReady(false)
  }, [])

  const start = useCallback(
    async (f: Facing) => {
      stop()
      setError(null)
      try {
        let stream: MediaStream
        if (useTestCamera) stream = makeTestStream()
        else {
          if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('unsupported')
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: f }, width: { ideal: 1920 }, height: { ideal: 1440 } },
          })
        }
        streamRef.current = stream
        const v = videoRef.current
        if (v) {
          v.srcObject = stream
          v.muted = true
          v.playsInline = true
          await v.play().catch(() => undefined)
          if (!v.videoWidth) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }))
        }
        setFacing(f)
        setReady(true)
        if (useTestCamera) setCanSwitch(true)
        else {
          const devs = await navigator.mediaDevices.enumerateDevices()
          setCanSwitch(devs.filter((d) => d.kind === 'videoinput').length > 1)
        }
      } catch (e) {
        setError(describeCameraError(e))
      }
    },
    [stop, useTestCamera],
  )

  useEffect(() => stop, [stop])

  return {
    videoRef,
    facing,
    error,
    ready,
    canSwitch,
    start,
    stop,
    switchCamera: () => start(facing === 'user' ? 'environment' : 'user'),
    // Kebijakan mirror: hasil mengikuti tampilan kamera depan yang dicerminkan.
    mirror: facing === 'user',
  }
}
