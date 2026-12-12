import assert from 'node:assert/strict'
import { test } from 'node:test'
import writeExcelFile from 'write-excel-file/universal'
import { columnLetters, patchWorkbook } from './xlsxPatch.ts'
import { readZip } from './zip.ts'

test('列名: 1→A, 26→Z, 27→AA, 52→AZ, 53→BA', () => {
  assert.deepEqual([1, 26, 27, 52, 53].map(columnLetters), ['A', 'Z', 'AA', 'AZ', 'BA'])
})

const text = (entries: { name: string; data: Uint8Array }[], name: string) =>
  new TextDecoder().decode(entries.find((e) => e.name === name)!.data)

const rows = (n: number) => [
  [{ value: '日時' }, { value: '値' }],
  ...Array.from({ length: n }, (_, i) => [{ value: i }, { value: i * 2 }]),
]

test('複数のシートに、見出し行から最終行までのフィルターを付ける', async () => {
  const book = await writeExcelFile([
    { data: rows(3), sheet: '記録' },
    { data: rows(1), sheet: "体調's" },
  ]).toBlob()
  const out = await readZip(
    await patchWorkbook(book, {
      filters: [
        { sheetIndex: 1, sheetName: '記録', headerRow: 1, lastRow: 4, columnCount: 2 },
        { sheetIndex: 2, sheetName: "体調's", headerRow: 1, lastRow: 2, columnCount: 2 },
      ],
    }),
  )
  assert.match(text(out, 'xl/worksheets/sheet1.xml'), /<\/sheetData><autoFilter ref="A1:B4"\/>/)
  assert.match(text(out, 'xl/worksheets/sheet2.xml'), /<\/sheetData><autoFilter ref="A1:B2"\/>/)
  const bookXml = text(out, 'xl/workbook.xml')
  assert.match(bookXml, /localSheetId="0" hidden="1">'記録'!\$A\$1:\$B\$4</)
  assert.match(bookXml, /localSheetId="1" hidden="1">'体調''s'!\$A\$1:\$B\$2</)
})

test('見出しだけのシートにはフィルターを付けない', async () => {
  const book = await writeExcelFile([{ data: rows(0), sheet: 'S' }]).toBlob()
  assert.equal(await patchWorkbook(book, { filters: [{ sheetIndex: 1, sheetName: 'S', headerRow: 1, lastRow: 1, columnCount: 2 }] }), book)
})

test('指定したシートを非表示にする', async () => {
  const book = await writeExcelFile([
    { data: [[{ value: 'A' }]], sheet: 'S1' },
    { data: [[{ value: 'x' }]], sheet: '_headache' },
  ]).toBlob()
  const xml = text(await readZip(await patchWorkbook(book, { hiddenSheets: ['_headache'] })), 'xl/workbook.xml')
  assert.match(xml, /name="_headache" state="hidden"/)
  assert.doesNotMatch(xml, /name="S1"[^>]*hidden/)
})
