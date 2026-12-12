/**
 * 端末（IndexedDB）と Google ドライブの同期。
 *
 * ドライブのフォルダーには、記録を月別の JSON（records-YYYY-MM.json と、古いバージョンが知らない種類の
 * 記録を置く records-YYYY-MM.v2.json）、写真を photo-<id>.jpg で置く。
 * 各記録は updatedAt が新しい方を採用し、削除は deleted の印で伝える。
 *
 * 前提: 端末の DB には、これまでに見たドライブのファイルの内容（このバージョンで読める記録）がすべて入っている
 * （記録を端末から完全に消すことはない）。そのため、前回から変わっていないファイルは取得し直さない。
 * アップロードする月ファイルは端末の記録から作り、このバージョンで読めない記録（新しいバージョンのもの）は
 * ドライブのファイルから取り出して、そのまま残す。
 */
import {
  deletePhoto,
  getAllRecords,
  getPhoto,
  getUnsyncedPhotos,
  markPhotoSynced,
  markRecordsSynced,
  putPhoto,
  putRecord,
} from './db.ts'
import {
  deleteFile,
  downloadBlob,
  downloadText,
  ensureFolder,
  listFolderFiles,
  uploadFile,
} from './drive.ts'
import { fileKindOf, parseRecordFile } from './recordSchema.ts'
import {
  MONTH_FILE_RE,
  mergeRecord,
  monthFileName,
  monthOf,
  parseMonthFileName,
  photoFileName,
  serializeMonth,
} from './syncMerge.ts'
import { isMedicinesDirty, loadMedicines, saveMedicines, setMedicinesDirty } from './settings.ts'
import { parseSettings, planSettingsSync, serializeSettings } from './settingsMerge.ts'
import type { AppRecord } from './types.ts'

export interface SyncResult {
  /** ドライブの内容を端末に取り込んだ（画面の更新が必要） */
  changedLocal: boolean
  uploaded: number
}

const INDEX_KEY = 'headache-drive-index'
/** 薬の設定を置くファイル名 */
const SETTINGS_FILE = 'settings.json'

/** ドライブのファイルID → 前回取り込んだ時の更新時刻 */
function loadIndex(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(INDEX_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function saveIndex(index: Record<string, string>) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index))
  } catch {
    // 保存できなければ次回は全ファイルを取り込み直すだけ
  }
}

export function clearSyncIndex() {
  try {
    localStorage.removeItem(INDEX_KEY)
  } catch {
    // 無視
  }
}

