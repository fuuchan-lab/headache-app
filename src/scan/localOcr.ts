/**
 * 測定器（体温計・血圧計・パルスオキシメーター・体重計）の写真を、端末の中の OCR（PaddleOCR）で読む。
 * AI のキーが無い時の読み取り。写真はどこにも送らない（読み込むのは、このサイトに置いたモデルだけ）。
 *
 * 計算は別のスレッド（ocrWorker.ts）で行い、読み取りの間も画面が固まらないようにする。
 * Worker を使えない環境では、これまでどおり画面側で計算する。
 * OCR の部品（ONNX Runtime・モデル・計算）は大きいので、使う時に読み込む
 */
import type { LocalOcrProgress, OcrRequest, OcrResponse } from './ocrMessages.ts'
import { DOWNLOAD_FAILED } from './paddleFiles.ts'
import type { RGBAImage } from './rgbaImage.ts'
import type { VitalsReading } from './vitalsReading.ts'

type Listener = (p: LocalOcrProgress) => void

/** 写真を読み込む時の長辺の上限。スマホの写真（4000px 以上）をそのまま扱うと重い。液晶の数字は大きいので、これで十分読める */
const LOAD_MAX_SIDE = 1600
/** 最後に読んでからこの時間がたったら Worker を終わらせ、モデルが使っていたメモリを返す（次は端末に保存したモデルから準備し直す） */
const IDLE_MS = 3 * 60_000

interface Job {
  onProgress?: Listener
  resolve: (r: VitalsReading) => void
  reject: (e: unknown) => void
}

let worker: Worker | null = null
/** Worker では動かせないと分かった（以後は画面側で計算する） */
let workerBroken = false
let nextId = 0
const jobs = new Map<number, Job>()
let idleTimer: ReturnType<typeof setTimeout> | undefined

function stopWorker(reason?: Error) {
  worker?.terminate()
  worker = null
  for (const job of jobs.values()) job.reject(reason ?? new Error('ocr-worker-stopped'))
  jobs.clear()
}

function getWorker(): Worker {
  if (worker) return worker
  const w = new Worker(new URL('./ocrWorker.ts', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }: MessageEvent<OcrResponse>) => {
    const job = jobs.get(data.id)
    if (!job) return
    if (data.kind === 'progress') {
      job.onProgress?.(data.progress)
      return
    }
    jobs.delete(data.id)
    if (data.kind === 'done') job.resolve(data.reading)
    else job.reject(new Error(data.message))
  }
  // 読み込めない・メモリ不足で止まった時など
  w.onerror = (e) => stopWorker(new Error(`ocr-worker-failed: ${e.message ?? ''}`))
  return (worker = w)
}

function recognizeInWorker(base: string, pixels: RGBAImage, onProgress?: Listener): Promise<VitalsReading> {
  clearTimeout(idleTimer)
  return new Promise<VitalsReading>((resolve, reject) => {
    const w = getWorker()
    const id = nextId++
    jobs.set(id, { onProgress, resolve, reject })
    w.postMessage({ id, base, pixels } satisfies OcrRequest)
  }).finally(() => {
    clearTimeout(idleTimer)
    if (jobs.size === 0) idleTimer = setTimeout(() => stopWorker(), IDLE_MS)
  })
}

/** 画像や映像を、長辺が LOAD_MAX_SIDE 以内の画素の並びにする */
export function toPixels(source: CanvasImageSource, w: number, h: number, canvas = document.createElement('canvas')): RGBAImage {
  const s = Math.min(1, LOAD_MAX_SIDE / Math.max(w, h))
  const width = Math.max(1, Math.round(w * s))
  const height = Math.max(1, Math.round(h * s))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, width, height)
  return { data: ctx.getImageData(0, 0, width, height).data, width, height }
}

/** 写真を、撮影した向きに合わせて画素の並びにする */
async function loadPixels(photo: Blob): Promise<RGBAImage> {
  const { decodeImage } = await import('./decode.ts')
  const img = await decodeImage(photo)
  try {
    return toPixels(img.source, img.width, img.height)
  } finally {
    img.close()
  }
}

/** 測定器の写真（またはカメラの映像の1コマの画素）を読み、値を取り出す（読み取りの手順は readVitals.ts） */
export async function readVitalsLocally(photo: Blob | RGBAImage, onProgress?: Listener): Promise<VitalsReading> {
  const pixels = photo instanceof Blob ? await loadPixels(photo) : photo
  const base = document.baseURI
  if (!workerBroken && typeof Worker !== 'undefined') {
    try {
      return await recognizeInWorker(base, pixels, onProgress)
    } catch (e) {
      // モデルをダウンロードできない時は、画面側で計算しても同じ。それ以外は、Worker が使えないとみなして画面側で計算する
      if (e instanceof Error && e.message.startsWith(DOWNLOAD_FAILED)) throw e
      console.warn('[ocr-worker]', e)
      workerBroken = true
      stopWorker()
    }
  }
  const { recognize } = await import('./recognize.ts')
  return recognize(base, pixels, (p) => onProgress?.(p))
}
