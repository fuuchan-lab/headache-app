import { useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n.ts'
import { EMPTY_VITALS_INPUT, parseVitals, type VitalsInput, type VitalsValues } from '../vitals.ts'
import { StickyNoteField } from './StickyNoteField.tsx'
import { VitalsFields, VitalsMessage } from './VitalsFields.tsx'
import { VitalsPhotoReader } from './VitalsPhotoReader.tsx'
import { applyReading } from '../scan/vitalsReading.ts'
import { WhenField } from './WhenField.tsx'

interface Props {
  /** ts は記録する日時。指定がなければ、記録する時の現在時刻 */
  onSave: (values: VitalsValues, note: string, ts: number) => Promise<void>
}

/** 体調（血圧・脈拍・SpO2・体温・体重）の記録。測ったものだけ入れればよい。測定器の写真から読み取って入れることもできる */
export function VitalsForm({ onSave }: Props) {
  const { t } = useI18n()
  const [input, setInput] = useState<VitalsInput>(EMPTY_VITALS_INPUT)
  const [note, setNote] = useState('')
  /** 過去にさかのぼって記録する日時。null なら指定なし（現在時刻で記録する） */
  const [customAt, setCustomAt] = useState<number | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  /** 過去の気圧を調べる間の連続タップで、二重に登録しないための印 */
  const savingRef = useRef(false)

  const parsed = parseVitals(input)

  const submit = async () => {
    if (!parsed.ok || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await onSave(parsed.values, note.trim(), customAt ?? Date.now())
    } finally {
      savingRef.current = false
      setSaving(false)
    }
    setInput(EMPTY_VITALS_INPUT)
    setNote('')
    setCustomAt(null)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  return (
    <section className="card">
      <h2 className="form-title">{t('vitals.title')}</h2>
      <VitalsPhotoReader onRead={(values) => setInput((prev) => applyReading(prev, values))} />
      <VitalsFields value={input} onChange={setInput} />
      <VitalsMessage parsed={parsed} />
      <StickyNoteField value={note} onChange={setNote} placeholder={t('vitals.notePlaceholder')} />
      <WhenField value={customAt} onChange={setCustomAt} />
      <button className="primary" disabled={!parsed.ok || saving} onClick={submit}>
        {t('vitals.save')}
      </button>
      {saved && <p className="ok">{t('vitals.saved')}</p>}
    </section>
  )
}
