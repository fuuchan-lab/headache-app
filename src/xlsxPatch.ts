/**
 * 書き出した Excel ブックの仕上げ。Excel 出力ライブラリにない機能（見出し行のフィルター・シートを隠す）を、
 * できあがった xlsx の中の XML に書き足す（LeadLog と同じ方法）。
 */
import { createZip, readZip } from './zip.ts'

/** 1始まりの列番号 → Excel の列名（1 → A, 27 → AA） */
export function columnLetters(n: number): string {
  let s = ''
  for (let c = n; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s
  return s
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface SheetFilter {
  /** 何枚目のシートか（1始まり。ライブラリはシートを sheet1.xml, sheet2.xml… の順に書く） */
  sheetIndex: number
  sheetName: string
  /** 見出しの行（1始まり）から lastRow まで、columnCount 列 */
  headerRow: number
  lastRow: number
  columnCount: number
}

export interface PatchOptions {
  /** 見出し行にフィルター（▼）を付けるシート */
  filters?: SheetFilter[]
  /** 隠すシートの名前（Excel の「再表示」で見られる） */
  hiddenSheets?: string[]
}

/** 書き足せない時は、元のブックをそのまま返す（書き出し自体は続ける） */
export async function patchWorkbook(workbook: Blob, { filters = [], hiddenSheets = [] }: PatchOptions): Promise<Blob> {
  try {
    const entries = await readZip(workbook)
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()
    const book = entries.find((e) => e.name === 'xl/workbook.xml')
    if (!book) return workbook
    let bookXml = decoder.decode(book.data)
    let changed = false

    for (const name of hiddenSheets) {
      const next = bookXml.replace(new RegExp(`(<sheet [^>]*name="${escapeRegExp(escapeXml(name))}")`), '$1 state="hidden"')
      if (next !== bookXml) {
        bookXml = next
        changed = true
      }
    }

    const definedNames: string[] = []
    for (const f of filters) {
      // 記録が1件もない（見出しだけの）シートには付けない
      if (f.columnCount < 1 || f.lastRow <= f.headerRow) continue
      const sheet = entries.find((e) => e.name === `xl/worksheets/sheet${f.sheetIndex}.xml`)
      const sheetXml = sheet ? decoder.decode(sheet.data) : ''
      if (!sheet || !sheetXml.includes('</sheetData>')) continue
      const ref = `A${f.headerRow}:${columnLetters(f.columnCount)}${f.lastRow}`
      sheet.data = encoder.encode(sheetXml.replace('</sheetData>', `</sheetData><autoFilter ref="${ref}"/>`))
      // Excel が内部で使う名前（なくても開けるが、付けておくとフィルターの状態が正しく扱われる）
      const absolute = ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')
      definedNames.push(
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${f.sheetIndex - 1}" hidden="1">'${escapeXml(f.sheetName.replace(/'/g, "''"))}'!${absolute}</definedName>`,
      )
    }
    if (definedNames.length > 0) {
      const names = definedNames.join('')
      if (bookXml.includes('<definedNames/>')) bookXml = bookXml.replace('<definedNames/>', `<definedNames>${names}</definedNames>`)
      else if (bookXml.includes('<definedNames>')) bookXml = bookXml.replace('<definedNames>', `<definedNames>${names}`)
      else bookXml = bookXml.replace('</sheets>', `</sheets><definedNames>${names}</definedNames>`)
      changed = true
    }

    if (!changed) return workbook
    book.data = encoder.encode(bookXml)
    return await createZip(entries)
  } catch (e) {
    console.error('[export-patch]', e)
    return workbook
  }
}
