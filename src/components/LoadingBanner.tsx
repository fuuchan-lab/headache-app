import { useI18n } from '../i18n/useI18n.ts'

/** 砂時計の文言の種類（messages.ts の loading.〜） */
export type LoadingKey = 'connecting' | 'initialLoad' | 'syncing' | 'exportDrive' | 'exportDevice' | 'listFolders' | 'importDrive' | 'importFile'

/** Google ドライブやファイルの重い処理の間、砂時計と「いま何をしているか」を出す。終わったら（成功でも失敗でも）呼び出し側で消す */
export function LoadingBanner({ what }: { what: LoadingKey }) {
  const { t } = useI18n()
  return (
    <p className="banner banner-info loading-banner" role="status" aria-live="polite">
      <span className="hourglass" aria-hidden="true">
        ⏳
      </span>
      {t(`loading.${what}`)}
    </p>
  )
}
