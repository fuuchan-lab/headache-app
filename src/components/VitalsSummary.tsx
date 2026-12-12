import { vitalsParts } from '../format.ts'
import { useI18n } from '../i18n/useI18n.ts'
import type { VitalsValues } from '../vitals.ts'
import { VitalIcon } from './VitalIcon.tsx'

/** 体調の記録の値を、項目ごとのアイコンと色で並べる（データ一覧・記録のポップアップ） */
export function VitalsSummary({ values }: { values: VitalsValues }) {
  const { t } = useI18n()
  return (
    <span className="vitals-chips">
      {vitalsParts(values, t).map((p) => (
        <span key={p.kind} className={`vital-chip vital-${p.kind}`}>
          <VitalIcon kind={p.kind} size={16} />
          {p.text}
        </span>
      ))}
    </span>
  )
}
