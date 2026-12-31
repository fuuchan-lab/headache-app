import { useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts'
import {
  DAY,
  MIN_SPAN,
  autoWindow,
  chooseTicks,
  clampWindow,
  coversAll,
  extent,
  presetWindow,
  thinPoints,
  zoomWindow,
  type TimeWindow,
} from '../chartView.ts'
import { outlookSeries } from '../forecast.ts'
import { recordTitle } from '../format.ts'
import { useChartGestures } from '../hooks/useChartGestures.ts'
import { LOCALES } from '../i18n/context.ts'
import { useI18n } from '../i18n/useI18n.ts'
import { localizeMedicineName } from '../medicineNames.ts'
import { colorFor, type Medicine } from '../settings.ts'
import { LEVEL_COLORS, type AppRecord, type HeadacheLevel } from '../types.ts'
import type { PressureForecast } from '../weather.ts'
import { PillIcon } from './PillIcon.tsx'
import { RecordPopup } from './RecordPopup.tsx'
import { StickyIcon } from './StickyIcon.tsx'

/** 表示範囲のプリセット（時間）。「全体」は記録全体に自動で合わせる */
const PRESET_HOURS = [6, 24, 72, 168, 720]
/** ＋/－ボタン1回の拡大・縮小の倍率 */
const ZOOM_STEP = 2
const ICON_SIZE = 20
/** 錠剤アイコンを重ねる時の横のずらし幅 (px) */
const PILL_OVERLAP = 8
/** 横軸の線から、錠剤アイコン・付箋アイコンまでの距離 (px) */
const PILL_ABOVE_AXIS = ICON_SIZE / 2 + 2
const NOTE_BELOW_AXIS = ICON_SIZE / 2 + 4
/** 指で押しやすいよう、見た目より広くする当たり判定の半径 (px) */
const HIT_RADIUS = 18

interface Point {
  t: number
  /** 頭痛の記録の点だけが持つ。タップで詳細を開くために使う */
  id?: string
  pressure?: number
  level?: number
  /** 予報の気圧（点線で描く） */
  ahead?: number
}

/** 気圧の点を間引く細かさ。見えている幅を、この数に区切る（スマホの画面の幅の点の数に近い値） */
const PRESSURE_BUCKETS = 300

const PRESSURE_COLOR = '#0f766e'

interface MedMark {
  id: string
  t: number
  title: string
  name: string
  color: string
  /** まるごとの錠剤アイコンの数（2錠なら2つ） */
  whole: number
  /** 0.5錠の端数があれば、半分のアイコンを最後に1つ足す */
  half: boolean
}

interface NoteMark {
  id: string
  t: number
  title: string
}

/** 錠数を、まるごとのアイコン数と半分のアイコン有無にする（重ねるのは最大6つ） */
function pillCounts(tablets: number): { whole: number; half: boolean } {
  const half = tablets - Math.floor(tablets) >= 0.5
  const whole = Math.min(Math.floor(tablets), half ? 5 : 6)
  return { whole: whole === 0 && !half ? 1 : whole, half }
}

interface LevelDotProps {
  cx?: number
  cy?: number
  payload?: Point
  onToggle: (tip: Omit<Tip, 'window'>) => void
  label: (level: HeadacheLevel) => string
}

/** 頭痛の点をタップした時に出す吹き出し。位置はグラフの左上からの px */
interface Tip {
  id: string
  x: number
  y: number
  chartWidth: number
  /** 出した時の表示範囲。移動・拡大で点の位置が変わったら出さない */
  window: string
}

/** 吹き出しの幅の半分 (px)。グラフの左右からはみ出さない位置に寄せる */
const TIP_HALF_WIDTH = 90

/** 頭痛レベルの点。レベルに応じた色で描き、タップで吹き出しを出し入れする（気圧だけの点では描かない） */
function LevelDot({ cx, cy, payload, onToggle, label }: LevelDotProps) {
  if (cx === undefined || cy === undefined || payload?.level === undefined || !payload.id) return null
  const id = payload.id
  const level = payload.level as HeadacheLevel
  return (
    <g
      role="button"
      aria-label={label(level)}
      className="level-dot"
      style={{ cursor: 'pointer' }}
      onClick={(e) => {
        const chartWidth = e.currentTarget.closest('.chart')?.clientWidth ?? 0
        onToggle({ id, x: cx, y: cy, chartWidth })
      }}
    >
      <circle cx={cx} cy={cy} r={HIT_RADIUS} fill="transparent" />
      <circle cx={cx} cy={cy} r={5} fill={LEVEL_COLORS[level]} stroke="#ffffff" strokeWidth={1.5} />
    </g>
  )
}

/** 表示中: null は「全体」（記録の量に合わせて自動）、それ以外は拡大・移動した範囲 */
type View = { window: TimeWindow; hours: number | null } | null

interface Props {
  records: AppRecord[]
  medicines: Medicine[]
  /** 現在地の気圧の予報。取得した時刻より先を点線で描く */
  forecast: PressureForecast | null
  fetchedAt: number | null
  /** 「今」の縦線の位置と、プリセットの範囲の基準 */
  now: number
}

export function PressureChart({ records, medicines, forecast, fetchedAt, now }: Props) {
  const { t, lang } = useI18n()
  const [view, setView] = useState<View>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)

  // 吹き出しは、点と吹き出し以外の場所をタップしたら消す（点をもう一度タップした時は、点の側で消す）
  useEffect(() => {
    if (!tip) return
    const close = (e: MouseEvent) => {
      if (e.target instanceof Element && !e.target.closest('.level-dot, .chart-tip')) setTip(null)
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [tip])

  // この先の気圧（予報）。わかる範囲（3日先まで）を点線でつなぐ
  const outlook = useMemo(
    () => (forecast && fetchedAt ? outlookSeries(forecast, fetchedAt) : []),
    [forecast, fetchedAt],
  )

  // 記録の時刻と予報の終わりまでがすべて収まる範囲。記録が増えれば、この範囲も自動で広がる
  const auto = useMemo(
    () =>
      autoWindow([
        ...records.filter((r) => r.type !== 'pressure' || r.pressure !== null).map((r) => r.ts),
        ...(outlook.length > 0 ? [outlook[0].t, outlook[outlook.length - 1].t] : []),
      ]),
    [records, outlook],
  )
  const win = view ? clampWindow(view.window, auto) : auto
  const spanMs = win.to - win.from

  const applyWindow = (w: TimeWindow, hours: number | null = null) =>
    setView(coversAll(w, auto) ? null : { window: w, hours })
  const zoomBy = (factor: number) => applyWindow(zoomWindow(win, factor, 0.5, auto))

  const { setContainer, handlers } = useChartGestures({ window: win, limits: auto, onChange: (w) => applyWindow(w) })

  const { from: winFrom, to: winTo } = win
  const { points, meds, notes, pressureDomain } = useMemo(() => {
    // 端の線が途切れないよう、範囲の外側も半分の幅だけ含める
    const margin = (winTo - winFrom) / 2
    const near = records.filter((r) => r.ts >= winFrom - margin && r.ts <= winTo + margin).sort((a, b) => a.ts - b.ts)
    const visible = near.filter((r) => r.ts >= winFrom && r.ts <= winTo)
    const all: Point[] = near.flatMap((r): Point[] => {
      if (r.type === 'headache') return [{ t: r.ts, id: r.id, level: r.level, pressure: r.pressure ?? undefined }]
      if (r.type === 'pressure' && r.pressure !== null) return [{ t: r.ts, pressure: r.pressure }]
      return []
    })
    // 予報の点。先頭（取得した時刻の気圧）で実績の線とつながる
    const aheadNear = outlook.filter((p) => p.t >= winFrom - margin && p.t <= winTo + margin)
    for (const p of aheadNear) all.push({ t: p.t, ahead: p.hpa })
    all.sort((a, b) => a.t - b.t)
    const points = thinPoints(all, (winTo - winFrom) / PRESSURE_BUCKETS, (p) =>
      p.id === undefined && p.ahead === undefined ? (p.pressure ?? null) : null,
    )
    const meds: MedMark[] = visible.flatMap((r): MedMark[] =>
      r.type === 'medication'
        ? [
            {
              id: r.id,
              t: r.ts,
              title: recordTitle(r, t, lang),
              name: r.name,
              color: colorFor(medicines, r.name),
              ...pillCounts(r.tablets ?? 1),
            },
          ]
        : [],
    )
    // メモのある記録には付箋マークを付ける
    const notes: NoteMark[] = visible.flatMap((r): NoteMark[] =>
      r.type !== 'pressure' && r.note ? [{ id: r.id, t: r.ts, title: recordTitle(r, t, lang) }] : [],
    )
    // アイコンを軸の位置に置くため、気圧軸の範囲は自分で計算する（見えている範囲の気圧に合わせる）
    const inView = [
      ...(visible.length > 0 ? visible : near).flatMap((r) => (r.pressure !== null ? [r.pressure] : [])),
      ...aheadNear.filter((p) => p.t >= winFrom && p.t <= winTo).map((p) => p.hpa),
    ]
    const [low, high] = inView.length ? extent(inView) : [992, 1028]
    const pressureDomain: [number, number] = [Math.floor(low) - 2, Math.ceil(high) + 2]
    return { points, meds, notes, pressureDomain }
  }, [records, outlook, medicines, winFrom, winTo, t, lang])

  const usedMeds = useMemo(() => {
    const seen = new Map<string, string>()
    for (const m of meds) seen.set(m.name, m.color)
    return [...seen]
  }, [meds])

  const opened = openId ? records.find((r) => r.id === openId) : undefined
  const windowKey = `${winFrom}-${winTo}`
  const tipRecord = tip?.window === windowKey ? records.find((r) => r.id === tip.id) : undefined
  const ticks = useMemo(() => chooseTicks({ from: winFrom, to: winTo }), [winFrom, winTo])
  const plottable = useMemo(() => records.filter((r) => r.type === 'headache' || r.pressure !== null).length, [records])

  if (plottable < 2) {
    return (
      <section className="card">
        <h2>{t('chart.title')}</h2>
        <p className="muted">{t('chart.empty')}</p>
      </section>
    )
  }

  const pressureName = t('chart.pressure')
  const aheadName = t('chart.forecast')
  const nowInView = outlook.length > 0 && now >= win.from && now <= win.to
  // 軸の線の位置（ここを基準に、錠剤は少し上・付箋は少し下へずらして描く）
  const axisY = pressureDomain[0] + 0.01
  const tickLabel = (v: number) => {
    const d = new Date(v)
    const date = `${d.getMonth() + 1}/${d.getDate()}`
    if (ticks.unit === 'hour') return d.getHours() === 0 ? date : t('chart.hour', { h: d.getHours() })
    // 1年近く以上の長い期間は、年も付ける
    return spanMs > 300 * DAY ? `${String(d.getFullYear()).slice(2)}/${date}` : date
  }

  return (
    <section className="card">
      <div className="row">
        <h2>{t('chart.title')}</h2>
        <div className="zoom">
          <button aria-label={t('chart.zoomOut')} title={t('chart.zoomOut')} disabled={view === null} onClick={() => zoomBy(1 / ZOOM_STEP)}>
            －
          </button>
          <button aria-label={t('chart.zoomIn')} title={t('chart.zoomIn')} disabled={spanMs <= MIN_SPAN} onClick={() => zoomBy(ZOOM_STEP)}>
            ＋
          </button>
        </div>
      </div>
      <div className="seg">
        <button className={view === null ? 'on' : ''} onClick={() => setView(null)}>
          {t('chart.all')}
        </button>
        {PRESET_HOURS.map((h) => (
          <button
            key={h}
            className={view?.hours === h ? 'on' : ''}
            onClick={() => applyWindow(presetWindow(h, now, auto), h)}
          >
            {h < 24 ? t('chart.hours', { n: h }) : t('chart.days', { n: h / 24 })}
          </button>
        ))}
      </div>
      <div className="chart" ref={setContainer} {...handlers}>
        <ResponsiveContainer width="100%" height={290}>
          {/* accessibilityLayer はグラフ全体をフォーカスできるようにするもので、タップすると黒い枠が出るので切る */}
          <ComposedChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: -12 }} accessibilityLayer={false}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={[win.from, win.to]}
              allowDataOverflow
              ticks={ticks.values}
              tickFormatter={tickLabel}
              tick={{ fontSize: 11 }}
              // 軸の線と目盛りの文字の間に、付箋アイコンを置く余白をつくる
              height={50}
              tickMargin={26}
            />
            <YAxis yAxisId="p" domain={pressureDomain} allowDataOverflow tick={{ fontSize: 11 }} />
            <YAxis
              yAxisId="l"
              orientation="right"
              domain={[0, 5]}
              ticks={[0, 1, 2, 3, 4, 5]}
              tick={{ fontSize: 11 }}
              width={24}
            />
            {/* 「今」の位置。ここから右が予報 */}
            {nowInView && (
              <ReferenceLine
                yAxisId="p"
                x={now}
                stroke="currentColor"
                strokeOpacity={0.45}
                strokeDasharray="2 3"
                label={{ value: t('spark.now'), position: 'insideTopLeft', fontSize: 11, fill: 'currentColor' }}
              />
            )}
            {meds.map((m) => (
              <ReferenceLine key={m.id} yAxisId="p" x={m.t} stroke={m.color} strokeDasharray="4 3" strokeOpacity={0.7} />
            ))}
            <Line
              type="monotone"
              yAxisId="p"
              dataKey="pressure"
              name={pressureName}
              stroke={PRESSURE_COLOR}
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
            {outlook.length > 0 && (
              <Line
                type="monotone"
                yAxisId="p"
                dataKey="ahead"
                name={aheadName}
                stroke={PRESSURE_COLOR}
                strokeWidth={2}
                strokeDasharray="5 4"
                strokeOpacity={0.8}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            <Line
              type="monotone"
              yAxisId="l"
              dataKey="level"
              name={t('chart.headache')}
              stroke="#dc2626"
              strokeWidth={2}
              connectNulls
              dot={
                <LevelDot
                  onToggle={(next) => setTip(tip?.id === next.id && tipRecord ? null : { ...next, window: windowKey })}
                  label={(level) =>
                    t('chart.openRecord', { title: t('history.headache', { level, label: t(`level.${level}`) }) })
                  }
                />
              }
              activeDot={false}
              isAnimationActive={false}
            />
            {meds.map((m) => (
              <ReferenceDot
                key={m.id}
                yAxisId="p"
                x={m.t}
                y={axisY}
                shape={({ cx, cy }) => {
                  const total = m.whole + (m.half ? 1 : 0)
                  const centerY = (cy ?? 0) - PILL_ABOVE_AXIS
                  const hitHalfWidth = Math.max(((total - 1) * PILL_OVERLAP) / 2 + ICON_SIZE / 2, HIT_RADIUS)
                  return (
                    <g
                      role="button"
                      aria-label={t('chart.openRecord', { title: m.title })}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setOpenId(m.id)}
                    >
                      {/* 重ねた錠剤アイコン全体を覆う当たり判定 */}
                      <rect
                        x={(cx ?? 0) - hitHalfWidth}
                        y={centerY - HIT_RADIUS}
                        width={hitHalfWidth * 2}
                        height={HIT_RADIUS * 2}
                        fill="transparent"
                      />
                      {Array.from({ length: total }, (_, i) => (
                        <PillIcon
                          key={i}
                          color={m.color}
                          size={ICON_SIZE}
                          half={m.half && i === total - 1}
                          x={(cx ?? 0) - ICON_SIZE / 2 + (i - (total - 1) / 2) * PILL_OVERLAP}
                          y={centerY - ICON_SIZE / 2}
                        />
                      ))}
                    </g>
                  )
                }}
              />
            ))}
            {notes.map((n) => (
              <ReferenceDot
                key={n.id}
                yAxisId="p"
                x={n.t}
                y={axisY}
                shape={({ cx, cy }) => {
                  const centerY = (cy ?? 0) + NOTE_BELOW_AXIS
                  return (
                    <g
                      role="button"
                      aria-label={t('chart.openNote', { title: n.title })}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setOpenId(n.id)}
                    >
                      <circle cx={cx} cy={centerY} r={HIT_RADIUS} fill="transparent" />
                      <StickyIcon size={ICON_SIZE} x={(cx ?? 0) - ICON_SIZE / 2} y={centerY - ICON_SIZE / 2} />
                    </g>
                  )
                }}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
        {tip && tipRecord?.type === 'headache' && (
          <div
            className={tip.y < 130 ? 'chart-tip below' : 'chart-tip'}
            style={{
              left: Math.max(TIP_HALF_WIDTH, Math.min(tip.x, tip.chartWidth - TIP_HALF_WIDTH)),
              top: tip.y,
              width: TIP_HALF_WIDTH * 2,
            }}
          >
            <div>{new Date(tipRecord.ts).toLocaleString(LOCALES[lang])}</div>
            {tipRecord.pressure !== null && (
              <div style={{ color: 'var(--accent)' }}>
                {pressureName} : {tipRecord.pressure.toFixed(1)} hPa
              </div>
            )}
            <div style={{ color: 'var(--danger)' }}>
              {t('chart.headache')} : {tipRecord.level}
            </div>
            <button
              onClick={() => {
                setTip(null)
                setOpenId(tipRecord.id)
              }}
            >
              {t('chart.detail')}
            </button>
          </div>
        )}
      </div>
      <p className="muted small">{t('chart.zoomHint')}</p>
      <ul className="legend">
        <li>
          <span className="swatch" style={{ background: PRESSURE_COLOR }} />
          {t('chart.legendPressure')}
        </li>
        {outlook.length > 0 && (
          <li>
            <span className="swatch swatch-dashed" style={{ color: PRESSURE_COLOR }} />
            {t('chart.legendForecast')}
          </li>
        )}
        <li>
          <span className="swatch" style={{ background: '#dc2626' }} />
          {t('chart.legendHeadache')}
        </li>
        {usedMeds.map(([name, color]) => (
          <li key={name}>
            <PillIcon color={color} size={16} />
            {localizeMedicineName(name, lang)}
          </li>
        ))}
        {notes.length > 0 && (
          <li>
            <StickyIcon size={16} />
            {t('chart.legendNote')}
          </li>
        )}
      </ul>
      {opened && opened.type !== 'pressure' && (
        <RecordPopup record={opened} medicines={medicines} onClose={() => setOpenId(null)} />
      )}
    </section>
  )
}
