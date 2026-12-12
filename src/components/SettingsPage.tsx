import { useRef, useState } from 'react'
import { driveConfig, ensureFolder, listSubfolders, type DriveFolder } from '../drive.ts'
import { describeError } from '../errors.ts'
import { ImportDataMissingError, importFromDriveFolder, importFromFile, type ImportResult } from '../importPackage.ts'
import type { Lang } from '../i18n/context.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { localizeMedicineName } from '../medicineNames.ts'
import type { Medicine } from '../settings.ts'
import { applyTheme, loadTheme, saveTheme, type ThemePreference } from '../theme.ts'
import type { AppRecord } from '../types.ts'
import { AiCard } from './AiCard.tsx'
import { LoadingBanner } from './LoadingBanner.tsx'
import { MedicineEditor, type EditResult } from './MedicineEditor.tsx'
import { PillIcon } from './PillIcon.tsx'

interface Props {
  medicines: Medicine[]
  onAdd: (name: string) => boolean
  /** 名前・色・服薬間隔を変える。名前を変えた時は、過去の記録の薬名も直す */
  onEdit: (id: string, name: string, color: string, intervalHours: number | null) => Promise<EditResult>
  onRemove: (id: string) => void
  /** 並び順を1つ上（-1）・下（1）へ動かす */
  onMove: (id: string, direction: -1 | 1) => void
  /** 書き出す記録（削除済みを除く） */
  records: AppRecord[]
  /** Google にログインしているか（Google ドライブへの保存に必要。端末へのダウンロードはログインなしでも使える） */
  loggedIn: boolean
  /** 書き出したデータを読み込んだ後に、画面の記録を読み直す */
  onImported: () => Promise<void>
}

type ExportState =
  | { status: 'idle' }
  /** to: 保存先（Google ドライブ／この端末）。待っている間の文言を分ける */
  | { status: 'busy'; to: 'drive' | 'device' }
  | { status: 'done'; name: string; id?: string; isFolder?: boolean }
  | { status: 'error'; detail: string }

type ImportState =
  | { status: 'idle' }
  | { status: 'loadingFolders' }
  | { status: 'pickFolder'; folders: DriveFolder[] }
  /** from: 読み込み元（Google ドライブ／この端末のファイル）。待っている間の文言を分ける */
  | { status: 'busy'; from: 'drive' | 'file' }
  | { status: 'done'; result: ImportResult }
  /** missing: 読み込めるデータが無いファイル・フォルダーだった */
  | { status: 'error'; missing?: boolean; detail?: string }

