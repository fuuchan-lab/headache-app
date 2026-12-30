/** 同期の「どちらを採用するか」などの純粋な処理。ブラウザ機能に依存しない */
import {
  fileKindOf,
  parseRecordFile,
  serializeRecordFile,
  type MonthFileKind,
  type RemoteRecord,
} from './recordSchema.ts'
import type { AppRecord } from './types.ts'

export type { RemoteRecord } from './recordSchema.ts'

/**
 * 記録の月別ファイル。records-YYYY-MM.json（古いバージョンも読む）と、
 * records-YYYY-MM.v2.json（古いバージョンが知らない種類の記録。recordSchema.ts）
 */
export const MONTH_FILE_RE = /^records-(\d{4}-\d{2})(\.v2)?\.json$/

/** 記録の作成時刻 (UTC) から月別ファイルの月を決める。作成時刻は変わらないので、日時を編集してもファイルは移らない */
export function monthOf(r: { createdAt: number }): string {
  return new Date(r.createdAt).toISOString().slice(0, 7)
}

export const monthFileName = (month: string, kind: MonthFileKind = 'legacy') =>
  kind === 'legacy' ? `records-${month}.json` : `records-${month}.v2.json`
/** 記録を置く月別ファイルの名前 */
export const fileNameOf = (r: { createdAt: number; type: string }) => monthFileName(monthOf(r), fileKindOf(r.type))

/**
 * ドライブに送ったはず（同期済み）なのに、ファイルに入っていない記録。
 * files は、ファイル名 → いま入っている記録の ID。ここに無いファイルの記録は調べない
 */
export function missingFromFile(records: AppRecord[], files: ReadonlyMap<string, ReadonlySet<string>>): AppRecord[] {
  return records.filter((r) => r.synced && files.get(fileNameOf(r))?.has(r.id) === false)
}

export const photoFileName = (id: string) => `photo-${id}.jpg`
/** 書き出し（Excel・写真・データ）の中の、記録のデータ。ドライブの月別ファイルと同じ形式 */
export const PACKAGE_DATA_FILE = 'headache-data.json'

export function toRemote(r: AppRecord): RemoteRecord {
  const { synced: _synced, ...rest } = r
  return rest
}

/** 記録のファイルの中身。preserved は、このバージョンで読めなかった記録（そのまま残す） */
export function serializeMonth(records: AppRecord[], preserved: unknown[] = []): string {
  return serializeRecordFile(records.map(toRemote), preserved)
}

/** 記録のファイルを読み、今の形にそろえた記録を返す。読めない記録は除き、ファイル全体が不正なら例外にする */
export function parseMonthFile(text: string): RemoteRecord[] {
  return parseRecordFile(text).records
}

export interface MergeOutcome {
  /** この端末に保存し直す記録。null なら何もしない */
  record: AppRecord | null
  /** ドライブ側の内容を取り込んだか（画面の更新が必要か） */
  fromRemote: boolean
}

/**
 * 書き出したデータを読み込む時の判断。この端末に無い記録か、読み込む方が新しい記録だけ取り込む。
 * 取り込んだ記録は未同期にして、次の同期でドライブにも送る。削除済みの記録は取り込まない
 */
export function mergeImported(local: AppRecord | undefined, imported: RemoteRecord): AppRecord | null {
  if (imported.deleted) return null
  if (local && local.updatedAt >= imported.updatedAt) return null
  return { ...imported, synced: false } as AppRecord
}

/**
 * 端末の記録とドライブの記録のうち、更新時刻が新しい方を採用する。
 * upgraded: ドライブの記録が古い形だった（今の形に直した）。その時は、次の同期で今の形で書き戻す
 */
export function mergeRecord(local: AppRecord | undefined, remote: RemoteRecord, upgraded = false): MergeOutcome {
  if (!local || remote.updatedAt > local.updatedAt) {
    return { record: { ...remote, synced: !upgraded } as AppRecord, fromRemote: true }
  }
  // ドライブ側が古い（別端末が古い内容で上書きした場合など）。もう一度アップロードして直す
  if (local.updatedAt > remote.updatedAt && local.synced) {
    return { record: { ...local, synced: false }, fromRemote: false }
  }
  // 中身は同じだが、ドライブのファイルが古い形のまま。今の形で書き戻す
  if (upgraded && local.updatedAt === remote.updatedAt && local.synced) {
    return { record: { ...local, synced: false }, fromRemote: false }
  }
  return { record: null, fromRemote: false }
}
