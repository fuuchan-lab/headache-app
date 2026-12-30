import type { RGBAImage } from './rgbaImage.ts'
import type { VitalsReading } from './vitalsReading.ts'

export interface LocalOcrProgress {
  /** 'loading' はモデルの準備中（初回はダウンロード）、'recognizing' は読み取り中 */
  phase: 'loading' | 'recognizing'
  /** 0〜1 */
  progress: number
}

/** 画面 → Worker。base はアプリの置き場所の URL（Worker の中からは分からないので渡す） */
export interface OcrRequest {
  id: number
  base: string
  pixels: RGBAImage
}

/** Worker → 画面 */
export type OcrResponse =
  | { id: number; kind: 'progress'; progress: LocalOcrProgress }
  | { id: number; kind: 'done'; reading: VitalsReading }
  | { id: number; kind: 'error'; message: string }
