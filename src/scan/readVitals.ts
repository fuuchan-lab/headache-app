/**
 * 画素の並びになった測定器の写真から、値を読み取る手順（検出 → 認識 → 値の取り出し、読めなければ読み直し）。
 * ブラウザ機能には触れない（ONNX Runtime のモデルは呼び出し側から渡す）ので、Node でも同じ手順で試せる。
 * 写真を画素にする部分と、モデルの読み込みは localOcr.ts
 */
import { digitLines, inkIsDark, lcdPrepare, readSevenSegment } from './lcd.ts'
import { byReadingOrder, detect, largestBoxes, readBoxes, readRotated, recognizeBox, type Box, type PaddleEngine } from './paddle.ts'
import { boxBlur, type RGBAImage } from './rgbaImage.ts'
import { extractVitals, fixDigits, normalizeText, type OcrLine } from './vitalsExtract.ts'
import { hasAnyValue, type VitalsReading } from './vitalsReading.ts'

/** 横倒し・逆さまに撮った写真のために、そのままで読めなかった時に試す向き（右に何回 90度回すか） */
const ROTATIONS = [1, 3]
/** 回して読む四角の条件（縦が横の何倍以上か）と数 */
const ROTATE_MIN_TALL = 1.2
const ROTATE_MAX_BOXES = 8
/**
 * そのままで読めなかった時に、文字の場所を探し直す時の画像の長辺と、ぼかす半径（写真の長辺に対する割合）。
 * 液晶の大きな 7セグメントの数字は、線が区切れているので、そのままでは文字として見つからないことがある。
 * ぼかして縮めると線どうしがまとまり、見つかりやすくなる（合成した 7セグメントの画像で確かめた。
 * 血圧計の3段の数字が、そのままでは1つも見つからず、ぼかすと3つとも見つかった）
 */
const SMALL_DET_SIDE = 480
/** ぼかして探し直した時に読む四角の数（大きな数字を探すので、字の高さが大きいものだけ） */
const BLUR_MAX_BOXES = 12
const DET_BLUR = 0.01

/**
 * 液晶の数字として読み直す四角の条件と数。自信の低い読み取り（7セグメントを漢字などと読んだもの）・
 * 何も読めなかった四角（3段の数字をまとめて1つの四角にしたもの）のうち、写真の長辺の 2% 以上の高さのもの
 */
const LCD_RETRY_CONFIDENCE = 80
const LCD_MIN_HEIGHT = 0.02
const LCD_MAX_BOXES = 6
/** 1つの四角から分ける行の数の上限（血圧計は 3段、時刻などを含めても 4段ほど） */
const LCD_MAX_LINES = 4

/** 読み直して数字が食い違った行の自信（値の取り出しで使わない低さ。vitalsExtract.ts の MIN_CONFIDENCE 未満） */
const LCD_DISAGREE_CONFIDENCE = 30

/** 行の中の数字だけ（読み違えやすい英字は数字に直す） */
const digitsOf = (text: string) => fixDigits(normalizeText(text)).replace(/[^0-9]/g, '')

/** 7セグメントの線の点き方から読めた数字の自信（文字を読むモデルと食い違わない時だけ使う） */
const SEVEN_SEGMENT_CONFIDENCE = 80

const toBox = (b: { x: number; y: number; w: number; h: number }): Box => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h })
const fromBox = (b: Box) => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 })

/** 読み取りの「数字らしさ」（数字の割合 × 自信）。液晶の数字の読み直しで、良い方を選ぶ */
function digitScore(r: { text: string; confidence: number }): number {
  const chars = [...r.text.replace(/\s/g, '')]
  if (chars.length === 0) return 0
  const digits = chars.filter((c) => /[0-9.]/.test(c)).length
  return (digits / chars.length) * r.confidence
}

/**
 * 液晶の数字らしい四角を、1行ずつに分けて、7セグメント向けの下ごしらえをして読み直す。
 * 読み直して数字が読めた四角は、読み直した行に置き換える（読めなければ元のまま）
 */
