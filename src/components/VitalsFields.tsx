import type { MessageKey } from '../i18n/messages.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { VitalKind } from '../vitalKinds.ts'
import type { VitalsInput, VitalsParse } from '../vitals.ts'
import { VitalIcon } from './VitalIcon.tsx'

interface Props {
  value: VitalsInput
  onChange: (value: VitalsInput) => void
}

/** 血圧（最高・最低）・脈拍・SpO2・体温・体重の入力欄。体調の記録・編集で共通。どれも任意 */
export function VitalsFields({ value, onChange }: Props) {
  const { t } = useI18n()
  const field = (key: VitalKind, label: MessageKey, placeholder: string, decimal = false) => (
    <label className={`field grow vital-field vital-${key}`}>
      <span className="vital-label">
        <VitalIcon kind={key} />
        {t(label)}
      </span>
      <input
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        autoComplete="off"
        maxLength={5}
        placeholder={placeholder}
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      />
    </label>
  )

  return (
    <>
      <div className="two">
        {field('systolic', 'vitals.systolic', '120')}
        {field('diastolic', 'vitals.diastolic', '80')}
        {field('pulse', 'vitals.pulse', '70')}
      </div>
      <div className="two">
        {field('spo2', 'vitals.spo2', '98')}
        {field('temperature', 'vitals.temperature', '36.5', true)}
        {field('weight', 'vitals.weight', '60.0', true)}
      </div>
    </>
  )
}

/** 入力の注意。正しくない値はエラー、血圧が片方だけの時は（入力の途中のことが多いので）控えめな案内 */
export function VitalsMessage({ parsed }: { parsed: VitalsParse }) {
  const { t } = useI18n()
  if (parsed.ok || parsed.reason === 'empty') return null
  if (parsed.reason === 'bpIncomplete') return <p className="muted small">{t('vitals.bpIncomplete')}</p>
  return <p className="error">{t('vitals.invalid')}</p>
}
