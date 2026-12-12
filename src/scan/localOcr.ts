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

/** 横倒し・逆さまに撮った写真のために、そのままで読めなかった時に試す向き（右に何回 90度回すか） */
const ROTATIONS = [1, 3, 2]
/**
 * そのままで読めなかった時に、文字の場所を探し直す時の画像の長辺と、ぼかす半径（写真の長辺に対する割合）。
 * 液晶の大きな 7セグメントの数字は、線が区切れているので、そのままでは文字として見つからないことがある。
 * ぼかして縮めると線どうしがまとまり、見つかりやすくなる（合成した 7セグメントの画像で確かめた。
 * 血圧計の3段の数字が、そのままでは1つも見つからず、ぼかすと3つとも見つかった）
 */
const SMALL_DET_SIDE = 480
const DET_BLUR = 0.01

/**
 * 測定器の写真を読み、値を取り出す。
 * まず写真の向きのまま読み、数字が1つも取り出せなかった時だけ、
 * ぼかして縮めた画像で文字の場所を探し直して読み、それでも駄目なら 90度ずつ回して読み直す
 * （回す時は、文字の場所は探し直さず、最初に見つけた場所を回して使う）
 */
export async function readVitalsLocally(photo: Blob, onProgress?: Listener): Promise<VitalsReading> {
  const [e, pixels, { detect, largestBoxes, readBoxes, readRotated }, { boxBlur }, { extractVitals }, { hasAnyValue }] = await Promise.all([
    engine(onProgress),
    loadPixels(photo),
    import('./paddle.ts'),
    import('./rgbaImage.ts'),
    import('./vitalsExtract.ts'),
    import('./vitalsReading.ts'),
  ])
  const recognizing = (from: number, to: number) => (done: number) => onProgress?.({ phase: 'recognizing', progress: from + (to - from) * done })
  onProgress?.({ phase: 'recognizing', progress: 0 })
  const boxes = largestBoxes(await detect(e, pixels))
  onProgress?.({ phase: 'recognizing', progress: 0.1 })
  let lines = await readBoxes(e, pixels, boxes, recognizing(0.1, 0.5))
  let values = extractVitals(lines)
  if (!hasAnyValue(values)) {
    const blurred = boxBlur(pixels, Math.round(Math.max(pixels.width, pixels.height) * DET_BLUR))
    const small = largestBoxes(await detect(e, blurred, SMALL_DET_SIDE))
    const again = await readBoxes(e, pixels, small, recognizing(0.5, 0.65))
    const next = extractVitals(again)
    if (hasAnyValue(next)) {
      lines = again
      values = next
    }
  }
  for (let i = 0; i < ROTATIONS.length && !hasAnyValue(values) && boxes.length > 0; i++) {
    const step = 0.35 / ROTATIONS.length
    const turned = await readRotated(e, pixels, boxes, ROTATIONS[i], recognizing(0.65 + step * i, 0.65 + step * (i + 1)))
    const next = extractVitals(turned)
    if (hasAnyValue(next)) {
      lines = turned
      values = next
    }
  }
  onProgress?.({ phase: 'recognizing', progress: 1 })
  return { values, text: lines.map((l) => l.text).join('\n') }
}