async function rereadLcd(e: PaddleEngine, img: RGBAImage, lines: OcrLine[], onProgress?: (done: number) => void): Promise<OcrLine[]> {
  const long = Math.max(img.width, img.height)
  const candidates = lines
    .filter((l) => l.box && l.box.h >= long * LCD_MIN_HEIGHT && (l.confidence ?? 0) < LCD_RETRY_CONFIDENCE)
    .sort((a, b) => b.box!.w * b.box!.h - a.box!.w * a.box!.h)
    .slice(0, LCD_MAX_BOXES)
  // 自信を持って読めた大きな数字も、下ごしらえをして読み直し、数字が食い違えば使わない
  // （7セグメント・有機 EL の数字の読み違い 98 → 86・99 → 89 は、自信が高くても起こる。違う値を入れるより、空にする）
  const confident = lines.filter(
    (l) => l.box && l.box.h >= long * LCD_MIN_HEIGHT && (l.confidence ?? 0) >= LCD_RETRY_CONFIDENCE && /\d/.test(l.text),
  )
  for (const l of confident.slice(0, LCD_MAX_BOXES)) {
    const box = toBox(l.box!)
    const dark = inkIsDark(img, box)
    const digits = digitsOf(l.text)
    // 線の点き方からも読み、食い違えば使わない（読めない時は、下ごしらえをした読み直しと比べる）
    const { lines: rows } = dark === null ? { lines: [] } : digitLines(img, box)
    const seven = rows.length === 1 && dark !== null ? readSevenSegment(img, rows[0], dark) : null
    if (seven !== null) {
      if (seven.replace('.', '') !== digits) l.confidence = Math.min(l.confidence ?? 0, LCD_DISAGREE_CONFIDENCE)
      continue
    }
    const again = await recognizeBox(e, img, box, (rgb, w, h) => lcdPrepare(rgb, w, h, dark))
    if (digitsOf(again.text) !== digits) l.confidence = Math.min(l.confidence ?? 0, LCD_DISAGREE_CONFIDENCE)
  }
  if (candidates.length === 0) return lines
  const out = lines.filter((l) => !candidates.includes(l))
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    const box = toBox(c.box!)
    const { lines: found, dark } = digitLines(img, box)
    const split = found.slice(0, LCD_MAX_LINES)
    const read: OcrLine[] = []
    for (const lb of split.length > 0 ? split : [box]) {
      const plain = split.length > 0 ? await recognizeBox(e, img, lb) : { text: c.text, confidence: c.confidence ?? 0 }
      const prepared = await recognizeBox(e, img, lb, (rgb, w, h) => lcdPrepare(rgb, w, h, dark))
      let best = digitScore(prepared) >= digitScore(plain) ? prepared : plain
      const seven = dark === null ? null : readSevenSegment(img, lb, dark)
      if (seven !== null) {
        const ocr = digitsOf(best.text)
        if (ocr === seven.replace('.', '')) best = { text: seven, confidence: Math.max(best.confidence, SEVEN_SEGMENT_CONFIDENCE) }
        // 文字を読むモデルが自信を持って別の数字を読んだ時は、どちらも使わない
        else if (best.confidence >= LCD_RETRY_CONFIDENCE && ocr !== '') best = { text: best.text, confidence: LCD_DISAGREE_CONFIDENCE }
        else best = { text: seven, confidence: SEVEN_SEGMENT_CONFIDENCE }
      }
      if (best.text !== '') read.push({ text: best.text, confidence: best.confidence, box: fromBox(lb) })
    }
    if (read.some((l) => /\d/.test(l.text))) out.push(...read)
    else out.push(c)
    onProgress?.((i + 1) / candidates.length)
  }
  return out.sort(byReadingOrder)
}

const withText = (lines: OcrLine[]) => lines.filter((l) => l.text !== '')

/**
 * 測定器の写真を読み、値を取り出す。
 * まず写真の向きのまま読み、液晶の数字らしい四角は読み直す。数字が1つも取り出せなかった時だけ、
 * ぼかして縮めた画像で文字の場所を探し直して読み、それでも駄目なら 90度ずつ回して読み直す
 * （回す時は、文字の場所は探し直さず、最初に見つけた場所を回して使う）。
 * onProgress は 0〜1
 */
export async function readVitalsFromPixels(e: PaddleEngine, pixels: RGBAImage, onProgress?: (p: number) => void): Promise<VitalsReading> {
  const { lines, values } = await readOcrLines(e, pixels, onProgress)
  return { values, text: lines.map((l) => l.text).join('\n') }
}

/** readVitalsFromPixels の中身。読んだ文字の位置も返す（試験で、値の取り出し方だけを変えて確かめるため） */
export async function readOcrLines(
  e: PaddleEngine,
  pixels: RGBAImage,
  onProgress?: (p: number) => void,
): Promise<{ lines: OcrLine[]; values: VitalsReading['values'] }> {
  const recognizing = (from: number, to: number) => (done: number) => onProgress?.(from + (to - from) * done)
  onProgress?.(0)
  const boxes = largestBoxes(await detect(e, pixels))
  onProgress?.(0.1)
  let lines = withText(await rereadLcd(e, pixels, await readBoxes(e, pixels, boxes, recognizing(0.1, 0.4), true), recognizing(0.4, 0.5)))
  let values = extractVitals(lines)
  if (!hasAnyValue(values)) {
    const blurred = boxBlur(pixels, Math.round(Math.max(pixels.width, pixels.height) * DET_BLUR))
    const small = largestBoxes(await detect(e, blurred, SMALL_DET_SIDE), BLUR_MAX_BOXES)
    const again = withText(await rereadLcd(e, pixels, await readBoxes(e, pixels, small, recognizing(0.5, 0.6), true), recognizing(0.6, 0.65)))
    const next = extractVitals(again)
    if (hasAnyValue(next)) {
      lines = again
      values = next
    }
  }
  // 回して読むのは、縦長の四角（横倒しに写った行）だけ。横長の四角を回しても、字は読めない
  const tall = largestBoxes(
    boxes.filter((b) => b.y1 - b.y0 > (b.x1 - b.x0) * ROTATE_MIN_TALL),
    ROTATE_MAX_BOXES,
  )
  for (let i = 0; i < ROTATIONS.length && !hasAnyValue(values) && tall.length > 0; i++) {
    const step = 0.35 / ROTATIONS.length
    const turned = await readRotated(e, pixels, tall, ROTATIONS[i], recognizing(0.65 + step * i, 0.65 + step * (i + 1)))
    const next = extractVitals(turned)
    if (hasAnyValue(next)) {
      lines = turned
      values = next
    }
  }
  onProgress?.(1)
  return { lines, values }
}
