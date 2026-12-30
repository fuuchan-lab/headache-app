import { lazy, Suspense, useState } from 'react'
import { BottomDock, type Tab } from './components/BottomDock.tsx'
import { Header } from './components/Header.tsx'
import { HeadacheForm } from './components/HeadacheForm.tsx'
import type { EditResult } from './components/MedicineEditor.tsx'
import { LoadingBanner } from './components/LoadingBanner.tsx'
import { MedicationForm } from './components/MedicationForm.tsx'
import { PressureCard } from './components/PressureCard.tsx'
import { VitalsForm } from './components/VitalsForm.tsx'
import { useGoogleAuth } from './hooks/useGoogleAuth.ts'
import { useI18n } from './i18n/useI18n.ts'
import { useOnline } from './hooks/useOnline.ts'
import { useMedicines } from './hooks/useMedicines.ts'
import { usePressure } from './hooks/usePressure.ts'
import { useRecords, type Snapshot } from './hooks/useRecords.ts'
import { useSync } from './hooks/useSync.ts'
import { NEAR_NOW_MS, SUBSTITUTE_MS } from './pressureAt.ts'
import { raceTimeout } from './timeout.ts'
import { fetchPressureAt } from './weather.ts'

// 最初に出るのは「記録」の画面だけなので、ほかの画面（データ一覧・ダッシュボード・設定）は開いた時に読み込み、起動を軽くする
const Dashboard = lazy(() => import('./components/Dashboard.tsx').then((m) => ({ default: m.Dashboard })))
const HistoryList = lazy(() => import('./components/HistoryList.tsx').then((m) => ({ default: m.HistoryList })))
const SettingsPage = lazy(() => import('./components/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })))

export default function App() {
  const { t } = useI18n()
  const online = useOnline()
  const [tab, setTab] = useState<Tab>('record')
  // 設定の画面で「戻る」を押した時に、直前に見ていたタブへ戻す
  const [backTab, setBackTab] = useState<Tab>('record')
  const {
    records,
    unsyncedCount,
    unsyncedKey,
    reload,
    addHeadache,
    addMedication,
    addVitals,
    logPressure,
    update,
    renameMedication,
    remove,
  } = useRecords()
  const auth = useGoogleAuth()
  const {
    medicines,
    unsyncedKey: medicinesUnsyncedKey,
    refresh: refreshMedicines,
    add: addMedicine,
    update: updateMedicineSetting,
    remove: removeMedicine,
    move: moveMedicine,
  } = useMedicines()
  const sync = useSync({
    session: auth.account === null ? 'none' : auth.needsReauth ? 'waiting' : 'ready',
    pendingKey: unsyncedKey || medicinesUnsyncedKey ? `${unsyncedKey ?? ''}|${medicinesUnsyncedKey ?? ''}` : null,
    reload,
    onSynced: refreshMedicines,
    onAuthExpired: auth.requireReauth,
  })

  const pressure = usePressure((forecast, pos) => {
    void logPressure({ pressure: forecast.current, lat: pos.lat, lon: pos.lon })
  })

  /** 薬の名前・色を変える。名前を変えた時は、過去の記録の薬名も新しい名前にそろえる */
  const editMedicine = async (
    id: string,
    name: string,
    color: string,
    intervalHours: number | null,
  ): Promise<EditResult> => {
    const result = updateMedicineSetting(id, name, color, intervalHours)
    if (!result.ok) return result.reason === 'duplicate' ? 'duplicate' : 'empty'
    if (result.oldName !== result.newName) await renameMedication(result.oldName, result.newName)
    return 'ok'
  }

  // 前回の取得分（オフライン時など）を表示している間は、いまの気圧ではないので記録に付けない
  const currentPressure = pressure.fromCache ? null : (pressure.forecast?.current ?? null)

  /** 画面を開いたまま時間がたった気圧は、もう「いまの気圧」ではないので、記録に付けない */
  const snapshot = (): Snapshot => ({
    pressure: pressure.fetchedAt !== null && Date.now() - pressure.fetchedAt < SUBSTITUTE_MS ? currentPressure : null,
    lat: pressure.position?.lat ?? null,
    lon: pressure.position?.lon ?? null,
  })

  /**
   * 記録の日時に合わせた気圧・場所。いまの日時ならいまの気圧を付ける。
   * さかのぼって記録する時は、場所は現在地のまま、その日時の過去の気圧を調べて付ける。
   */
  const snapshotAt = async (ts: number): Promise<Snapshot> => {
    const now = snapshot()
    const age = Date.now() - ts
    // 取得した気圧が古くなっている時は、いまの記録でも調べ直す（電波がなければ気圧なし）
    if (Math.abs(age) < NEAR_NOW_MS && (now.pressure !== null || pressure.fromCache || !pressure.forecast)) return now
    // 過去の気圧は、いまの気圧では代われない。調べられない時は気圧なしで記録する
    const fallback: Snapshot = { ...now, pressure: age < SUBSTITUTE_MS ? now.pressure : null }
    if (now.lat === null || now.lon === null) return fallback
    try {
      const past = await raceTimeout(fetchPressureAt(now.lat, now.lon, ts), 10_000, () => new Error('pressure-history-timeout'))
      return past === null ? fallback : { ...now, pressure: past }
    } catch (e) {
      console.error('[pressure:history]', e)
      return fallback
    }
  }

  const changeTab = (next: Tab) => {
    if (next === 'settings' && tab !== 'settings') setBackTab(tab)
    setTab(next)
    window.scrollTo(0, 0)
  }

  return (
    <>
    <main className="app">
      <Header
        view={tab === 'settings' ? 'settings' : 'home'}
        onToggleSettings={() => changeTab(tab === 'settings' ? backTab : 'settings')}
        auth={auth}
        sync={sync}
        unsyncedCount={unsyncedCount}
      />

      {/* ログインの接続中と、ログイン後に初めてドライブから記録を読み込む間は、砂時計で待ってもらう（失敗したら消える） */}
      {auth.connecting ? (
        <LoadingBanner what="connecting" />
      ) : (
        sync.status === 'syncing' && sync.lastSyncAt === null && <LoadingBanner what="initialLoad" />
      )}

      {/* 電波がない場所でも記録できることを伝える。ネットにつながると自動で同期する */}
      {!online && (
        <p className="banner banner-info" role="status">
          📴 {t('offline.banner')}
        </p>
      )}

      <Suspense fallback={null}>
      {tab === 'settings' && (
        <SettingsPage
          medicines={medicines}
          onAdd={addMedicine}
          onEdit={editMedicine}
          onRemove={removeMedicine}
          onMove={moveMedicine}
          records={records}
          loggedIn={auth.account !== null}
          onImported={reload}
        />
      )}
      </Suspense>

      {/* 記録の画面は、他のタブへ移っても閉じずに隠すだけにして、入力の途中の内容を残す */}
      <div className={tab === 'record' ? 'tab-panel' : 'tab-panel view-hidden'}>
        <PressureCard pressure={pressure} records={records} medicines={medicines} />
        <HeadacheForm
          pressure={currentPressure}
          onSave={async (level, note, ts) => addHeadache(level, note, ts, await snapshotAt(ts))}
        />
        <MedicationForm
          medicines={medicines}
          onSave={async (name, tablets, note, photo, ts) =>
            addMedication(name, tablets, note, photo, ts, await snapshotAt(ts))
          }
        />
        <VitalsForm onSave={async (values, note, ts) => addVitals(values, note, ts, await snapshotAt(ts))} />
      </div>

      <Suspense fallback={null}>
      {tab === 'list' && (
        <HistoryList records={records} medicines={medicines} onUpdate={update} onRemove={(r) => void remove(r)} />
      )}

      {tab === 'dashboard' && <Dashboard records={records} medicines={medicines} forecast={pressure.forecast} fetchedAt={pressure.fetchedAt} />}
      </Suspense>
      <div data-appver />
    </main>
    <BottomDock tab={tab} onTab={changeTab} />
    </>
  )
}
