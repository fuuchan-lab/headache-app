/**
 * 体調の項目ごとの色。画面（index.css の --vital-*）と Excel の文字色で同じ色を使い、
 * 最高血圧は赤、最低血圧は青…と、どこで見ても同じ色で見分けられるようにする。
 * ここの値はライト配色用（白い背景で読める濃さ）。ダーク配色の色は index.css で明るめにしている
 */
export const VITAL_KINDS = ['systolic', 'diastolic', 'pulse', 'spo2', 'temperature', 'weight'] as const

export type VitalKind = (typeof VITAL_KINDS)[number]

export const VITAL_COLORS: Record<VitalKind, string> = {
  systolic: '#dc2626',
  diastolic: '#2563eb',
  pulse: '#be185d',
  spo2: '#0e7490',
  temperature: '#c2410c',
  weight: '#7c3aed',
}
