import { useState } from 'react'
import {
  AI_PROVIDERS,
  aiProviderOf,
  CONSOLE_LINKS,
  KEY_PLACEHOLDERS,
  looksLikeAiKey,
  normalizeAiKey,
  PROVIDER_NAMES,
  type AiProvider,
} from '../aiKey.ts'
import { loadAiKey, saveAiKey } from '../aiKeyStore.ts'
import type { MessageKey } from '../i18n/messages.ts'
import { useI18n } from '../i18n/useI18n.ts'

type Check = 'idle' | 'busy' | 'ok' | 'auth' | 'failed'

const checkKey = async (k: string) => {
  // AI の部品（Claude の SDK など）は大きいので、使う時に読み込む
  const { checkAiKey } = await import('../scan/ai.ts')
  return checkAiKey(k)
}

/**
 * 設定の「AI で読み取る」（LeadLog と同じ作り）。Gemini・OpenAI・Claude のどれかの API キーを入れると、
 * 体温計・血圧計などの写真を AI で読み取る。どの AI かはキーの形で見分ける。キーはこの端末にだけ保存する。
 * 保存する前にキーが使えるか確かめ、入れ間違いを防ぐ
 */
export function AiCard() {
  const { t } = useI18n()
  const [key, setKey] = useState(loadAiKey)
  const [draft, setDraft] = useState('')
  const [check, setCheck] = useState<Check>('idle')
  const [provider, setProvider] = useState<AiProvider>(() => aiProviderOf(loadAiKey()) ?? 'gemini')
  const cleaned = normalizeAiKey(draft)
  const savedProvider = aiProviderOf(key)
  const links = CONSOLE_LINKS[provider]
  const name = PROVIDER_NAMES[provider]

  const changeDraft = (value: string) => {
    setDraft(value)
    setCheck('idle')
    const p = aiProviderOf(normalizeAiKey(value))
    if (p) setProvider(p)
  }

  const save = async () => {
    if (!looksLikeAiKey(cleaned)) return
    setCheck('busy')
    const result = await checkKey(cleaned)
    setCheck(result)
    if (result !== 'ok') return
    saveAiKey(cleaned)
    setKey(cleaned)
    setDraft('')
  }

  const recheck = async () => {
    setCheck('busy')
    setCheck(await checkKey(key))
  }

  const remove = () => {
    if (!confirm(t('ai.confirmRemove'))) return
    saveAiKey('')
    setKey('')
    setCheck('idle')
  }

  const checkMessage: Partial<Record<Check, { cls: string; key: MessageKey }>> = {
    busy: { cls: 'muted small', key: 'ai.checking' },
    ok: { cls: 'ok', key: 'ai.checkOk' },
    auth: { cls: 'error', key: 'ai.checkAuth' },
    failed: { cls: 'error', key: 'ai.checkFailed' },
  }
  const msg = checkMessage[check]

  return (
    <section className="card">
      <h2>{t('ai.title')}</h2>
      <p className="muted small">{t('ai.help')}</p>

      {savedProvider ? (
        <>
          <p className="ok">{t('ai.on', { provider: PROVIDER_NAMES[savedProvider], tail: key.slice(-4) })}</p>
          <div className="export-buttons">
            <button className="secondary" disabled={check === 'busy'} onClick={() => void recheck()}>
              {check === 'busy' ? t('ai.checking') : t('ai.check')}
            </button>
            <button className="link danger" onClick={remove}>
              {t('ai.remove')}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="seg" role="tablist" aria-label={t('ai.providerLabel')}>
            {AI_PROVIDERS.map((p) => (
              <button key={p} role="tab" aria-selected={provider === p} className={provider === p ? 'on' : ''} onClick={() => setProvider(p)}>
                {PROVIDER_NAMES[p]}
              </button>
            ))}
          </div>
          <p className="muted small">{t(`ai.${provider}.desc`)}</p>
          {provider === 'gemini' && <p className="banner banner-info small">{t('ai.gemini.freeNote')}</p>}
          <ol className="small">
            <li>
              <a href={links.keys} target="_blank" rel="noopener noreferrer">
                {t(`ai.${provider}.step1`)}
              </a>
            </li>
            <li>{t(`ai.${provider}.step2`)}</li>
            <li>{t(`ai.${provider}.step3`)}</li>
          </ol>
          <label className="field">
            {t('ai.keyLabel', { provider: name })}
            <input
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={KEY_PLACEHOLDERS[provider]}
              value={draft}
              onChange={(e) => changeDraft(e.target.value)}
            />
          </label>
          {cleaned !== '' && !looksLikeAiKey(cleaned) && <p className="error small">{t('ai.badFormat')}</p>}
          <button className="primary" disabled={!looksLikeAiKey(cleaned) || check === 'busy'} onClick={() => void save()}>
            {check === 'busy' ? t('ai.checking') : t('ai.save')}
          </button>
          <p className="muted small">
            <a href={links.limits} target="_blank" rel="noopener noreferrer">
              {t(`ai.${provider}.limitsLink`)}
            </a>
          </p>
        </>
      )}
      {msg && check !== 'busy' && <p className={msg.cls}>{t(msg.key)}</p>}
      <p className="muted small">{t('ai.note')}</p>
    </section>
  )
}