export function SettingsPage({ medicines, onAdd, onEdit, onRemove, onMove, records, loggedIn, onImported }: Props) {
  const { t, lang, setLang } = useI18n()
  const [name, setName] = useState('')
  const [error, setError] = useState<'empty' | 'duplicate' | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [exp, setExp] = useState<ExportState>({ status: 'idle' })
  const [theme, setTheme] = useState<ThemePreference>(loadTheme)
  const [imp, setImp] = useState<ImportState>({ status: 'idle' })
  const [pickedFolder, setPickedFolder] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const changeTheme = (next: ThemePreference) => {
    setTheme(next)
    saveTheme(next)
    applyTheme(next)
  }

  const submit = () => {
    if (onAdd(name)) {
      setName('')
      setError(null)
    } else {
      setError(name.trim() ? 'duplicate' : 'empty')
    }
  }

  const runExport = async (to: 'drive' | 'device') => {
    setExp({ status: 'busy', to })
    try {
      // Excel 出力のライブラリは、使う時だけ読み込む
      const { exportToDrive, exportToDevice } = await import('../exportExcel.ts')
      const result = await (to === 'drive' ? exportToDrive : exportToDevice)(records, t, lang)
      setExp({ status: 'done', ...result })
    } catch (e) {
      console.error('[export]', e)
      setExp({ status: 'error', detail: describeError(e) })
    }
  }

  const finishImport = async (from: 'drive' | 'file', run: () => Promise<ImportResult>) => {
    setImp({ status: 'busy', from })
    try {
      const result = await run()
      setImp({ status: 'done', result })
      await onImported()
    } catch (e) {
      console.error('[import]', e)
      setImp({ status: 'error', missing: e instanceof ImportDataMissingError, detail: describeError(e) })
    }
  }

  /** ドライブのアプリ用フォルダーの中の、書き出しごとのフォルダーを一覧にして選んでもらう */
  const loadDriveFolders = async () => {
    setImp({ status: 'loadingFolders' })
    try {
      const folders = await listSubfolders(await ensureFolder())
      setPickedFolder(folders[0]?.id ?? '')
      setImp({ status: 'pickFolder', folders })
    } catch (e) {
      console.error('[import]', e)
      setImp({ status: 'error', detail: describeError(e) })
    }
  }

  const noRecords = records.length === 0

  return (
    <>
      <a className="card help-card" href={`./help.html?lang=${lang}`} target="_blank" rel="noopener">
        <span className="help-mark" aria-hidden="true">
          ?
        </span>
        <span>
          <strong>{t('help.title')}</strong>
          <br />
          <span className="muted small">{t('help.subtitle')}</span>
        </span>
      </a>

      <section className="card">
        <div className="row">
          <h2>{t('settings.language')}</h2>
          <select
            className="language-select"
            value={lang}
            aria-label={t('settings.language')}
            onChange={(e) => setLang(e.target.value as Lang)}
          >
            <option value="ja">日本語</option>
            <option value="en">English</option>
          </select>
        </div>
        <div className="row theme-row">
          <h2>{t('settings.theme')}</h2>
          <select
            className="language-select"
            value={theme}
            aria-label={t('settings.theme')}
            onChange={(e) => changeTheme(e.target.value as ThemePreference)}
          >
            <option value="auto">{t('settings.theme.auto')}</option>
            <option value="light">{t('settings.theme.light')}</option>
            <option value="dark">{t('settings.theme.dark')}</option>
          </select>
        </div>
      </section>

      <section className="card">
        <h2>{t('settings.meds')}</h2>
        <p className="muted">{t('settings.medsHelp')}</p>
        <ul className="history">
          {medicines.map((m, index) => {
            const shown = localizeMedicineName(m.name, lang)
            if (editingId === m.id) {
              return (
                <li key={m.id}>
                  <MedicineEditor
                    medicine={m}
                    affectedCount={records.filter((r) => r.type === 'medication' && r.name === m.name).length}
                    onSave={(newName, color, interval) => onEdit(m.id, newName, color, interval)}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              )
            }
            return (
              <li key={m.id} className="row">
                <span className="med-name">
                  <PillIcon color={m.color} size={22} />
                  {shown}
                  {m.intervalHours !== undefined && (
                    <span className="muted">{t('settings.intervalShort', { h: m.intervalHours })}</span>
                  )}
                </span>
                <span className="med-actions">
                  <button
                    className="link move-button"
                    disabled={index === 0}
                    onClick={() => onMove(m.id, -1)}
                    aria-label={t('settings.moveUp', { name: shown })}
                    title={t('settings.moveUp', { name: shown })}
                  >
                    ▲
                  </button>
                  <button
                    className="link move-button"
                    disabled={index === medicines.length - 1}
                    onClick={() => onMove(m.id, 1)}
                    aria-label={t('settings.moveDown', { name: shown })}
                    title={t('settings.moveDown', { name: shown })}
                  >
                    ▼
                  </button>
                  <button className="link" onClick={() => setEditingId(m.id)}>
                    {t('history.edit')}
                  </button>
                  <button
                    className="link danger"
                    onClick={() => {
                      if (confirm(t('settings.confirmRemove', { name: shown }))) onRemove(m.id)
                    }}
                  >
                    {t('history.delete')}
                  </button>
                </span>
              </li>
            )
          })}
          {medicines.length === 0 && <li className="muted">{t('settings.none')}</li>}
        </ul>
        <div className="two">
          <input
            type="text"
            className="grow"
            placeholder={t('settings.addPlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit()
            }}
          />
          <button className="primary" onClick={submit}>
            {t('settings.add')}
          </button>
        </div>
        {error && <p className="error">{t(error === 'duplicate' ? 'settings.errDup' : 'settings.errEmpty')}</p>}
      </section>

      <section className="card">
        <h2>{t('export.title')}</h2>
        <p className="muted">{t('export.help', { folder: driveConfig.folderName })}</p>
        <div className="export-buttons">
          <button
            className="primary"
            disabled={!loggedIn || noRecords || exp.status === 'busy'}
            onClick={() => void runExport('drive')}
          >
            {t('export.button')}
          </button>
          <button
            className="secondary"
            disabled={noRecords || exp.status === 'busy'}
            onClick={() => void runExport('device')}
          >
            {t('export.download')}
          </button>
        </div>
        {exp.status === 'busy' && <LoadingBanner what={exp.to === 'drive' ? 'exportDrive' : 'exportDevice'} />}
        {!loggedIn && <p className="muted">{t('export.needLogin')}</p>}
        {noRecords && <p className="muted">{t('export.noRecords')}</p>}
        {exp.status === 'done' && (
          <p className="ok" role="status">
            {t('export.done', { name: exp.name })}{' '}
            {exp.id && (
              <a
                href={
                  exp.isFolder
                    ? `https://drive.google.com/drive/folders/${exp.id}`
                    : `https://drive.google.com/file/d/${exp.id}/view`
                }
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('export.open')}
              </a>
            )}
          </p>
        )}
        {exp.status === 'error' && (
          <p className="error" role="alert">
            {t('export.failed')}
            {exp.detail && (
              <>
                <br />
                <span className="small muted">
                  {t('err.detail')}: {exp.detail}
                </span>
              </>
            )}
          </p>
        )}
      </section>

      <section className="card">
        <h2>{t('import.title')}</h2>
        <p className="muted small">{t('import.help')}</p>
        <div className="export-buttons">
          <button
            className="secondary"
            disabled={!loggedIn || imp.status === 'busy' || imp.status === 'loadingFolders'}
            onClick={() => void loadDriveFolders()}
          >
            {t('import.fromDrive')}
          </button>
          <button
            className="secondary"
            disabled={imp.status === 'busy' || imp.status === 'loadingFolders'}
            onClick={() => fileRef.current?.click()}>
            {t('import.fromDevice')}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.xlsx,application/zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void finishImport('file', () => importFromFile(file))
            e.target.value = ''
          }}
        />
        {!loggedIn && <p className="muted small">{t('import.needLogin')}</p>}
        {imp.status === 'pickFolder' &&
          (imp.folders.length === 0 ? (
            <p className="muted small">{t('import.noFolders')}</p>
          ) : (
            <label className="field">
              {t('import.pickFolder')}
              <div className="two">
                <select value={pickedFolder} onChange={(e) => setPickedFolder(e.target.value)}>
                  {imp.folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button className="primary" onClick={() => void finishImport('drive', () => importFromDriveFolder(pickedFolder))}>
                  {t('import.button')}
                </button>
              </div>
            </label>
          ))}
        {imp.status === 'loadingFolders' && <LoadingBanner what="listFolders" />}
        {imp.status === 'busy' && <LoadingBanner what={imp.from === 'drive' ? 'importDrive' : 'importFile'} />}
        {imp.status === 'done' && (
          <p className="ok" role="status">
            {t('import.done', { n: imp.result.imported, photos: imp.result.photos })}
          </p>
        )}
        {imp.status === 'error' && (
          <p className="error" role="alert">
            {t(imp.missing ? 'import.noData' : 'import.failed')}
            {!imp.missing && imp.detail && (
              <>
                <br />
                <span className="small muted">
                  {t('err.detail')}: {imp.detail}
                </span>
              </>
            )}
          </p>
        )}
      </section>

      <AiCard />

      <p className="privacy-link">
        <a href="./privacy.html" target="_blank" rel="noopener">
          {t('settings.privacy')}
        </a>
      </p>
    </>
  )
}
