import { useI18n } from '../i18n/useI18n.ts'
import { loadingText, type LoadingKey } from '../i18n/loadingMessages.ts'
import './LoadingBanner.css'

/** Google ドライブやファイルの重い処理の間、砂時計と「いま何をしているか」を出す。終わったら（成功でも失敗でも）呼び出し側で消す */
export function LoadingBanner({ what }: { what: LoadingKey }) {
  const { lang } = useI18n()
  return (
    <p className="banner banner-info loading-banner" role="status" aria-live="polite">
      <span className="hourglass" aria-hidden="true">
        ⏳
      </span>
      {loadingText(lang, what)}
    </p>
  )
}
