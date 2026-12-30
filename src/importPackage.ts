/**
 * 前に書き出したデータ（Google ドライブのフォルダー・ZIP・Excel）を読み込み、この端末の記録に戻す（LeadLog と同じ方法）。
 *
 * データ（headache-data.json）は、ドライブの同期で使う月別ファイルと同じ形式（syncMerge.ts）なので、
 * そのまま読める。この端末に無い記録か、読み込む方が新しい記録だけ取り込み、次の同期でドライブにも反映する。
 * 服薬の写真は、同じフォルダー・ZIP にあれば一緒に取り込む（Excel には写真が入っていないので、データだけ）。
 */
import { getAllRecords, getPhotoIds, putPhoto, updateRecords } from './db.ts'
import { downloadBlob, downloadText, listFolderFiles } from './drive.ts'
import { readExcelData } from './excelPackage.ts'
import { mergeImported, PACKAGE_DATA_FILE, parseMonthFile, photoFileName } from './syncMerge.ts'
import { readZip } from './zip.ts'

export interface ImportResult {
  /** 新しく取り込んだ・更新した記録の件数（気圧の自動記録を除く） */
  imported: number
  /** 一緒に取り込んだ服薬の写真の枚数 */
  photos: number
}

/** 読み込めるデータ（headache-data.json・頭痛ログの Excel）が見つからない */
export class ImportDataMissingError extends Error {
  constructor() {
    super('import-data-missing')
  }
}

async function applyImport(dataText: string, findPhoto: (photoId: string) => Promise<Blob | null>): Promise<ImportResult> {
  let remote
  try {
    remote = parseMonthFile(dataText)
  } catch {
    throw new ImportDataMissingError()
  }
  const local = new Map((await getAllRecords()).map((r) => [r.id, r]))
  const photoIds = new Set(await getPhotoIds())
  let photos = 0
  for (const r of remote) {
    const record = mergeImported(local.get(r.id), r)
    if (!record) continue
    // 写真がこの端末に無ければ、同じフォルダー・ZIP から取り込む（無ければ、ドライブの同期で届くこともあるので ID は残す）
    if (record.type === 'medication' && record.photoId && !photoIds.has(record.photoId)) {
      const blob = await findPhoto(record.photoId)
      if (blob) {
        await putPhoto({ id: record.photoId, blob, synced: false })
        photoIds.add(record.photoId)
        photos++
      }
    }
  }
  const saved = await updateRecords(remote, mergeImported)
  return { imported: saved.filter((r) => r.type !== 'pressure').length, photos }
}

/** ドライブの、書き出しごとのフォルダー（Headache_YYYYMMDD-HHMM）から読み込む */
export async function importFromDriveFolder(folderId: string): Promise<ImportResult> {
  const files = await listFolderFiles(folderId)
  const dataFile = files.find((f) => f.name === PACKAGE_DATA_FILE)
  if (!dataFile) throw new ImportDataMissingError()
  const photoIds = new Map(files.filter((f) => f.name.startsWith('photo-')).map((f) => [f.name, f.id]))
  return applyImport(await downloadText(dataFile.id), async (photoId) => {
    const fileId = photoIds.get(photoFileName(photoId))
    return fileId ? downloadBlob(fileId) : null
  })
}

/** この端末に保存した ZIP、または頭痛ログが書き出した Excel (.xlsx) から読み込む */
export async function importFromFile(file: Blob): Promise<ImportResult> {
  let entries
  try {
    entries = await readZip(file)
  } catch {
    throw new ImportDataMissingError()
  }
  // Excel は非表示シートのデータを使う（写真は入っていない）
  if (entries.some((e) => e.name === 'xl/workbook.xml')) {
    const dataText = readExcelData(entries)
    if (!dataText) throw new ImportDataMissingError()
    return applyImport(dataText, async () => null)
  }
  const dataEntry = entries.find((e) => e.name === PACKAGE_DATA_FILE)
  if (!dataEntry) throw new ImportDataMissingError()
  const photos = new Map(entries.filter((e) => e.name.startsWith('photo-')).map((e) => [e.name, e.data]))
  return applyImport(new TextDecoder().decode(dataEntry.data), async (photoId) => {
    const data = photos.get(photoFileName(photoId))
    return data ? new Blob([data.slice()], { type: 'image/jpeg' }) : null
  })
}
