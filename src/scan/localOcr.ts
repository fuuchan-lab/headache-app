/**
 * 測定器（体温計・血圧計・パルスオキシメーター・体重計）の写真を、端末の中の OCR（PaddleOCR）で読む。
 * AI のキーが無い時の読み取り。写真はどこにも送らない（読み込むのは、このサイトに置いたモデルだけ）。
 *
 * このファイルは小さく保ち、記録画面から直接読み込んでも重くならないようにする。
 * OCR の部品（ONNX Runtime・モデル・計算）は、使う時に import() で読み込む
 */
import type { VitalsReading } from './vitalsReading.ts'

export interface LocalOcrProgress {
  /** 'loading' はモデルの準備中（初回はダウンロード）、'recognizing' は読み取り中 */
  phase: 'loading' | 'recognizing'
  /** 0〜1 */
  progress: number
}

type Listener = (p: LocalOcrProgress) => void

/** 写真を読み込む時の長辺の上限。スマホの写真（4000px 以上）をそのまま扱うと重い。液晶の数字は大きいので、これで十分読める */
const LOAD_MAX_SIDE = 1600

let ready = false

/** モデルを読み込み済みか（このページを開いてから、一度準備・読み取りをしたか） */
export const isLocalOcrReady = () => ready

const paddleOcr = () => import('./paddleOcr.ts')

async function engine(onProgress?: Listener) {
  const { loadPaddle } = await paddleOcr()
  const e = await loadPaddle((progress) => onProgress?.({ phase: 'loading', progress }))
  ready = true
  return e
}

/**
 * 読み取りに使うモデル（約 21MB）と実行用の部品を、先にダウンロードして準備しておく。
 * 電波のあるうちに済ませておけば、オフラインでもすぐ読める（ダウンロードしたものは端末に保存される）
 */
export async function prepareLocalOcr(onProgress?: Listener): Promise<void> {
  await engine(onProgress)
}

/** 写真を、撮影した向きに合わせて画素の並びにする（大きすぎれば縮める） */
async function loadPixels(photo: Blob) {
  const { decodeImage } = await import('./decode.ts')
  const img = await decodeImage(photo)
  try {
    const s = Math.min(1, LOAD_MAX_SIDE / Math.max(img.width, img.height))
    const width = Math.max(1, Math.round(img.width * s))
    const height = Math.max(1, Math.round(img.height * s))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img.source, 0, 0, width, height)
    return { data: ctx.getImageData(0, 0, width, height).data, width, height }
  } finally {
    img.close()
  }
}

/**
 * 測定器の写真を読み、値を取り出す（読み取りの手順は readVitals.ts）
 */
export async function readVitalsLocally(photo: Blob, onProgress?: Listener): Promise<VitalsReading> {
  const [e, pixels, { readVitalsFromPixels }] = await Promise.all([engine(onProgress), loadPixels(photo), import('./readVitals.ts')])
  return readVitalsFromPixels(e, pixels, (progress) => onProgress?.({ phase: 'recognizing', progress }))
}
