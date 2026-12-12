import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import { hasAnyValue } from '../scan/vitalsReading.ts'
import type { VitalsValues } from '../vitals.ts'

interface Props {
  /** 2 回続けて同じ値が読めたら呼ぶ（その後、この画面は閉じる） */
  onRead: (values: VitalsValues) => void
  onClose: () => void
}

/** 読み取りを続ける時間の上限。電池を使い続けないよう、読めなければ止める */
const TIME_LIMIT_MS = 45_000

/** 同じ値かの比べ方（読めた項目だけを並べた文字） */
const signature = (v: VitalsValues) =>
  Object.entries(v)
    .filter(([, n]) => n !== null)
    .map(([k, n]) => `${k}=${n}`)
    .join(',')

/**
 * カメラの映像を数秒ごとに端末の中の OCR で読み、読み取れた値が 2 回続けて同じになったら入力欄に入れて閉じる。
 * 読めなかった項目は空のまま。映像はどこにも送らず、保存もしない
 */
export function VitalsLiveScan({ onRead, onClose }: Props) {
  const { t } = useI18n()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [phase, setPhase] = useState<'starting' | 'scanning' | 'confirming' | 'timeout' | 'denied'>('starting')
  const [progress, setProgress] = useState<number | null>(null)
  // 親の再描画で作り直されても、読み取りのループを止めないよう、最新の関数だけ持っておく
  const cb = useRef({ onRead, onClose })
  useEffect(() => {
    cb.current = { onRead, onClose }
  })

  useEffect(() => {
    let stopped = false
    let stream: MediaStream | null = null
    const started = Date.now()

    const run = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        })
      } catch {
        if (!stopped) setPhase('denied')
        return
      }
      if (stopped) {
        stream.getTracks().forEach((tr) => tr.stop())
        return
      }
      const video = videoRef.current
      if (!video) return
      video.srcObject = stream
      await video.play().catch(() => undefined)
      setPhase('scanning')

      const { readVitalsLocally } = await import('../scan/localOcr.ts')
      const canvas = document.createElement('canvas')
      let last = ''
      while (!stopped) {
        if (Date.now() - started > TIME_LIMIT_MS) {
          setPhase('timeout')
          return
        }
        if (video.videoWidth === 0) {
          await new Promise((r) => setTimeout(r, 300))
          continue
        }
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        canvas.getContext('2d')!.drawImage(video, 0, 0)
        const frame = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9))
        if (!frame || stopped) continue
        try {
          const reading = await readVitalsLocally(frame, (p) => setProgress(p.phase === 'loading' ? p.progress : null))
          if (stopped) return
          if (hasAnyValue(reading.values)) {
            const sig = signature(reading.values)
            if (sig === last) {
              cb.current.onRead(reading.values)
              cb.current.onClose()
              return
            }
            last = sig
            setPhase('confirming')
          } else {
            last = ''
            setPhase('scanning')
          }
        } catch (e) {
          console.error('[vitals-live]', e)
          last = ''
        }
      }
    }
    void run()

    return () => {
      stopped = true
      stream?.getTracks().forEach((tr) => tr.stop())
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current.onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const message =
    phase === 'denied'
      ? t('vitals.liveDenied')
      : phase === 'timeout'
        ? t('vitals.liveTimeout')
        : phase === 'confirming'
          ? t('vitals.liveConfirming')
          : phase === 'starting'
            ? t('vitals.liveStarting')
            : progress !== null && progress < 1
              ? t('vitals.preparingOcr', { p: Math.round(progress * 100) })
              : t('vitals.liveGuide')

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label={t('vitals.liveTitle')} onClick={(e) => e.stopPropagation()}>
        <h2>{t('vitals.liveTitle')}</h2>
        <video ref={videoRef} className="live-video" playsInline muted />
        <p className={phase === 'denied' || phase === 'timeout' ? 'error' : 'muted'} role="status">
          {message}
        </p>
        <button className="secondary" onClick={onClose}>
          {t('vitals.liveStop')}
        </button>
      </div>
    </div>
  )
}
