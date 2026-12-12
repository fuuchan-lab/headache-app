import assert from 'node:assert/strict'
import { test } from 'node:test'
import writeExcelFile from 'write-excel-file/universal'
import { buildWorkbook } from './excelWorkbook.ts'
import { chunkText, readExcelData } from './excelPackage.ts'
import { parseMonthFile, serializeMonth } from './syncMerge.ts'
import type { AppRecord } from './types.ts'
import { readZip } from './zip.ts'

const t = (key: string) => key

test('chunkText: つなぎ直すと元に戻り、空でも1行になる', () => {
  const text = 'あ'.repeat(70_000) + '😀'
  const chunks = chunkText(text, 30_000)
  assert.equal(chunks.length, 3)
  assert.equal(chunks.join(''), text)
  assert.deepEqual(chunkText(''), [''])
})

const base = { pressure: 1012.3, lat: 35.1, lon: 139.2, synced: true, createdAt: 1, updatedAt: 2 }
const records: AppRecord[] = [
  { ...base, id: 'h1', type: 'headache', ts: 1_700_000_000_000, level: 3, note: 'こめかみ <&> "痛い"\n' + 'x'.repeat(70_000) },
  { ...base, id: 'm1', type: 'medication', ts: 1_700_000_100_000, name: 'ロキソニン', tablets: 1, note: '', photoId: 'p1' },
  {
    ...base,
    id: 'v1',
    type: 'vitals',
    ts: 1_700_000_200_000,
    systolic: 128,
    diastolic: 82,
    pulse: null,
    spo2: 97,
    temperature: 36.5,
    weight: null,
    note: '',
  },
  { ...base, id: 'p1', type: 'pressure', ts: 1_700_000_300_000 },
]

test('書き出したブックの非表示シートから、すべての記録を取り出せる', async () => {
  const book = await buildWorkbook(records, t as never)
  const entries = await readZip(book)
  const data = readExcelData(entries)
  assert.equal(data, serializeMonth(records))
  assert.deepEqual(parseMonthFile(data!).map((r) => r.id).sort(), ['h1', 'm1', 'p1', 'v1'])
  // データのシートは隠し、見出しにはフィルターを付ける
  const bookXml = new TextDecoder().decode(entries.find((e) => e.name === 'xl/workbook.xml')!.data)
  assert.match(bookXml, /name="_headache" state="hidden"/)
  assert.match(bookXml, /_xlnm\._FilterDatabase/)
})

test('頭痛ログ以外の Excel は、データなしとして扱う', async () => {
  const book = await writeExcelFile([{ data: [[{ value: 'A' }]], sheet: 'S' }]).toBlob()
  assert.equal(readExcelData(await readZip(book)), null)
})
