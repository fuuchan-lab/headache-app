import { useState } from 'react'
import { fromLocalInput, toLocalInput } from '../format.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { canonicalMedicineName } from '../medicineNames.ts'
import type { Medicine } from '../settings.ts'
import type { AppRecord, UserRecord } from '../types.ts'
import { LevelSlider } from './LevelSlider.tsx'
import { MedicineFields } from './MedicineFields.tsx'
import { StickyNoteField } from './StickyNoteField.tsx'
import { VitalsFields, VitalsMessage } from './VitalsFields.tsx'
import { EMPTY_VITALS_INPUT, parseVitals, toVitalsInput, type VitalsInput } from '../vitals.ts'

interface Props {
  record: UserRecord
  medicines: Medicine[]
  onSave: (updated: AppRecord) => Promise<void>
  onCancel: () => void
}

/** 履歴の1件を編集する（日時・頭痛レベル／薬・錠数／血圧・脈拍・体温・体重・メモ）。気圧と写真は記録時のまま */
export function RecordEditor({ record, medicines, onSave, onCancel }: Props) {
  const { t } = useI18n()
  const [when, setWhen] = useState(toLocalInput(record.ts))
  const [note, setNote] = useState(record.note)
  const [level, setLevel] = useState(record.type === 'headache' ? record.level : 0)
  const [name, setName] = useState(record.type === 'medication' ? record.name : '')
  const [tablets, setTablets] = useState(record.type === 'medication' ? (record.tablets ?? 1) : 1)
  const [vitals, setVitals] = useState<VitalsInput>(
    record.type === 'vitals' ? toVitalsInput(record) : EMPTY_VITALS_INPUT,
  )

  // 日時を変えていなければ、秒まで元のまま残す（入力欄は分までなので、同じ分の記録の順番が入れ替わってしまう）
  const entered = when === toLocalInput(record.ts) ? record.ts : fromLocalInput(when)
  const parsedVitals = parseVitals(vitals)
  const valid =
    entered !== null &&
    (record.type === 'headache' ||
      (record.type === 'medication' && name.trim() !== '') ||
      (record.type === 'vitals' && parsedVitals.ok))

  const submit = async () => {
    if (entered === null || !valid) return
    // 未来の日時は、記録する時（WhenField）と同じく、いまの時刻にそろえる
    const ts = entered === record.ts ? entered : Math.min(entered, Date.now())
    const common = { ts, note: note.trim(), synced: false }
    if (record.type === 'headache') await onSave({ ...record, ...common, level })
    else if (record.type === 'medication') {
      await onSave({ ...record, ...common, name: canonicalMedicineName(name), tablets })
    } else if (parsedVitals.ok) await onSave({ ...record, ...common, ...parsedVitals.values })
  }

  return (
    <div className="editor">
      <label className="field">
        {t('edit.when')}
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </label>
      {record.type === 'headache' && <LevelSlider value={level} onChange={setLevel} />}
      {record.type === 'medication' && (
        <MedicineFields
          medicines={medicines}
          name={name}
          tablets={tablets}
          onName={setName}
          onTablets={setTablets}
        />
      )}
      {record.type === 'vitals' && (
        <>
          <VitalsFields value={vitals} onChange={setVitals} />
          <VitalsMessage parsed={parsedVitals} />
        </>
      )}
      <div className="field">
        {t('edit.note')}
        <StickyNoteField value={note} onChange={setNote} />
      </div>
      <div className="row">
        <button className="link" onClick={onCancel}>
          {t('edit.cancel')}
        </button>
        <button className="primary" disabled={!valid} onClick={submit}>
          {t('edit.save')}
        </button>
      </div>
    </div>
  )
}
