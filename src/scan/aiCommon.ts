/** AI 読み取りで、各社（Gemini・OpenAI・Claude）に共通の指示・答えの形・エラー（LeadLog と同じ作り） */

/** AI で読み取れなかった理由。auth は API キーの誤り（設定で直してもらう） */
export class AiReadError extends Error {
  readonly reason: 'auth' | 'refused' | 'failed'
  constructor(reason: 'auth' | 'refused' | 'failed', message: string) {
    super(message)
    this.name = 'AiReadError'
    this.reason = reason
  }
}

/** 読み取る項目。値は文字（表示されていない項目は空文字）。各社の構造化出力で確実に扱えるよう、数値にはしない */
export const VALUE_KEYS = ['systolic', 'diastolic', 'pulse', 'spo2', 'temperature', 'weight'] as const

const DEVICES = ['thermometer', 'blood_pressure_monitor', 'pulse_oximeter', 'scale', 'other'] as const

/** 構造化出力の形（すべて文字列。表示されていない項目は空文字） */
export const SCHEMA = {
  type: 'object',
  properties: {
    device: {
      type: 'string',
      enum: [...DEVICES],
      description: '写っている測定器の種類（体温計・血圧計・パルスオキシメーター・体重計・その他）',
    },
    systolic: { type: 'string', description: '血圧計の最高血圧（収縮期, SYS, 上）mmHg。整数。無ければ空' },
    diastolic: { type: 'string', description: '血圧計の最低血圧（拡張期, DIA, 下）mmHg。整数。無ければ空' },
    pulse: { type: 'string', description: '脈拍（PULSE, PUL, PR, ♥, /min）回/分。整数。無ければ空' },
    spo2: { type: 'string', description: 'パルスオキシメーターの SpO2（%SpO2）。整数。無ければ空' },
    temperature: { type: 'string', description: '体温計の体温（℃）。小数第1位まで（例: 36.5）。無ければ空' },
    weight: { type: 'string', description: '体重計の体重（kg）。小数第1位まで（例: 60.2）。無ければ空' },
    text: { type: 'string', description: '画面・表示に見える文字と数字をすべて、行ごとに改行して書き写したもの' },
  },
  required: ['device', ...VALUE_KEYS, 'text'],
  additionalProperties: false,
} as const

export const SYSTEM = `あなたは、家庭用の体温計・血圧計・パルスオキシメーター・体重計の写真から、表示されている測定値を正確に読み取るアシスタントです。
液晶（7セグメント）の数字は、欠けたセグメントや反射に注意して読んでください（例: 8 と 0、1 と 7、5 と 6 の取り違え）。
画面に表示されている値だけを使い、推測で補わないでください。読めない・表示されていない項目は空文字にします。
血圧計は、ふつう上から最高血圧（SYS）・最低血圧（DIA）・脈拍（PULSE）の順に並びます。ラベルがあれば、ラベルを優先してください。
メモリー（過去の記録）の表示や日付・時刻・電池残量などの数字を、測定値と取り違えないでください。
単位が華氏（°F）やポンド（lb）の時は、摂氏（℃）・キログラム（kg）に換算せず、空文字にしてください。`

export const PROMPT = 'この測定器の表示を読み取ってください。'

/** 1回の読み取りの待ち時間の上限 */
export const TIMEOUT_MS = 60_000

/**
 * fetch で JSON を送り、JSON で受け取る（Gemini・OpenAI 用。SDK を使わず軽くする）。
 * 混み合い（429・5xx）の時は1回だけ待って送り直す。401・403 はキーの誤りとして扱う
 */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  isAuthError: (status: number, data: unknown) => boolean,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    // 指定の時間で通信を打ち切る。AbortSignal.timeout は古い Safari（iOS 15 など）に無いので、自前で作る
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), body === undefined ? 20_000 : TIMEOUT_MS)
    let res: Response
    let data: unknown
    try {
      res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: timeout.signal,
      })
      data = await res.json().catch(() => null)
    } catch (e) {
      throw new AiReadError('failed', e instanceof Error ? e.message : String(e))
    } finally {
      clearTimeout(timer)
    }
    if (res.ok) return data
    if (isAuthError(res.status, data)) throw new AiReadError('auth', errorMessage(data, res.status))
    if (attempt === 0 && body !== undefined && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 1500))
      continue
    }
    throw new AiReadError('failed', errorMessage(data, res.status))
  }
}

function errorMessage(data: unknown, status: number): string {
  const msg = (data as { error?: { message?: unknown } } | null)?.error?.message
  return typeof msg === 'string' ? `${status} ${msg}` : `HTTP ${status}`
}
