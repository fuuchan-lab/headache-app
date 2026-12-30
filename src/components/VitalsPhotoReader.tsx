import { useRef, useState } from 'react'
import { loadAiKey } from '../aiKeyStore.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { shrinkImage } from '../image.ts'
import { VitalsLiveScan } from './VitalsLiveScan.tsx'
import { hasAnyValue, type VitalsReading } from '../scan/vitalsReading.ts'
import type { VitalsValues } from '../vitals.ts'

type State =
  | { status: 'idle' }
  | { status: 'busy'; via: 'ai' | 'local'; progress: number | null }
  | { status: 'done'; via: 'ai' | 'local'; text: string; found: boolean; aiProblem: 'auth' | 'failed' | null }
  | { status: 'error' }

interface Props {
  /** 読み取れた値を入力欄に入れる（読み取れた項目だけ） */
  onRead: (values: VitalsValues) => void
}

/**
 * 体温計・血圧計・パルスオキシメーター・体重計の写真を撮って（選んで）、表示されている値を読み取る。
 * 設定に AI の API キーがあれば AI で読み（LeadLog と同じ。液晶の数字も正確）、無い時や AI につながらない時は
 * 端末の中の OCR（PaddleOCR）で読む。読み取った値は入力欄に入れるだけで、記録は利用者が確かめてから行う
 */
export function VitalsPhotoReader({ onRead }: Props) {
  const { t } = useI18n()
  const [state, setState] = useState<State>({ status: 'idle' })
  const [showText, setShowText] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [live, setLive] = useState(false)
  const canLive = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

  const readLocally = async (photo: Blob): Promise<VitalsReading> => {
    setState({ status: 'busy', via: 'local', progress: null })
    // 端末の OCR の部品（モデル・ONNX Runtime）は大きいので、使う時だけ読み込む
    const { readVitalsLocally } = await import('../scan/localOcr.ts')
    return readVitalsLocally(photo, (p) => setState({ status: 'busy', via: 'local', progress: p.progress }))
  }

  const read = async (file: File | undefined) => {
    if (!file) return
    setShowText(false)
    try {
      const key = loadAiKey()
      // 大きい写真は縮めるのにも時間がかかるので、先に「読み取り中」にする
      setState({ status: 'busy', via: key ? 'ai' : 'local', progress: null })
      const photo = await shrinkImage(file)
      let reading: VitalsReading | null = null
      let via: 'ai' | 'local' = 'local'
      let aiProblem: 'auth' | 'failed' | null = null
      if (key) {
        try {
          const { readVitalsWithAi } = await import('../scan/ai.ts')
          reading = await readVitalsWithAi(photo, key)
          via = 'ai'
        } catch (e) {
          console.error('[vitals-ai]', e)
          const { AiReadError } = await import('../scan/aiCommon.ts')
          aiProblem = e instanceof AiReadError && e.reason === 'auth' ? 'auth' : 'failed'
        }
      }
      // AI が使えない・読めなかった時は、端末の中の OCR で読む
      if (!reading || !hasAnyValue(reading.values)) {
        const local = await readLocally(photo)
        if (!reading || hasAnyValue(local.values)) {
          reading = local
          via = 'local'
        }
      }
      const found = hasAnyValue(reading.values)
      if (found) onRead(reading.values)
      setState({ status: 'done', via, text: reading.text, found, aiProblem })
    } catch (e) {
      console.error('[vitals-photo]', e)
      setState({ status: 'error' })
    }
  }

  const busy = state.status === 'busy'

  return (
    <div className="vitals-photo">
      <button className="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
        {t('vitals.photo')}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          void read(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {canLive && (
        <button className="secondary" disabled={busy} onClick={() => setLive(true)}>
          {t('vitals.live')}
        </button>
      )}
      {live && (
        <VitalsLiveScan
          onRead={(values) => {
            onRead(values)
            setState({ status: 'done', via: 'local', text: '', found: true, aiProblem: null })
          }}
          onClose={() => setLive(false)}
        />
      )}
      {state.status === 'idle' && <p className="muted small">{t(loadAiKey() ? 'vitals.photoHintAi' : 'vitals.photoHintLocal')}</p>}
      {busy && (
        <p className="muted small" role="status">
          {state.via === 'ai'
            ? t('vitals.readingAi')
            : state.progress !== null && state.progress < 1
              ? t('vitals.preparingOcr', { p: Math.round(state.progress * 100) })
              : t('vitals.readingLocal')}
        </p>
      )}
      {state.status === 'done' && (
        <>
          {state.aiProblem && (
            <p className="error small">{t(state.aiProblem === 'auth' ? 'vitals.aiBadKey' : 'vitals.aiFailed')}</p>
          )}
          <p className={state.found ? 'ok' : 'error'} role="status">
            {state.found ? t(state.via === 'ai' ? 'vitals.readDoneAi' : 'vitals.readDoneLocal') : t('vitals.readNothing')}
          </p>
          {state.text && (
            <button className="link small" onClick={() => setShowText((v) => !v)}>
              {t('vitals.showText')}
            </button>
          )}
          {showText && <pre className="ocr-text small">{state.text}</pre>}
        </>
      )}
      {state.status === 'error' && <p className="error">{t('vitals.readError')}</p>}
    </div>
  )
}
