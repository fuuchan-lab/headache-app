/**
 * 体温計・血圧計・パルスオキシメーターなどの写真から読み取った結果。AI 読み取り（ai.ts）と
 * 端末の中の OCR（localOcr.ts）で共通の形。ブラウザ機能に依存しない（テストできる）
 */
import type { VitalsInput, VitalsValues } from '../vitals.ts'

export interface VitalsReading {
  /** 読み取れた値。写っていない・読めなかった項目は null */
  values: VitalsValues
  /** 画像の中に見えた文字（確認用） */
  text: string
}

export const EMPTY_READING_VALUES: VitalsValues = {
  systolic: null,
  diastolic: null,
  pulse: null,
  spo2: null,
  temperature: null,
  weight: null,
}

/**
 * 読み取った値を、入力欄に入れる。読み取れた項目だけ上書きし、ほかの欄（手で入れた値）はそのまま残す。
 * 体温・体重は小数第1位までにそろえる
 */
export function applyReading(input: VitalsInput, values: VitalsValues): VitalsInput {
  const next = { ...input }
  for (const key of Object.keys(EMPTY_READING_VALUES) as (keyof VitalsValues)[]) {
    const v = values[key]
    if (v === null || !Number.isFinite(v)) continue
    next[key] = key === 'temperature' || key === 'weight' ? (Math.round(v * 10) / 10).toFixed(1) : String(Math.round(v))
  }
  return next
}

/** 何か1つでも読み取れたか */
export const hasAnyValue = (values: VitalsValues) => Object.values(values).some((v) => v !== null)
