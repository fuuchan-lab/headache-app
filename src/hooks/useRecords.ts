import { useCallback, useEffect, useMemo, useState } from 'react'
import { getAllRecords, putPhoto, putPressureIf, putRecord, softDeleteRecord, updateRecords } from '../db.ts'
import { shouldLogPressure } from '../pressureLog.ts'
import type { AppRecord, HeadacheLevel, MedicationRecord } from '../types.ts'
import type { VitalsValues } from '../vitals.ts'

export interface Snapshot {
  pressure: number | null
  lat: number | null
  lon: number | null
}

/** 新しく作る記録に共通の項目。ts は記録の日時、createdAt は実際に作った時刻 */
function stamps(ts: number) {
  const now = Date.now()
  return { id: crypto.randomUUID(), ts, createdAt: now, updatedAt: now, synced: false }
}

export function useRecords() {
  /** 削除済みを含む全記録。同期の対象 */
  const [all, setAll] = useState<AppRecord[]>([])

  const reload = useCallback(async () => {
    setAll(await getAllRecords())
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload()
  }, [reload])

  const records = useMemo(() => all.filter((r) => !r.deleted), [all])
  /** 未同期の記録の件数と、内容が変わったことを見分けるための文字列（同期のきっかけに使う） */
  const { unsyncedCount, unsyncedKey } = useMemo(() => {
    const unsynced = all.filter((r) => !r.synced)
    const latest = unsynced.reduce((max, r) => Math.max(max, r.updatedAt), 0)
    return { unsyncedCount: unsynced.length, unsyncedKey: unsynced.length > 0 ? `${unsynced.length}:${latest}` : null }
  }, [all])

  const addHeadache = useCallback(
    async (level: HeadacheLevel, note: string, ts: number, snap: Snapshot) => {
      await putRecord({ ...stamps(ts), type: 'headache', level, note, ...snap })
      await reload()
    },
    [reload],
  )

  const addMedication = useCallback(
    async (name: string, tablets: number, note: string, photo: Blob | null, ts: number, snap: Snapshot) => {
      let photoId: string | null = null
      if (photo) {
        photoId = crypto.randomUUID()
        await putPhoto({ id: photoId, blob: photo, synced: false })
      }
      const record: MedicationRecord = {
        ...stamps(ts),
        type: 'medication',
        name,
        tablets,
        note,
        photoId,
        ...snap,
      }
      await putRecord(record)
      await reload()
    },
    [reload],
  )

  const addVitals = useCallback(
    async (values: VitalsValues, note: string, ts: number, snap: Snapshot) => {
      await putRecord({ ...stamps(ts), type: 'vitals', ...values, note, ...snap })
      await reload()
    },
    [reload],
  )

  /** アプリを開いた時（画面に戻った時）の、その場所の気圧を記録する。二重記録だけ防ぐ */
  const logPressure = useCallback(
    async (snap: Snapshot) => {
      // 頭痛・服薬の記録に付いた気圧ではなく、開いた時の自動記録だけを見て、二重記録かどうか判断する
      const now = Date.now()
      const logged = await putPressureIf({ ...stamps(now), type: 'pressure', ...snap }, (last) => shouldLogPressure(last, now))
      if (logged) await reload()
    },
    [reload],
  )

  const update = useCallback(
    async (record: AppRecord) => {
      await putRecord({ ...record, updatedAt: Date.now(), synced: false })
      await reload()
    },
    [reload],
  )

  /** 薬の名前を変えた時に、過去の服薬の記録の薬名も新しい名前にする（同期の対象にもなる） */
  const renameMedication = useCallback(
    async (oldName: string, newName: string) => {
      const now = Date.now()
      await updateRecords(await getAllRecords(), (r) =>
        r?.type === 'medication' && !r.deleted && r.name === oldName
          ? { ...r, name: newName, updatedAt: now, synced: false }
          : null,
      )
      await reload()
    },
    [reload],
  )

  const remove = useCallback(
    async (record: AppRecord) => {
      await softDeleteRecord(record)
      await reload()
    },
    [reload],
  )

  return {
    records,
    unsyncedCount,
    unsyncedKey,
    reload,
    addHeadache,
    addMedication,
    addVitals,
    logPressure,
    update,
    renameMedication,
    remove,
  }
}
