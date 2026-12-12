/**
 * 体温計・血圧計・パルスオキシメーター・体重計の写真を AI に読ませて、測定値を取り出す（LeadLog と同じ作り）。
 * 液晶の数字は、端末の中の OCR より AI の方がずっと正確に読める。
 * 使う AI は、設定に入れた API キーの形で決まる（Gemini: AIza…、OpenAI: sk-…、Claude: sk-ant-…）。
 * キーはこの端末にだけ保存する（aiKeyStore.ts）。使えない時は、呼び出し側で端末の OCR に切り替える。
 */
import { aiProviderOf, type AiProvider } from '../aiKey.ts'
import { parseVitals, type VitalsInput, type VitalsValues } from '../vitals.ts'
import { AiReadError, VALUE_KEYS } from './aiCommon.ts'
import { EMPTY_READING_VALUES, type VitalsReading } from './vitalsReading.ts'

export { AiReadError } from './aiCommon.ts'

/**
 * AI の答え（JSON）を、測定値にそろえる。ブラウザ機能に依存しない（テストできる）。
 * 入力欄と同じチェック（vitals.ts）を1項目ずつ通し、ありえない値（打ち間違いと同じ範囲外）は捨てる
 */
export function toVitalsReading(raw: unknown): VitalsReading {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const str = (k: string) => {
    const v = data[k]
    return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
  }
  const values: VitalsValues = { ...EMPTY_READING_VALUES }
  for (const key of VALUE_KEYS) {
    const only = { systolic: '', diastolic: '', pulse: '', spo2: '', temperature: '', weight: '', [key]: str(key) } as VitalsInput
    // 血圧は最高・最低の組でないとチェックを通らないので、2つ一緒に確かめる
    if (key === 'systolic' || key === 'diastolic') Object.assign(only, { systolic: str('systolic'), diastolic: str('diastolic') })
    const parsed = parseVitals(only)
    if (parsed.ok) values[key] = parsed.values[key]
  }
  return { values, text: str('text') }
}

/** AI の答えの文字から JSON を取り出す（```json … ``` で囲まれて返ってきた時も読めるように） */
export function parseAiJson(text: string): unknown {
  const s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(s)
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function providerOrThrow(apiKey: string): AiProvider {
  const p = aiProviderOf(apiKey)
  if (!p) throw new AiReadError('auth', 'unknown key format')
  return p
}

/** 各社の部品は、使う時だけ読み込む（Claude の SDK は大きいため） */
async function readRaw(provider: AiProvider, jpegBase64: string, apiKey: string): Promise<string> {
  switch (provider) {
    case 'gemini':
      return (await import('./aiGemini.ts')).readWithGemini(jpegBase64, apiKey)
    case 'openai':
      return (await import('./aiOpenAi.ts')).readWithOpenAi(jpegBase64, apiKey)
    case 'anthropic':
      return (await import('./aiAnthropic.ts')).readWithAnthropic(jpegBase64, apiKey)
  }
}

/** 測定器の写真（JPEG）を AI で読み取る */
export async function readVitalsWithAi(photo: Blob, apiKey: string): Promise<VitalsReading> {
  const text = await readRaw(providerOrThrow(apiKey), await toBase64(photo), apiKey)
  try {
    return toVitalsReading(parseAiJson(text))
  } catch {
    throw new AiReadError('failed', 'unexpected response')
  }
}

/** API キーで AI が使えるか確かめる（読み取りはしないので料金はかからない） */
export async function checkAiKey(apiKey: string): Promise<'ok' | 'auth' | 'failed'> {
  try {
    const provider = providerOrThrow(apiKey)
    if (provider === 'gemini') await (await import('./aiGemini.ts')).checkGemini(apiKey)
    else if (provider === 'openai') await (await import('./aiOpenAi.ts')).checkOpenAi(apiKey)
    else await (await import('./aiAnthropic.ts')).checkAnthropic(apiKey)
    return 'ok'
  } catch (e) {
    if (e instanceof AiReadError && e.reason === 'auth') return 'auth'
    console.error('[ai-check]', e)
    return 'failed'
  }
}
