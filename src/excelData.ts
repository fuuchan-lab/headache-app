/** Excel に書き出す表の中身を作る。ライブラリに依存しない部分（テストしやすいよう分けている） */
import type { Lang, TFn } from './i18n/context.ts'
import { localizeMedicineName } from './medicineNames.ts'
import type { AppRecord } from './types.ts'
import { VITAL_COLORS, VITAL_KINDS, type VitalKind } from './vitalKinds.ts'

interface Cell {
  value: string | number | Date
  format?: string
  fontWeight?: 'bold'
  /** 文字の色 */
  color?: string
  backgroundColor?: string
  align?: 'left' | 'center' | 'right'
  wrap?: boolean
  alignVertical?: 'top' | 'center' | 'bottom'
}

/** 空のセルは null */
type Row = (Cell | null)[]

export interface SheetContent {
  data: Row[]
  columns: { width: number }[]
}

const DATE_FORMAT = 'yyyy/mm/dd hh:mm'
const HEADER_BG = '#ccfbf1'

const header = (labels: string[]): Row =>
  labels.map((value) => ({ value, fontWeight: 'bold', backgroundColor: HEADER_BG, align: 'center' }))

const num = (value: number | null | undefined, format?: string): Cell | null =>
  value === null || value === undefined ? null : { value, format, align: 'right' }
/**
 * 日時のセル。Excel には時刻だけが入り、タイムゾーンの情報がない。ライブラリは Date を UTC として書くので、
 * 端末のローカル時刻（年月日時分）がそのままセルに表示されるよう、UTC の値としてその年月日時分を持つ Date にする。
 */
const when = (ts: number): Cell => {
  const d = new Date(ts)
  const asUtc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()))
  return { value: asUtc, format: DATE_FORMAT, align: 'left' }
}

/** 記録（頭痛・服薬）の一覧。古い順 */
export function recordsSheet(records: AppRecord[], t: TFn, lang: Lang = 'ja'): SheetContent {
  const rows = records
    .filter((r) => !r.deleted)
    .sort((a, b) => a.ts - b.ts)
    .flatMap((r): Row[] => {
      if (r.type === 'headache') {
        return [
          [
            when(r.ts),
            { value: t('xlsx.typeHeadache') },
            num(r.level),
            { value: t(`level.${r.level}`) },
            null,
            null,
            num(r.pressure, '0.0'),
            note(r.note),
            null,
            num(r.lat, '0.0000'),
            num(r.lon, '0.0000'),
          ],
        ]
      }
      if (r.type === 'medication') {
        return [
          [
            when(r.ts),
            { value: t('xlsx.typeMedication') },
            null,
            null,
            { value: localizeMedicineName(r.name, lang) },
            num(r.tablets),
            num(r.pressure, '0.0'),
            note(r.note),
            r.photoId ? { value: t('xlsx.photoYes'), align: 'center' } : null,
            num(r.lat, '0.0000'),
            num(r.lon, '0.0000'),
          ],
        ]
      }
      return []
    })

  return {
    data: [
      header([
        t('xlsx.colTime'),
        t('xlsx.colType'),
        t('xlsx.colLevel'),
        t('xlsx.colSeverity'),
        t('xlsx.colMedicine'),
        t('xlsx.colTablets'),
        t('xlsx.colPressure'),
        t('xlsx.colNote'),
        t('xlsx.colPhoto'),
        t('xlsx.colLat'),
        t('xlsx.colLon'),
      ]),
      ...rows,
    ],
    columns: [
      { width: 18 },
      { width: 10 },
      { width: 14 },
      { width: 14 },
      { width: 16 },
      { width: 9 },
      { width: 14 },
      { width: 36 },
      { width: 8 },
      { width: 11 },
      { width: 11 },
    ],
  }
}

/** 体調の項目のセルの文字を、アプリと同じ項目の色にする */
function colored(kind: VitalKind, cell: Cell | null): Cell | null {
  return cell && { ...cell, color: VITAL_COLORS[kind] }
}

/** 付箋メモは複数行のことがあるので、セルの中で折り返して表示する */
function note(value: string): Cell | null {
  return value === '' ? null : { value, wrap: true, alignVertical: 'top' }
}

/** 体調（血圧・脈拍・SpO2・体温・体重）の記録。古い順。測らなかった項目は空欄 */
export function vitalsSheet(records: AppRecord[], t: TFn): SheetContent {
  const rows = records
    .flatMap((r) => (!r.deleted && r.type === 'vitals' ? [r] : []))
    .sort((a, b) => a.ts - b.ts)
    .map((r): Row => [
      when(r.ts),
      colored('systolic', num(r.systolic)),
      colored('diastolic', num(r.diastolic)),
      colored('pulse', num(r.pulse)),
      colored('spo2', num(r.spo2)),
      colored('temperature', num(r.temperature, '0.0')),
      colored('weight', num(r.weight, '0.0')),
      num(r.pressure, '0.0'),
      note(r.note),
      num(r.lat, '0.0000'),
      num(r.lon, '0.0000'),
    ])

  const head = header([
    t('xlsx.colTime'),
    t('xlsx.colSystolic'),
    t('xlsx.colDiastolic'),
    t('xlsx.colPulse'),
    t('xlsx.colSpo2'),
    t('xlsx.colTemperature'),
    t('xlsx.colWeight'),
    t('xlsx.colPressure'),
    t('xlsx.colNote'),
    t('xlsx.colLat'),
    t('xlsx.colLon'),
  ])
  VITAL_KINDS.forEach((kind, i) => {
    head[i + 1] = colored(kind, head[i + 1])
  })

  return {
    data: [head, ...rows],
    columns: [
      { width: 18 },
      { width: 14 },
      { width: 14 },
      { width: 12 },
      { width: 10 },
      { width: 10 },
      { width: 10 },
      { width: 14 },
      { width: 36 },
      { width: 11 },
      { width: 11 },
    ],
  }
}

/** アプリを開いた時に自動で残した気圧の記録。古い順 */
export function pressureSheet(records: AppRecord[], t: TFn): SheetContent {
  const rows = records
    .filter((r) => !r.deleted && r.type === 'pressure')
    .sort((a, b) => a.ts - b.ts)
    .map((r): Row => [when(r.ts), num(r.pressure, '0.0'), num(r.lat, '0.0000'), num(r.lon, '0.0000')])

  return {
    data: [header([t('xlsx.colTime'), t('xlsx.colPressure'), t('xlsx.colLat'), t('xlsx.colLon')]), ...rows],
    columns: [{ width: 18 }, { width: 14 }, { width: 11 }, { width: 11 }],
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** ファイル名に使う日時。例: 20260921-0015（端末のローカル時刻。Windows のファイル名に使えない : は入れない） */
function timestamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
}

/** 書き出す Excel のファイル名。例: Headache_20260921-0015.xlsx */
export function exportFileName(d: Date): string {
  return `Headache_${timestamp(d)}.xlsx`
}

/** 書き出し（Excel・写真・JSONデータ）をまとめる、ドライブのフォルダー名・ZIP のファイル名（拡張子なし）。例: Headache_20260921-0015 */
export function exportPackageName(d: Date): string {
  return `Headache_${timestamp(d)}`
}
