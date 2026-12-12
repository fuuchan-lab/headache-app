import { LOCALES, type Lang, type TFn } from './i18n/context.ts'
import { localizeMedicineName } from './medicineNames.ts'
import type { UserRecord } from './types.ts'
import type { VitalKind } from './vitalKinds.ts'
import type { VitalsValues } from './vitals.ts'

export function formatElapsed(ms: number, t: TFn): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return h === 0 ? t('elapsed.m', { m }) : t('elapsed.hm', { h, m })
}

/** 錠数の表示。英語では 1 だけ単数形にする */
export function tabletsLabel(n: number, t: TFn): string {
  return n === 1 ? t('tablets.one', { n }) : t('tablets.other', { n })
}

const pad = (n: number) => String(n).padStart(2, '0')

/** epoch ms → <input type="datetime-local"> の値 (端末のローカル時刻) */
export function toLocalInput(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** <input type="datetime-local"> の値 → epoch ms。不正な値は null */
export function fromLocalInput(value: string): number | null {
  const ts = new Date(value).getTime()
  return Number.isNaN(ts) ? null : ts
}

export function formatDateTime(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleString(LOCALES[lang], {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 記録する日時の表示。去年以前の日時には年も付ける */
export function formatWhen(ts: number, lang: Lang, now = Date.now()): string {
  return new Date(ts).toLocaleString(LOCALES[lang], {
    ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 体調の表示。測った項目だけ並べる。例: 「血圧 128/82 mmHg・脈拍 70・SpO2 98%・体温 36.5℃・体重 60.2 kg」 */
export function vitalsLabel(v: VitalsValues, t: TFn): string {
  const parts: string[] = []
  if (v.systolic !== null && v.diastolic !== null) parts.push(t('history.bloodPressure', { sys: v.systolic, dia: v.diastolic }))
  if (v.pulse !== null) parts.push(t('history.pulse', { n: v.pulse }))
  if (v.spo2 !== null) parts.push(t('history.spo2', { n: v.spo2 }))
  if (v.temperature !== null) parts.push(t('history.temperature', { n: v.temperature.toFixed(1) }))
  if (v.weight !== null) parts.push(t('history.weight', { n: v.weight.toFixed(1) }))
  return parts.join(t('history.separator'))
}

/**
 * 体調の値を項目ごとに分けたもの（測った項目だけ）。一覧などで、項目ごとにアイコンと色を付けて並べるのに使う。
 * 例: [{ kind: 'systolic', text: '最高血圧 128' }, { kind: 'temperature', text: '体温 36.5℃' }]
 */
export function vitalsParts(v: VitalsValues, t: TFn): { kind: VitalKind; text: string }[] {
  const parts: { kind: VitalKind; text: string }[] = []
  if (v.systolic !== null) parts.push({ kind: 'systolic', text: t('history.systolic', { n: v.systolic }) })
  if (v.diastolic !== null) parts.push({ kind: 'diastolic', text: t('history.diastolic', { n: v.diastolic }) })
  if (v.pulse !== null) parts.push({ kind: 'pulse', text: t('history.pulse', { n: v.pulse }) })
  if (v.spo2 !== null) parts.push({ kind: 'spo2', text: t('history.spo2', { n: v.spo2 }) })
  if (v.temperature !== null) parts.push({ kind: 'temperature', text: t('history.temperature', { n: v.temperature.toFixed(1) }) })
  if (v.weight !== null) parts.push({ kind: 'weight', text: t('history.weight', { n: v.weight.toFixed(1) }) })
  return parts
}

/** 記録の見出し。頭痛なら「頭痛 3（痛い）」、服薬なら「ロキソニン 1錠」、体調なら「血圧 128/82 mmHg・体温 36.5℃」 */
export function recordTitle(r: UserRecord, t: TFn, lang: Lang): string {
  if (r.type === 'headache') return t('history.headache', { level: r.level, label: t(`level.${r.level}`) })
  if (r.type === 'vitals') return vitalsLabel(r, t)
  const name = localizeMedicineName(r.name, lang)
  return r.tablets === undefined ? name : `${name} ${tabletsLabel(r.tablets, t)}`
}
