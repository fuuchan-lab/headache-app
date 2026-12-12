import type { ReactNode } from 'react'
import type { VitalKind } from '../vitalKinds.ts'

interface Props {
  kind: VitalKind
  size?: number
}

/**
 * 体調の項目のアイコン。色は親の文字色（currentColor）を使うので、.vital-<kind> の中に置くと項目の色になる。
 * 最高血圧: 血のしずく＋上向きの矢印、最低血圧: しずく＋下向きの矢印、脈拍: ハートと心電図、
 * SpO2: 「O₂」、体温: 体温計、体重: 体重計
 */
export function VitalIcon({ kind, size = 18 }: Props) {
  return (
    <svg
      className="vital-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[kind]}
    </svg>
  )
}

const DROP = 'M12 2.5c3.3 4.3 6.5 8 6.5 11.8a6.5 6.5 0 0 1-13 0c0-3.8 3.2-7.5 6.5-11.8z'

const SHAPES: Record<VitalKind, ReactNode> = {
  systolic: (
    <>
      <path d={DROP} />
      <path d="M12 18v-6.5M9.4 14.1 12 11.5l2.6 2.6" />
    </>
  ),
  diastolic: (
    <>
      <path d={DROP} />
      <path d="M12 11v6.5M9.4 14.9 12 17.5l2.6-2.6" />
    </>
  ),
  pulse: (
    <>
      <path d="M12 20.5s-8-4.9-8-10.6A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8 2.6c0 5.7-8 10.6-8 10.6z" />
      <path d="M6.5 13h2.8l1.5-2.6 2.4 4.6 1.5-2h2.8" strokeWidth={1.6} />
    </>
  ),
  spo2: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <text x="10.6" y="15.6" fontSize="9.5" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">
        O
      </text>
      <text x="16.3" y="17.6" fontSize="6" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">
        2
      </text>
    </>
  ),
  temperature: (
    <>
      <path d="M10 4.5a2 2 0 0 1 4 0v9.6a4 4 0 1 1-4 0z" />
      <circle cx="12" cy="17.3" r="1.7" fill="currentColor" stroke="none" />
      <path d="M12 9v6.5" />
    </>
  ),
  weight: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="3.5" />
      <path d="M8 11a4 4 0 0 1 8 0" />
      <path d="M12 11l1.6-2.4" />
    </>
  ),
}
