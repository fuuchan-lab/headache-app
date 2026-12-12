import writeExcelFile from 'write-excel-file/universal'
import { chunkText, DATA_SHEET_NAME } from './excelPackage.ts'
import { pressureSheet, recordsSheet, vitalsSheet, type SheetContent } from './excelData.ts'
import type { Lang, TFn } from './i18n/context.ts'
import { serializeMonth } from './syncMerge.ts'
import type { AppRecord } from './types.ts'
import { patchWorkbook } from './xlsxPatch.ts'

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/**
 * 記録の一覧を Excel ブック (.xlsx) にする。「記録」「体調」「気圧ログ」の3シート。
 * どのシートも見出し行と日時の列を固定し、見出しにフィルター（▼）を付ける。
 * あとで「読み込む」で戻せるよう、データ（headache-data.json と同じ内容）を非表示シートに入れる
 */
export async function buildWorkbook(records: AppRecord[], t: TFn, lang: Lang = 'ja'): Promise<Blob> {
  const sheets: { name: string; content: SheetContent }[] = [
    { name: t('xlsx.sheetRecords'), content: recordsSheet(records, t, lang) },
    { name: t('xlsx.sheetVitals'), content: vitalsSheet(records, t) },
    { name: t('xlsx.sheetPressure'), content: pressureSheet(records, t) },
  ]
  const book = await writeExcelFile([
    ...sheets.map(({ name, content }) => ({
      data: content.data,
      sheet: name,
      columns: content.columns,
      stickyRowsCount: 1,
      stickyColumnsCount: 1,
    })),
    { data: chunkText(serializeMonth(records)).map((value) => [{ value }]), sheet: DATA_SHEET_NAME },
  ]).toBlob()
  return patchWorkbook(book, {
    filters: sheets.map(({ name, content }, i) => ({
      sheetIndex: i + 1,
      sheetName: name,
      headerRow: 1,
      lastRow: content.data.length,
      columnCount: content.columns.length,
    })),
    hiddenSheets: [DATA_SHEET_NAME],
  })
}
