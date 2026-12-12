import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FILE_VERSION, fileKindOf, parseRecordFile, serializeRecordFile, upgradeRecord } from './recordSchema.ts'
import { mergeRecord, monthFileName, parseMonthFileName } from './syncMerge.ts'
import type { AppRecord } from './types.ts'

test('最初の版の記録（同期の印・メモが無い）を今の形にそろえる', () => {
  const r = upgradeRecord({ id: 'a', type: 'headache', ts: 100, level: 3, pressure: 1010, lat: null, lon: null, synced: false })
  assert.deepEqual(r, { id: 'a', type: 'headache', ts: 100, createdAt: 100, updatedAt: 100, level: 3, note: '', pressure: 1010, lat: null, lon: null })
})

test('型の違う値を直す（文字の数値、範囲外の頭痛レベル、空の写真 ID）', () => {
  const h = upgradeRecord({ id: 'h', type: 'headache', ts: 1, createdAt: 1, updatedAt: 1, level: '7', note: null, pressure: '1009.5' })
  assert.equal(h?.type === 'headache' && h.level, 5)
  assert.equal(h?.pressure, 1009.5)
  const m = upgradeRecord({ id: 'm', type: 'medication', ts: 1, name: 'イブ', photoId: '', tablets: 0 })
  assert.equal(m?.type === 'medication' && m.photoId, null)
  assert.equal(m && 'tablets' in m, false)
})

test('体調の記録で足りない項目は null（SpO2 を入れる前の記録など）', () => {
  const v = upgradeRecord({ id: 'v', type: 'vitals', ts: 1, systolic: 120, diastolic: 80, note: '' })
  assert.equal(v?.type === 'vitals' && v.spo2, null)
  assert.equal(v?.type === 'vitals' && v.weight, null)
})

test('新しいバージョンが追加した項目は消さずに残す', () => {
  const r = upgradeRecord({ id: 'a', type: 'headache', ts: 1, createdAt: 1, updatedAt: 1, level: 2, note: '', pressure: null, lat: null, lon: null, aura: true })
  assert.equal((r as unknown as { aura: boolean }).aura, true)
})

test('読めない記録（新しいバージョンの種類・壊れた行）は、そのまま残して書き戻す', () => {
  const future = { id: 'x', type: 'sleep', ts: 5, createdAt: 5, updatedAt: 5, hours: 7 }
  const text = JSON.stringify({ version: 9, records: [future, { id: 'h', type: 'headache', ts: 1, createdAt: 1, updatedAt: 1, level: 1, note: '', pressure: null, lat: null, lon: null }, 'broken'] })
  const parsed = parseRecordFile(text)
  assert.equal(parsed.version, 9)
  assert.deepEqual(parsed.records.map((r) => r.id), ['h'])
  assert.deepEqual(parsed.preserved, [future, 'broken'])
  const again = JSON.parse(serializeRecordFile(parsed.records, parsed.preserved)) as { version: number; records: unknown[] }
  assert.equal(again.version, FILE_VERSION)
  assert.deepEqual(again.records.slice(1), [future, 'broken'])
})

test('古い形の記録を見分ける（今の形と同じなら、アップデート不要）', () => {
  const current = { id: 'h', type: 'headache', ts: 1, createdAt: 1, updatedAt: 1, level: 1, note: '', pressure: null, lat: null, lon: null }
  const old = { id: 'o', type: 'headache', ts: 2, level: 1 }
  const parsed = parseRecordFile(JSON.stringify({ records: [current, old] }))
  assert.equal(parsed.version, 1)
  assert.deepEqual([...parsed.upgradedIds], ['o'])
})

test('古いバージョンが知らない種類（体調）は .v2.json に分ける', () => {
  assert.equal(fileKindOf('headache'), 'legacy')
  assert.equal(fileKindOf('medication'), 'legacy')
  assert.equal(fileKindOf('pressure'), 'legacy')
  assert.equal(fileKindOf('vitals'), 'v2')
  assert.equal(monthFileName('2026-12', 'legacy'), 'records-2026-12.json')
  assert.equal(monthFileName('2026-12', 'v2'), 'records-2026-12.v2.json')
  assert.deepEqual(parseMonthFileName('records-2026-12.v2.json'), { month: '2026-12', kind: 'v2' })
  assert.deepEqual(parseMonthFileName('records-2026-12.json'), { month: '2026-12', kind: 'legacy' })
  assert.equal(parseMonthFileName('settings.json'), null)
  // 公開済みの古いバージョンの判定（/^records-\d{4}-\d{2}\.json$/）には、.v2.json は当たらない
  assert.equal(/^records-\d{4}-\d{2}\.json$/.test('records-2026-12.v2.json'), false)
})

test('ドライブの記録が古い形なら、取り込んだ後に今の形で書き戻す', () => {
  const remote = { id: 'a', type: 'headache', ts: 1, createdAt: 1, updatedAt: 5, level: 1, note: '', pressure: null, lat: null, lon: null } as const
  const local: AppRecord = { ...remote, synced: true }
  assert.equal(mergeRecord(undefined, remote, true).record?.synced, false)
  assert.equal(mergeRecord(undefined, remote, false).record?.synced, true)
  assert.equal(mergeRecord(local, remote, true).record?.synced, false)
  assert.equal(mergeRecord(local, remote, false).record, null)
})
