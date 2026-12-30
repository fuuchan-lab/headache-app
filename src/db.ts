import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { sameContent, upgradeRecord } from './recordSchema.ts'
import type { AppRecord, PhotoRecord } from './types.ts'

/** 端末ごとの印（synced）を除いた形。アップデートで中身が変わったかを比べるのに使う */
function toRemoteShape(raw: Record<string, unknown>): Record<string, unknown> {
  const { synced: _synced, ...rest } = raw
  return rest
}

interface HeadacheDB extends DBSchema {
  records: {
    key: string
    value: AppRecord
    indexes: { 'by-ts': number }
  }
  photos: {
    key: string
    value: PhotoRecord
  }
}

let dbPromise: Promise<IDBPDatabase<HeadacheDB>> | null = null

function getDB() {
  dbPromise ??= openDB<HeadacheDB>('headache-app', 3, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const records = db.createObjectStore('records', { keyPath: 'id' })
        records.createIndex('by-ts', 'ts')
        db.createObjectStore('photos', { keyPath: 'id' })
      }
      if (oldVersion >= 1 && oldVersion < 3) {
        // 古いバージョンで記録したデータを、今の形にそろえる（recordSchema.ts の upgradeRecord）。
        // 同期用の createdAt / updatedAt が無い記録（v1）には付ける。形が変わった記録は、次の同期でドライブにも書き戻す
        let cursor = await tx.objectStore('records').openCursor()
        while (cursor) {
          const raw = cursor.value as unknown as Record<string, unknown>
          const upgraded = upgradeRecord(raw)
          if (upgraded && !sameContent(upgraded, toRemoteShape(raw))) {
            await cursor.update({ ...upgraded, synced: false } as AppRecord)
          }
          cursor = await cursor.continue()
        }
      }
    },
  })
  return dbPromise
}

/** 削除済みを含む全記録（新しい順）。同期で使う */
export async function getAllRecords(): Promise<AppRecord[]> {
  const db = await getDB()
  const all = await db.getAllFromIndex('records', 'by-ts')
  return all.reverse()
}

export async function putRecord(record: AppRecord) {
  const db = await getDB()
  await db.put('records', record)
}

/**
 * いま端末にある記録を見ながら、まとめて書き換える。1つのトランザクションで読んで書くので速く、
 * 通信を待っている間に利用者が編集した内容を、古い内容で上書きすることもない。
 * decide は、保存する記録を返す（null なら何もしない）。保存した記録を返す
 */
export async function updateRecords<T extends { id: string }>(
  items: readonly T[],
  decide: (current: AppRecord | undefined, item: T) => AppRecord | null,
): Promise<AppRecord[]> {
  const db = await getDB()
  const tx = db.transaction('records', 'readwrite')
  const saved: AppRecord[] = []
  for (const item of items) {
    const next = decide(await tx.store.get(item.id), item)
    if (!next) continue
    void tx.store.put(next)
    saved.push(next)
  }
  await tx.done
  return saved
}

/**
 * 気圧の自動記録を残す。直前の自動記録の時刻を見て、残すかどうかを shouldLog で決める。
 * 確かめるのと書くのを1つのトランザクションで行い、同時に呼ばれても二重に残さない。残したら true
 */
export async function putPressureIf(record: AppRecord, shouldLog: (lastTs: number | null) => boolean): Promise<boolean> {
  const db = await getDB()
  const tx = db.transaction('records', 'readwrite')
  // 新しい順にたどり、最初に見つかった自動記録で止める（全件は読まない）
  let cursor = await tx.store.index('by-ts').openCursor(null, 'prev')
  while (cursor && (cursor.value.deleted || cursor.value.type !== 'pressure')) cursor = await cursor.continue()
  const log = shouldLog(cursor?.value.ts ?? null)
  if (log) void tx.store.put(record)
  await tx.done
  return log
}

/** 削除は印を付けるだけにして、同期で他の端末にも伝える。写真はこの端末から消す */
export async function softDeleteRecord(record: AppRecord) {
  const db = await getDB()
  await db.put('records', { ...record, deleted: true, updatedAt: Date.now(), synced: false })
  if (record.type === 'medication' && record.photoId) {
    await db.delete('photos', record.photoId)
  }
}

/** 同期の間に編集されていなければ、同期済みにする */
export async function markRecordsSynced(items: { id: string; updatedAt: number }[]) {
  await updateRecords(items, (cur, { updatedAt }) => (cur?.updatedAt === updatedAt ? { ...cur, synced: true } : null))
}

export async function putPhoto(photo: PhotoRecord) {
  const db = await getDB()
  await db.put('photos', photo)
}

export async function getPhoto(id: string): Promise<PhotoRecord | undefined> {
  const db = await getDB()
  return db.get('photos', id)
}

/** 端末にある写真の ID。写真の中身は読まないので、枚数が多くても軽い */
export async function getPhotoIds(): Promise<string[]> {
  const db = await getDB()
  return db.getAllKeys('photos')
}

export async function markPhotoSynced(id: string) {
  const db = await getDB()
  const cur = await db.get('photos', id)
  if (cur) await db.put('photos', { ...cur, synced: true })
}

export async function deletePhoto(id: string) {
  const db = await getDB()
  await db.delete('photos', id)
}
