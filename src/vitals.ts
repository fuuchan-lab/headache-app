/** 体調（血圧・脈拍・SpO2・体温・体重）の入力値のチェック。ブラウザ機能に依存しない */

export interface VitalsValues {
  /** 最高（収縮期）血圧 (mmHg) */
  systolic: number | null
  /** 最低（拡張期）血圧 (mmHg) */
  diastolic: number | null
  /** 脈拍 (回/分) */
  pulse: number | null
  /** 血中酸素飽和度 SpO2 (%) */
  spo2: number | null
  /** 体温 (℃) */
  temperature: number | null
  /** 体重 (kg) */
  weight: number | null
}

/** 入力欄の文字。空欄は「測っていない」 */
export type VitalsInput = Record<keyof VitalsValues, string>

export const EMPTY_VITALS_INPUT: VitalsInput = {
  systolic: '',
  diastolic: '',
  pulse: '',
  spo2: '',
  temperature: '',
  weight: '',
}

/** 家庭で測れる範囲を目安に、打ち間違いだけをはじく */
const RANGES = {
  systolic: { min: 50, max: 300, decimals: 0 },
  diastolic: { min: 30, max: 200, decimals: 0 },
  pulse: { min: 20, max: 250, decimals: 0 },
  spo2: { min: 50, max: 100, decimals: 0 },
  temperature: { min: 34, max: 43, decimals: 1 },
  weight: { min: 1, max: 300, decimals: 1 },
} as const

/** 全角の数字・小数点も半角にそろえる */
function normalize(text: string): string {
  return text
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
}

/** 1つの欄の値。空欄は null、正しくない時は undefined */
function parseField(text: string, key: keyof VitalsValues): number | null | undefined {
  const s = normalize(text)
  if (s === '') return null
  const r = RANGES[key]
  const re = r.decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${r.decimals}})?$`)
  if (!re.test(s)) return undefined
  const n = Number(s)
  return n >= r.min && n <= r.max ? n : undefined
}

export type VitalsParse =
  | { ok: true; values: VitalsValues }
  /**
   * empty: 何も入っていない。bpIncomplete: 血圧の最高・最低の片方だけ（入力の途中のことが多い）。
   * invalid: 正しくない欄がある
   */
  | { ok: false; reason: 'empty' | 'bpIncomplete' | 'invalid' }

/**
 * 入力欄の文字から体調の値を作る。どの欄も任意だが、1つは入れる。
 * 血圧は最高・最低を両方入れ、最高が最低より大きいこと
 */
export function parseVitals(input: VitalsInput): VitalsParse {
  const keys = Object.keys(RANGES) as (keyof VitalsValues)[]
  const values = {} as VitalsValues
  for (const key of keys) {
    const v = parseField(input[key], key)
    if (v === undefined) return { ok: false, reason: 'invalid' }
    values[key] = v
  }
  if (keys.every((k) => values[k] === null)) return { ok: false, reason: 'empty' }
  const { systolic, diastolic } = values
  if ((systolic === null) !== (diastolic === null)) return { ok: false, reason: 'bpIncomplete' }
  if (systolic !== null && diastolic !== null && systolic <= diastolic) return { ok: false, reason: 'invalid' }
  return { ok: true, values }
}

/** 記録の値 → 入力欄の文字（履歴の編集で使う） */
export function toVitalsInput(v: VitalsValues): VitalsInput {
  const s = (n: number | null) => (n === null ? '' : String(n))
  return {
    systolic: s(v.systolic),
    diastolic: s(v.diastolic),
    pulse: s(v.pulse),
    spo2: s(v.spo2),
    temperature: s(v.temperature),
    weight: s(v.weight),
  }
}
