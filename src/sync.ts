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
  getPhotoIds,
  markPhotoSynced,
  markRecordsSynced,
  putPhoto,
  updateRecords,
} from './db.ts'
import {
  deleteFile,
  downloadBlob,
  downloadText,
  ensureFolder,
  listFolderFiles,
  uploadFile,
} from './drive.ts'
import { forEachLimit } from './parallel.ts'
import { parseRecordFile } from './recordSchema.ts'
import {
  MONTH_FILE_RE,
  fileNameOf,
  mergeRecord,
  missingFromFile,
  photoFileName,
  serializeMonth,
} from './syncMerge.ts'
import { isMedicinesDirty, loadMedicines, saveMedicines, setMedicinesDirty } from './settings.ts'
import { parseSettings, planSettingsSync, serializeSettings } from './settingsMerge.ts'
import type { AppRecord } from './types.ts'

export interface SyncResult {
  /** ドライブの内容を端末に取り込んだ */
  changedLocal: boolean
  /** ドライブに送った記録の件数（「未同期」の件数の表示が変わる） */
  uploaded: number
}

const INDEX_KEY = 'headache-drive-index'
/** 薬の設定を置くファイル名 */
const SETTINGS_FILE = 'settings.json'
/** ドライブと同時に送受信する数の上限 */
const PARALLEL = 4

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
    // この端末に変更がある時は、前回から変わっていなくても読む。前回の同期の途中で薬を編集すると、取り込んだばかりの
    // 他の端末の変更が画面側の古い内容で上書きされていることがあり、そのまま送るとドライブからも消してしまうため
    if (settingsFile && (wasDirty || index[settingsFile.id] !== settingsFile.modifiedTime)) {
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

  // 1. 未アップロードの写真（記録より先に上げ、失敗したら記録も未同期のまま残す）。
  //    中身を読むのは、ドライブにまだ無いものだけ
  const photoIds = new Set(await getPhotoIds())
  const newPhotos = [...photoIds].filter((id) => !photoFiles.has(photoFileName(id)))
  await forEachLimit(newPhotos, PARALLEL, async (id) => {
    const photo = await getPhoto(id)
    if (!photo || photo.synced) return
    const name = photoFileName(id)
    const up = await uploadFile({ name, mimeType: 'image/jpeg', blob: photo.blob, parentId: folderId })
    photoFiles.set(name, up.id)
    await markPhotoSynced(id)
  })

  // 2. 前回から変わった月ファイルを取り込む。古い形の記録は今の形に直し（upgradeRecord）、次の手順で書き戻す
  const monthFiles = files.filter((f) => MONTH_FILE_RE.test(f.name))
  /** ファイルID → このバージョンでは読めない記録（新しいバージョンのもの）。書き直す時に、そのまま残す */
  const preservedById = new Map<string, unknown[]>()
  /** 前にも取り込んだことがあり、今回変わっていたファイルの、名前 → いま入っている記録の ID */
  const rewritten = new Map<string, Set<string>>()
  try {
    await forEachLimit(
      monthFiles.filter((f) => index[f.id] !== f.modifiedTime),
      PARALLEL,
      async (f) => {
        const parsed = parseRecordFile(await downloadText(f.id))
        preservedById.set(f.id, parsed.preserved)
        const fromRemote: AppRecord[] = []
        await updateRecords(parsed.records, (current, remote) => {
          const merged = mergeRecord(current, remote, parsed.upgradedIds.has(remote.id))
          if (merged.record && merged.fromRemote) fromRemote.push(merged.record)
          return merged.record
        })
        if (fromRemote.length > 0) changedLocal = true
        for (const r of fromRemote) {
          if (r.deleted && r.type === 'medication' && r.photoId) await deletePhoto(r.photoId)
        }
        if (index[f.id] !== undefined) {
          const ids = rewritten.get(f.name) ?? new Set()
          for (const r of parsed.records) ids.add(r.id)
          rewritten.set(f.name, ids)
        }
        index[f.id] = f.modifiedTime
      },
    )

    // 2台が同時に書くと、後から書いた端末の内容だけが残り、もう一方が送った記録がドライブから消える。
    // 送ったはずの記録がファイルに無ければ、未同期に戻して、次の手順で書き戻す
    if (rewritten.size > 0) {
      const missing = missingFromFile(await getAllRecords(), rewritten)
      await updateRecords(missing, (current) => (current?.synced ? { ...current, synced: false } : null))
    }
  } catch (e) {
    // 書き戻しの確認まで終わっていないファイルは、次回もう一度確かめる
    for (const f of monthFiles) if (rewritten.has(f.name)) index[f.id] = ''
    throw e
  } finally {
    saveIndex(index)
  }

  // 3. 未同期の記録がある月のファイルを書き出す。古いバージョンが知らない種類の記録は .v2.json に分けて置き、
  //    古いバージョンが書き直しても消えないようにする（recordSchema.ts）
  const all = await getAllRecords()
  const byFile = new Map<string, AppRecord[]>()
  for (const r of all) {
    const name = fileNameOf(r)
    const list = byFile.get(name)
    if (list) list.push(r)
    else byFile.set(name, [r])
  }
  const dirtyFiles = [...byFile].filter(([, inFile]) => inFile.some((r) => !r.synced))
  await forEachLimit(dirtyFiles, PARALLEL, async ([name, inFile]) => {
    const existing = monthFiles.find((f) => f.name === name)
    // 新しいバージョンが書いた、このバージョンでは読めない記録を消さないよう、書き直す前に取り出しておく
    const preserved =
      existing && (preservedById.get(existing.id) ?? parseRecordFile(await downloadText(existing.id)).preserved)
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
    await markRecordsSynced(pending)
    uploaded += pending.length
  })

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
  const wanted = all.flatMap((r) => {
    if (r.type !== 'medication' || r.deleted || !r.photoId || photoIds.has(r.photoId)) return []
    const fileId = photoFiles.get(photoFileName(r.photoId))
    return fileId ? [{ id: r.photoId, fileId }] : []
  })
  await forEachLimit(wanted, PARALLEL, async ({ id, fileId }) => {
    await putPhoto({ id, blob: await downloadBlob(fileId), synced: true })
    changedLocal = true
  })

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
