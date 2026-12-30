import { useCallback, useEffect, useRef, useState } from 'react'
import { describeError, isAuthExpired } from '../errors.ts'
import { syncNow } from '../sync.ts'

export type SyncStatus = 'idle' | 'syncing' | 'ok' | 'error' | 'offline'

const FOCUS_SYNC_INTERVAL = 60_000

interface Options {
  /** none: ログインしていない / waiting: トークンの取り直し待ち（まだ通信できない） / ready: 同期できる */
  session: 'none' | 'waiting' | 'ready'
  /** ドライブへ反映していない変更の内容を表す文字列。変更のたびに変わる。無ければ null */
  pendingKey: string | null
  reload: () => Promise<void>
  /** 同期が終わるたびに呼ぶ（薬の設定の表示を、保存内容に合わせ直すため） */
  onSynced: () => void
  /** ログインの期限が切れていて、操作なしでは取り直せなかった時に呼ぶ */
  onAuthExpired: () => void
}

/**
 * ログイン中、次のタイミングで Google ドライブと同期する。
 * - ログインした時、記録や薬の設定を変えた時（少し待ってまとめて）
 * - 画面に戻った時、オンラインに戻った時（前回から1分以上たっていれば）
 * - 「今すぐ同期」を押した時
 * 失敗した場合は、上のいずれかの次の機会に再試行する。
 */
export function useSync({ session, pendingKey, reload, onSynced, onAuthExpired }: Options) {
  const loggedIn = session === 'ready'
  const [status, setStatus] = useState<SyncStatus>('idle')
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null)
  /** 直近の同期が失敗した時の、原因の詳細 */
  const [error, setError] = useState<string | null>(null)
  const lastRunRef = useRef(0)

  const run = useCallback(async () => {
    // 電波がない間は同期を試さない（記録は端末に残り、ネットが戻ったら同期する）
    if (navigator.onLine === false) {
      setStatus('offline')
      return
    }
    lastRunRef.current = Date.now()
    setStatus('syncing')
    try {
      const result = await syncNow()
      // 送っただけの時も読み直す（「未同期」の件数を減らすため）
      if (result.changedLocal || result.uploaded > 0) await reload()
      onSynced()
      setLastSyncAt(Date.now())
      setError(null)
      setStatus('ok')
    } catch (e) {
      console.error('[sync]', e)
      // 途中まで取り込めた・送れた分を、画面に反映する
      await reload()
      onSynced()
      setError(describeError(e))
      setStatus('error')
      if (isAuthExpired(e)) onAuthExpired()
    }
  }, [reload, onSynced, onAuthExpired])

  // ログイン直後に同期。ログアウトしたら、次のログインで最初の読み込みを砂時計で知らせるため、前回の同期時刻を消す
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (session === 'ready') void run()
    else if (session === 'none') setLastSyncAt(null)
  }, [session, run])

  // 未同期の記録や薬の設定の変更ができたら、少し待ってからまとめて同期。
  // 件数ではなく内容で見る（未同期の記録を編集した時など、件数が変わらない変更も取りこぼさないように）
  useEffect(() => {
    if (!loggedIn || pendingKey === null) return
    const id = setTimeout(() => void run(), 1500)
    return () => clearTimeout(id)
  }, [loggedIn, pendingKey, run])

  // 画面に戻った時・オンラインに戻った時
  useEffect(() => {
    if (!loggedIn) return
    const trigger = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRunRef.current > FOCUS_SYNC_INTERVAL) {
        void run()
      }
    }
    const onOnline = () => void run()
    const onOffline = () => setStatus('offline')
    document.addEventListener('visibilitychange', trigger)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      document.removeEventListener('visibilitychange', trigger)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [loggedIn, run])

  return { status: loggedIn ? status : 'idle', lastSyncAt, error, syncNow: run }
}

export type SyncState = ReturnType<typeof useSync>
