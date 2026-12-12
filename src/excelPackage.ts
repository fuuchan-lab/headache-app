/**
 * Excel ブック (.xlsx) に、あとで「読み込む」で戻せるデータを持たせる・取り出す（LeadLog と同じ方法）。
 *
 * 非表示シート「_headache」の A 列に、headache-data.json と同じ内容（JSON）を分けて入れる。
 * セルの文字数の上限（約3万字）があるので、CHUNK_SIZE ごとに1行ずつ。Excel で保存し直しても残る。
 * xlsx は ZIP なので、zip.ts の readZip だけで読める（Excel 読み込み用のライブラリは使わない）。
 */
import type { ZipEntry } from './zip.ts'

export const DATA_SHEET_NAME = '_headache'
const CHUNK_SIZE = 30_000

/** JSON の文字列を、1セルに入る長さに分ける（つなぎ直せば元に戻る） */
export function chunkText(text: string, size = CHUNK_SIZE): string[] {
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size))
  return chunks.length > 0 ? chunks : ['']
}

const unescapeXml = (s: string) =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

/** 要素の中の文字（<t> をつなぐ。ふりがな <rPh> は除く） */
function textOf(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')
  return [...clean.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('')
}

/** 相対パス（baseFile のフォルダーからの target）を、ブック内のパスにする */
function resolvePath(baseFile: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = baseFile.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

function relationships(entries: Map<string, Uint8Array>, relsPath: string): Map<string, string> {
  const data = entries.get(relsPath)
  const map = new Map<string, string>()
  if (!data) return map
  const ownerFile = relsPath.replace('_rels/', '').replace(/\.rels$/, '')
  for (const m of new TextDecoder().decode(data).matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) map.set(id, resolvePath(ownerFile, target))
  }
  return map
}

/** 非表示シートの JSON（headache-data.json と同じ形式）。頭痛ログが書き出したブックでなければ null */
export function readExcelData(zipEntries: ZipEntry[]): string | null {
  const entries = new Map(zipEntries.map((e) => [e.name, e.data]))
  const decoder = new TextDecoder()
  const text = (name: string) => decoder.decode(entries.get(name) ?? new Uint8Array())

  const bookRels = relationships(entries, 'xl/_rels/workbook.xml.rels')
  const sheetTag = [...text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)].find(
    (m) => unescapeXml(attr(m[0], 'name') ?? '') === DATA_SHEET_NAME,
  )
  const sheetPath = sheetTag ? bookRels.get(attr(sheetTag[0], 'r:id') ?? '') : undefined
  if (!sheetPath || !entries.has(sheetPath)) return null
  const strings = [...text('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const rows: { row: number; value: string }[] = []
  for (const m of text(sheetPath).matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
    const ref = /^A(\d+)$/.exec(attr(m[1], 'r') ?? '')
    if (!ref) continue
    const type = attr(m[1], 't')
    const raw = /<v>([\s\S]*?)<\/v>/.exec(m[2])?.[1] ?? ''
    const value = type === 's' ? (strings[Number(raw)] ?? '') : type === 'inlineStr' ? textOf(m[2]) : unescapeXml(raw)
    rows.push({ row: Number(ref[1]), value })
  }
  return rows.length > 0 ? rows.sort((a, b) => a.row - b.row).map((r) => r.value).join('') : null
}
