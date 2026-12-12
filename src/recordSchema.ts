/**
 * 記録のデータの形（スキーマ）と、古い・新しいバージョンとの互換性。ブラウザ機能に依存しない（テストできる）。
 *
 * ■ 古いバージョンのアプリを壊さないための決まり
 * - 公開済みの古いバージョンは、ドライブの records-YYYY-MM.json を読む時に「知らない種類の記録」を捨て、
 *   自分の持っている記録だけでファイルを書き直す。そのため、古いバージョンが知らない種類の記録
 *   （LEGACY_TYPES 以外。例: 体調）は、古いバージョンが読まない別のファイル records-YYYY-MM.v2.json に置く。
 * - このバージョン以降は、ファイルにある「読めない記録」（もっと新しいバージョンが追加した種類など）を
 *   捨てずに、そのまま残して書き直す（preserved）。記録の中の知らない項目も、そのまま残す。
 *   こうしておけば、これから機能を追加しても、このバージョンのユーザーが新しい記録を壊すことはない。
 *
 * ■ 古いデータのアップデート
 * ドライブ・書き出したファイル・端末の中の古い形の記録は、upgradeRecord で今の形にそろえる
 * （足りない項目を補い、型の違う値を直す）。直した記録は、次の同期で新しい形でドライブに書き戻す。
 */
import type { AppRecord, HeadacheLevel } from './types.ts'

/** いまの記録ファイルの形のバージョン。1: 頭痛・服薬・気圧（最初の公開版から）、2: 体調（血圧・脈拍・SpO2・体温・体重）の記録を追加 */
export const FILE_VERSION = 2

/** 最初の公開版から使っている記録の種類。古いバージョンでも読める（records-YYYY-MM.json に置く） */
export const LEGACY_TYPES: ReadonlySet<string> = new Set(['headache', 'medication', 'pressure'])

/** このバージョンが分かる記録の種類 */
export const KNOWN_TYPES: ReadonlySet<string> = new Set([...LEGACY_TYPES, 'vitals'])

/** 記録の月別ファイル。v2 は、古いバージョンが知らない種類の記録を置くファイル */
export type MonthFileKind = 'legacy' | 'v2'

export const fileKindOf = (type: string): MonthFileKind => (LEGACY_TYPES.has(type) ? 'legacy' : 'v2')

/** 同期で端末ごとに持つ印（ドライブ・書き出しには含めない） */
type WithoutSynced<T> = T extends unknown ? Omit<T, 'synced'> : never
export type RemoteRecord = WithoutSynced<AppRecord>

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const finite = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const numOrNull = (x: unknown): number | null => {
  if (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x))) return Number(x)
  return finite(x)
}
const str = (x: unknown): string => (typeof x === 'string' ? x : '')

/**
 * どのバージョンの記録でも、今の形にそろえる。id・種類・日時が無い、または分からない種類の記録は null
 * （呼び出し側で、捨てずにそのまま残す）。記録の中の知らない項目は残す（新しいバージョンが追加した項目のため）
 */
export function upgradeRecord(raw: unknown): RemoteRecord | null {
  if (!isObj(raw)) return null
  const { id, type } = raw
  const ts = finite(raw.ts)
  if (typeof id !== 'string' || id === '' || typeof type !== 'string' || !KNOWN_TYPES.has(type) || ts === null) return null
  const { synced: _synced, ...rest } = raw
  // 同期の印が無い古い記録は、日時を作成・更新の時刻とみなす（端末の DB の移行と同じ）
  const createdAt = finite(raw.createdAt) ?? ts
  const base = {
    ...rest,
    id,
    ts,
    createdAt,
    updatedAt: finite(raw.updatedAt) ?? createdAt,
    pressure: numOrNull(raw.pressure),
    lat: numOrNull(raw.lat),
    lon: numOrNull(raw.lon),
  }
  if (raw.deleted === true) Object.assign(base, { deleted: true })
  else delete (base as { deleted?: unknown }).deleted

  switch (type) {
    case 'headache': {
      const level = Math.round(numOrNull(raw.level) ?? 0)
      return { ...base, type, level: Math.min(5, Math.max(0, level)) as HeadacheLevel, note: str(raw.note) }
    }
    case 'medication': {
      const tablets = numOrNull(raw.tablets)
      const record = {
        ...base,
        type,
        name: str(raw.name),
        note: str(raw.note),
        photoId: typeof raw.photoId === 'string' && raw.photoId !== '' ? raw.photoId : null,
      }
      // 錠数の記録機能を入れる前の記録には錠数が無い（無いまま残す）
      if (tablets !== null && tablets > 0) return { ...record, tablets }
      delete (record as { tablets?: unknown }).tablets
      return record
    }
    case 'vitals':
      return {
        ...base,
        type,
        systolic: numOrNull(raw.systolic),
        diastolic: numOrNull(raw.diastolic),
        pulse: numOrNull(raw.pulse),
        spo2: numOrNull(raw.spo2),
        temperature: numOrNull(raw.temperature),
        weight: numOrNull(raw.weight),
        note: str(raw.note),
      }
    default:
      return { ...base, type: 'pressure' }
  }
}

/** 中身を比べる（アップデートで変わったかを知るため。項目の順番の違いは無視する） */
export function sameContent(a: unknown, b: unknown): boolean {
  const canon = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(canon)
      : isObj(x)
        ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])]))
        : x
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b))
}

export interface ParsedRecordFile {
  /** 今の形にそろえた記録 */
  records: RemoteRecord[]
  /** 今の形に直すと中身が変わった記録の ID（古い形だった。次の同期で書き戻す） */
  upgradedIds: Set<string>
  /** このバージョンでは読めない記録（新しいバージョンが追加した種類など）。書き直す時に、そのまま残す */
  preserved: unknown[]
  /** ファイルの形のバージョン（書かれていない古いファイルは 1） */
  version: number
}

/** 記録のファイル（ドライブの月別ファイル・書き出しの headache-data.json）を読む。ファイル全体が不正なら例外 */
export function parseRecordFile(text: string): ParsedRecordFile {
  const data = JSON.parse(text) as unknown
  if (!isObj(data) || !Array.isArray(data.records)) throw new Error('invalid-records-file')
  const result: ParsedRecordFile = {
    records: [],
    upgradedIds: new Set(),
    preserved: [],
    version: finite(data.version) ?? 1,
  }
  for (const raw of data.records) {
    const record = upgradeRecord(raw)
    if (!record) {
      result.preserved.push(raw)
      continue
    }
    result.records.push(record)
    if (!sameContent(record, raw)) result.upgradedIds.add(record.id)
  }
  return result
}

/** 記録のファイルの中身を作る。preserved（このバージョンで読めない記録）は、そのまま末尾に残す */
export function serializeRecordFile(records: RemoteRecord[], preserved: unknown[] = []): string {
  const sorted = [...records].sort((a, b) => a.createdAt - b.createdAt)
  return JSON.stringify({ version: FILE_VERSION, records: [...sorted, ...preserved] })
}