async function doSync(): Promise<SyncResult> {
  const folderId = await ensureFolder()
  const files = await listFolderFiles(folderId)
  const index = loadIndex()
  let changedLocal = false
  let uploaded = 0

  // 0. 薬の設定（settings.json）。薬ごとに更新時刻の新しい方を採用して合わせる
  const settingsFile = files.find((f) => f.name === SETTINGS_FILE)
  const wasDirty = isMedicinesDirty()
  setMedicinesDirty(false) // 同期している間に、この端末で新しく変更された分を取りこぼさないよう、先に外しておく
  try {
    let remoteMedicines = null
    if (settingsFile && index[settingsFile.id] !== settingsFile.modifiedTime) {
      remoteMedicines = parseSettings(await downloadText(settingsFile.id))
    }
    const plan = planSettingsSync(loadMedicines(), remoteMedicines, settingsFile !== undefined, wasDirty)
    if (plan.saveLocal) {
      saveMedicines(plan.merged)
      changedLocal = true
    }
    if (plan.upload) {
      const up = await uploadFile({
        id: settingsFile?.id,
        name: SETTINGS_FILE,
        mimeType: 'application/json',
        blob: new Blob([serializeSettings(plan.merged)], { type: 'application/json' }),
        parentId: folderId,
      })
      index[up.id] = up.modifiedTime
    } else if (settingsFile && remoteMedicines) {
      index[settingsFile.id] = settingsFile.modifiedTime
    }
    saveIndex(index)
  } catch (e) {
    if (wasDirty) setMedicinesDirty(true) // 送れなかった変更は、次の同期でもう一度送る
    throw e
  }

  const photoFiles = new Map(files.filter((f) => f.name.startsWith('photo-')).map((f) => [f.name, f.id]))

  // 1. 未アップロードの写真（記録より先に上げ、失敗したら記録も未同期のまま残す）
  for (const photo of await getUnsyncedPhotos()) {
    const name = photoFileName(photo.id)
    if (!photoFiles.has(name)) {
      const up = await uploadFile({ name, mimeType: 'image/jpeg', blob: photo.blob, parentId: folderId })
      photoFiles.set(name, up.id)
    }
    await markPhotoSynced(photo.id)
  }

  // 2. 前回から変わった月ファイルを取り込む。古い形の記録は今の形に直し（upgradeRecord）、次の手順で書き戻す
  const monthFiles = files.filter((f) => MONTH_FILE_RE.test(f.name))
  const local = new Map((await getAllRecords()).map((r) => [r.id, r]))
  /** ファイル名 → このバージョンでは読めない記録（新しいバージョンのもの）。書き直す時に、そのまま残す */
  const preservedByFile = new Map<string, unknown[]>()
  for (const f of monthFiles) {
    if (index[f.id] === f.modifiedTime) continue
    const parsed = parseRecordFile(await downloadText(f.id))
    preservedByFile.set(f.name, parsed.preserved)
    for (const remote of parsed.records) {
      const { record, fromRemote } = mergeRecord(local.get(remote.id), remote, parsed.upgradedIds.has(remote.id))
      if (!record) continue
      await putRecord(record)
      local.set(record.id, record)
      if (fromRemote) {
        changedLocal = true
        if (record.deleted && record.type === 'medication' && record.photoId) await deletePhoto(record.photoId)
      }
    }
    index[f.id] = f.modifiedTime
  }
  saveIndex(index)

  // 3. 未同期の記録がある月のファイルを書き出す。古いバージョンが知らない種類の記録は .v2.json に分けて置き、
  //    古いバージョンが書き直しても消えないようにする（recordSchema.ts）
  const all: AppRecord[] = [...local.values()]
  const dirtyFiles = new Set(all.filter((r) => !r.synced).map((r) => monthFileName(monthOf(r), fileKindOf(r.type))))
  for (const name of dirtyFiles) {
    const target = parseMonthFileName(name)!
    const inFile = all.filter((r) => monthOf(r) === target.month && fileKindOf(r.type) === target.kind)
    const existing = monthFiles.find((f) => f.name === name)
    // 新しいバージョンが書いた、このバージョンでは読めない記録を消さないよう、書き直す前に取り出しておく
    let preserved = preservedByFile.get(name)
    if (existing && preserved === undefined) preserved = parseRecordFile(await downloadText(existing.id)).preserved
    const up = await uploadFile({
      id: existing?.id,
      name,
      mimeType: 'application/json',
      blob: new Blob([serializeMonth(inFile, preserved)], { type: 'application/json' }),
      parentId: folderId,
    })
    index[up.id] = up.modifiedTime
    saveIndex(index)
    const pending = inFile.filter((r) => !r.synced)
    await markRecordsSynced(pending.map((r) => ({ id: r.id, updatedAt: r.updatedAt })))
    uploaded += pending.length
  }

  // 4. 削除した記録の写真をドライブから消す
  for (const r of all) {
    if (r.type !== 'medication' || !r.deleted || !r.photoId) continue
    const name = photoFileName(r.photoId)
    const id = photoFiles.get(name)
    if (!id) continue
    try {
      await deleteFile(id)
    } catch {
      // すでに消えている場合など。次回また試す必要はない
    }
    photoFiles.delete(name)
  }

  // 5. 他の端末で撮った写真を取り込む
  for (const r of all) {
    if (r.type !== 'medication' || r.deleted || !r.photoId) continue
    const id = photoFiles.get(photoFileName(r.photoId))
    if (!id || (await getPhoto(r.photoId))) continue
    await putPhoto({ id: r.photoId, blob: await downloadBlob(id), synced: true })
    changedLocal = true
  }

  return { changedLocal, uploaded }
}

let running: Promise<SyncResult> | null = null
let rerun = false

/**
 * 同期する。実行中に呼ばれた場合は、いまの同期の後にもう一度だけ実行する
 * （同期中に増えた記録を取りこぼさないため）。
 */
export function syncNow(): Promise<SyncResult> {
  if (running) {
    rerun = true
    return running
  }
  running = (async () => {
    try {
      let result = await doSync()
      while (rerun) {
        rerun = false
        const next = await doSync()
        result = { changedLocal: result.changedLocal || next.changedLocal, uploaded: result.uploaded + next.uploaded }
      }
      return result
    } finally {
      running = null
      rerun = false
    }
  })()
  return running
}
