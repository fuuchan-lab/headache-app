import type { Lang } from './context.ts'

/**
 * Google ドライブやファイルの重い処理を待っている間の文言（砂時計の表示用）。
 * 本来は messages.ts に入れるが、別の作業で messages.ts を変更中のため、ひとまず分けて置く。
 * 日本語を基準にし、英語は同じキーをすべて持つ（足りないと型エラーになる）
 */
const ja = {
  connecting: 'Google に接続しています…',
  initialLoad: 'Google ドライブから記録を読み込んでいます…',
  syncing: 'Google ドライブと同期しています…',
  exportDrive: 'Excel を作って Google ドライブに保存しています。この画面のままお待ちください…',
  exportDevice: 'ZIP ファイルを作っています。この画面のままお待ちください…',
  listFolders: 'Google ドライブのフォルダーを読み込んでいます…',
  importDrive: 'Google ドライブから読み込んでいます。この画面のままお待ちください…',
  importFile: 'ファイルを読み込んでいます。この画面のままお待ちください…',
}

export type LoadingKey = keyof typeof ja

const en: Record<LoadingKey, string> = {
  connecting: 'Connecting to Google…',
  initialLoad: 'Loading your records from Google Drive…',
  syncing: 'Syncing with Google Drive…',
  exportDrive: 'Creating the Excel file and saving it to Google Drive. Please stay on this screen…',
  exportDevice: 'Creating the ZIP file. Please stay on this screen…',
  listFolders: 'Loading folders from Google Drive…',
  importDrive: 'Importing from Google Drive. Please stay on this screen…',
  importFile: 'Reading the file. Please stay on this screen…',
}

export function loadingText(lang: Lang, key: LoadingKey): string {
  return (lang === 'en' ? en : ja)[key]
}
