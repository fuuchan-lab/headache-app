/**
 * OCR で読んだ文字（測定器の表示）から、体温・血圧・脈拍・SpO2・体重の値を取り出す。
 * ブラウザ機能に依存しない（テストできる）。端末の中の OCR（localOcr.ts）で使う。
 *
 * 測定器の液晶は、数字だけが大きく出て、「SYS」「mmHg」「℃」などの文字は小さく印刷されていることが多い。
 * OCR は、この小さな文字を読み落としたり、7セグメントの数字を英字と読み違えたり（0→O、1→l、5→S、8→B）、
 * 小数点を読み落としたり（36.5 → 365）する。そこで、
 * 1. 数字の読み違えを直し、日付・時刻・型番の数字は除く
 * 2. 同じ行の、すぐ前後の文字（「SYS 128」「36.5℃」「98%」）で、何の値かを決める
 * 3. 別の四角に分かれた文字（数字の左や上に印刷された「SYS」など）は、いちばん近い数字に結びつける
 * 4. 何の値か書いていない数字は、測定器ごとの決まった並び・大きさ・範囲で決める
 *    （血圧計は上から 最高 > 最低 → 脈拍。体温計は 34.0〜43.0 の小数）
 * どれにも当てはまらない値は推測せず、空（null）のままにする
 */
import type { VitalsValues } from '../vitals.ts'

/** 文字の四角（画像の座標。左上と幅・高さ） */
export interface OcrBox {
  x: number
  y: number
  w: number
  h: number
}

/** OCR で読んだ1か所の文字 */
export interface OcrLine {
  text: string
  /** 写真の中の位置。分からない時（文字だけの時）は省く */
  box?: OcrBox
  /** OCR の自信の度合い（0〜100） */
  confidence?: number
}

/** 見出しの無い数字から血圧を決めるのは、大きな数字がこの数までの時だけ（最高・最低・脈拍と、時刻など） */
const MAX_UNLABELED_BP_NUMBERS = 4

/** これより自信の低い（0〜100）行は使わない */
const MIN_CONFIDENCE = 40

type Kind = 'sys' | 'dia' | 'pulse' | 'spo2' | 'temp' | 'tempF' | 'weight' | 'bp'

interface Label {
  kind: Kind
  /** 行の中の位置（文字の番号） */
  start: number
  end: number
  /** 数字の後ろに付く単位か（℃・%・kg・mmHg・bpm）。前に付く見出し（SYS・最高）とは結びつけ方が違う */
  unit: boolean
}

interface Num {
  /** 小数点を含む、数字だけの文字 */
  digits: string
  value: number
  /** 小数点以下の桁数 */
  decimals: number
  line: number
  start: number
  end: number
  box?: OcrBox
  kind?: Kind
  /** 同じ行の、すぐ後ろの単位（℃・kg など）で何の値か決まったか */
  inlineUnit?: boolean
}

/**
 * 何の値かを表す文字。上から順に探し、見つけた所は空白で消す（同じ文字を数字や別の見出しと読まないため）。
 * OCR は 7セグメントでない小さな印刷の字でも、O と 0、S と 5 などを取り違えるので、両方を受け付ける。
 * 正規表現の後読みは iOS 15 の Safari で使えない（読み込むだけで構文エラーになる）ので、
 * 「直前の文字」は最初の () で取り込み、見出しの位置からは除く（findLabels）
 */
const LABELS: { kind: Kind; re: RegExp; unit: boolean }[] = [
  { kind: 'bp', re: /mm\s*Hg/gi, unit: true },
  { kind: 'spo2', re: /S\s*[pP]\s*[O0oD]\s*2|酸素/g, unit: false },
  { kind: 'spo2', re: /%/g, unit: true },
  // 「101.8°F」の ° は小さく、読み落とされて「1018F」になることが多い
  { kind: 'tempF', re: /[°º]\s*[Ff](?![A-Za-z])|℉|(\d)[Ff](?![A-Za-z])/g, unit: true },
  { kind: 'temp', re: /[°º'`´]\s*C(?![A-Za-z])|℃|(\d)C(?![A-Za-z])|体温/g, unit: true },
  { kind: 'weight', re: /(^|[^A-Za-z])kg(?![A-Za-z])|体重/gi, unit: true },
  { kind: 'sys', re: /(^|[^A-Za-z])(?:SYS(?:TOL[A-Za-z]*)?|[S5]Y[S5])(?![A-Za-z])|最高|収縮期?/gi, unit: false },
  { kind: 'dia', re: /(^|[^A-Za-z])(?:DIA(?:STOL[A-Za-z]*)?|D[I1l]A)(?![A-Za-z])|最低|拡張期?/gi, unit: false },
  { kind: 'pulse', re: /(^|[^A-Za-z])bpm(?![A-Za-z])|\/\s*min|拍\s*\/\s*分/gi, unit: true },
  { kind: 'pulse', re: /PR\s*bpm|PUL(?:SE)?|(^|[^A-Za-z])PR(?![A-Za-z])|脈拍|心拍|脈/gi, unit: false },
]

/** 7セグメントの数字を、OCR が英字と読み違えやすい組み合わせ */
const CONFUSABLE: Record<string, string> = {
  O: '0', o: '0', D: '0', Q: '0',
  l: '1', I: '1', i: '1', '|': '1', '!': '1',
  Z: '2', z: '2',
  Y: '4',
  S: '5', s: '5',
  G: '6', b: '6',
  B: '8',
  g: '9', q: '9',
}
/** 数字の並び（読み違えやすい英字を含む）。英字・数字の途中から始まる並び（「C232」の「32」）は採らない（findNumbers で確かめる） */
const NUMERIC_RUN = /[0-9OoDQlIi|!ZzYSsGbBgq.]+(?![\p{L}\p{N}])/gu
/** 数字の並びの直前に来てはいけない文字（英字・数字・小数点） */
const RUN_BLOCKER = /[\p{L}\p{N}.]/u

/** 全角を半角に、℃ を °C に、小数点の読み違え（, ・ ·）を . にそろえる */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/(\d)[,·•・](?=\d)/g, '$1.')
    .trim()
}

/** 数字の並びの中の英字を、7セグメントで読み違えやすい数字に直す（「l2O」→「120」、「3b.S」→「36.5」） */
export function fixDigits(run: string): string {
  return [...run].map((c) => CONFUSABLE[c] ?? c).join('')
}

/** 1行から、何の値かを表す文字を探し、その所を空白で消した行と一緒に返す */
function findLabels(text: string): { labels: Label[]; masked: string } {
  let masked = text
  const labels: Label[] = []
  for (const { kind, re, unit } of LABELS) {
    for (const m of masked.matchAll(re)) {
      // 最初の () は直前の文字（後読みの代わり）。見出しの位置には含めない
      const skip = m[1]?.length ?? 0
      labels.push({ kind, start: m.index + skip, end: m.index + m[0].length, unit })
    }
    masked = masked.replace(re, (...args: unknown[]) => {
      const s = args[0] as string
      // () の無い正規表現では、2番目は一致した位置（数）になる
      const before = typeof args[1] === 'string' ? args[1] : ''
      return before + ' '.repeat(s.length - before.length)
    })
  }
  return { labels: labels.sort((a, b) => a.start - b.start), masked }
}

/** 1行から数字を探す。日付・時刻（12/10・8:30）、型番（HEM-7120）の数字は除く */
function findNumbers(masked: string, line: number, box: OcrBox | undefined): Num[] {
  const out: Num[] = []
  const content = masked.trim()
  for (const m of masked.matchAll(NUMERIC_RUN)) {
    let run = m[0]
    let start = m.index
    // 英字・数字・小数点のすぐ後ろから始まる部分は、並びの途中（「C232」）。直前がそれ以外になる所まで進める
    // （正規表現の後読みの代わり。並びの中の「|」「!」の後ろからは、数字として始められる）
    while (run !== '' && RUN_BLOCKER.test(masked[start - 1] ?? '')) {
      run = run.slice(1)
      start++
    }
    // 前後の小数点は、数字の一部ではない
    const lead = run.length - run.replace(/^\.+/, '').length
    run = run.replace(/^\.+/, '')
    start += lead
    run = run.replace(/\.+$/, '')
    if (run === '') continue
    const end = start + run.length
    // 本物の数字が1つもない並び（「Bob」など）は、その行にそれしか無い時だけ数字とみなす（大きく出た「BO」= 80）
    if (!/\d/.test(run) && !(run.length >= 2 && run === content)) continue
    const before = masked[start - 1] ?? ''
    const after = masked[end] ?? ''
    if (/[:/-]/.test(before) && /\d/.test(masked[start - 2] ?? '')) continue
    if (/[:/-]/.test(after) &&/\d/.test(fixDigits(masked[end + 1] ?? ''))) continue
    if (before === '-' || before === '#') continue
    const digits = fixDigits(run)
    if (!/^\d+(?:\.\d+)?$/.test(digits)) continue
    const decimals = digits.includes('.') ? digits.length - digits.indexOf('.') - 1 : 0
    // 1つの四角に数字がいくつかある時は、文字の位置から、それぞれの数字の位置を見積もる
    const numBox =
      box && masked.length > 0
        ? { x: box.x + (box.w * start) / masked.length, y: box.y, w: (box.w * (end - start)) / masked.length, h: box.h }
        : undefined
    out.push({ digits, value: Number(digits), decimals, line, start, end, box: numBox })
  }
  return out
}

/** 値として受け付ける範囲（家庭で測る値。打ち間違い・読み違いをはじく）。受け付けない時は null */
function accept(kind: Kind, n: Num): number | null {
  const v = n.value
  const int = n.decimals === 0
  const intDigits = n.digits.split('.')[0].length
  // 体温計・体重計の表示は小数第1位まで。小数第2位まであるのは、℃・kg の記号や汚れを数字と読んだもの
  // （「38.4℃」→「38.94」）が多いので、すぐ後ろに単位が読めた時（婦人体温計の 36.52℃ など）だけ受け付ける
  const decimalsOk = n.decimals === 1 || (n.decimals === 2 && (n.inlineUnit === true || n.digits.endsWith('0')))
  // 先頭が 0 の数字（「03.1」）は、前の字を読み落としたもの
  const leadingZero = intDigits > 1 && n.digits.startsWith('0')
  switch (kind) {
    case 'temp':
      if (!int && decimalsOk && v >= 34 && v <= 43) return v
      // 小数点を読み落とした「365」は 36.5
      if (int && intDigits === 3 && v >= 340 && v <= 430) return v / 10
      return null
    case 'tempF': {
      const f = !int ? (decimalsOk ? v : NaN) : (intDigits === 3 || intDigits === 4) ? v / 10 : NaN
      if (!(f >= 93.2 && f <= 109.4)) return null
      return Math.round((((f - 32) * 5) / 9) * 10) / 10
    }
    case 'weight':
      // 体重計の表示は小数（58.4）。整数だけ（「5」「180」）は、目盛り・ほかの表示の数字なので採らない。
      // 10kg 未満は、読み落とし（「75.6」→「5.6」）のことが多いので採らない
      return !int && decimalsOk && !leadingZero && v >= 10 && v <= 300 ? v : null
    case 'spo2':
      return int && v >= 70 && v <= 100 ? v : null
    case 'pulse':
      return int && v >= 20 && v <= 250 ? v : null
    case 'sys':
      return int && v >= 50 && v <= 300 ? v : null
    case 'dia':
      return int && v >= 30 && v <= 200 ? v : null
    case 'bp':
      return int && v >= 30 && v <= 300 ? v : null
  }
}

/** 同じ行の中で、数字のすぐ後ろの単位、またはすぐ前の見出しで、何の値かを決める */
function bindInline(nums: Num[], labels: Label[]): Set<Label> {
  const used = new Set<Label>()
  nums.forEach((n, i) => {
    const prevEnd = i > 0 ? nums[i - 1].end : -1
    const nextStart = i + 1 < nums.length ? nums[i + 1].start : Infinity
    const after = labels.filter((l) => !used.has(l) && l.unit && l.start >= n.end && l.start < nextStart)
    const before = labels.filter((l) => !used.has(l) && l.end <= n.start && l.end > prevEnd)
    // 後ろの単位（℃・%・kg・bpm）は、その数字のもの。前の見出し（SYS・PR・最高）は、いちばん近いもの
    const unit = after.find((l) => l.kind !== 'bp')
    const head = before.reverse().find((l) => !l.unit)
    const chosen = unit && accept(unit.kind, { ...n, inlineUnit: true }) !== null ? unit : head && accept(head.kind, n) !== null ? head : undefined
    const generic = [...after, ...before].find((l) => l.kind === 'bp')
    if (chosen) {
      n.kind = chosen.kind
      n.inlineUnit = chosen === unit
      used.add(chosen)
    } else if (generic && accept('bp', n) !== null) {
      n.kind = 'bp'
      used.add(generic)
    }
  })
  // 数字が1つだけの行は、見出しが前後どちらにあっても結びつける（「128 SYS」）
  if (nums.length === 1 && !nums[0].kind) {
    const l = labels.find((l) => !used.has(l) && l.kind !== 'bp' && accept(l.kind, nums[0]) !== null)
    if (l) {
      nums[0].kind = l.kind
      used.add(l)
    }
  }
  return used
}

/**
 * 数字の無い四角の見出し（数字の左や上に小さく印刷された「SYS」「%SpO2」）を、近い数字に結びつける。
 * 近さは、数字の字の高さを単位にした、横のすき間＋縦のすき間×1.5＋中心の縦のずれ×0.5。
 * 1つの種類には1つの数字だけ。いちばん近いものから順に決めると、横に並んだ表示（最高・最低・脈拍が左から右）で
 * 隣の見出しに取られることがあるので、全体の近さの合計がいちばん良い組み合わせを選ぶ
 */
const MAX_LABEL_COST = 2.5

function bindByPosition(nums: Num[], labelBoxes: { kind: Kind; box: OcrBox }[]): void {
  const costOf = (n: Num, box: OcrBox) => {
    const h = n.box!.h
    const gapX = Math.max(0, box.x - (n.box!.x + n.box!.w), n.box!.x - (box.x + box.w)) / h
    // 縦は、四角どうしのすき間（見出しが数字の真上・真横にあれば 0）と、中心のずれの両方で測る
    const gapY = Math.max(0, box.y - (n.box!.y + n.box!.h), n.box!.y - (box.y + box.h)) / h
    const dy = Math.abs(box.y + box.h / 2 - (n.box!.y + n.box!.h / 2)) / h
    return gapX + 1.5 * gapY + 0.5 * dy
  }
  const kinds = [...new Set(labelBoxes.map((l) => l.kind))]
  // 種類ごとの候補（近い順に4つまで）
  const options = kinds.map((kind) =>
    nums
      .filter((n) => !n.kind && n.box && accept(kind, n) !== null)
      .map((n) => ({ n, cost: Math.min(...labelBoxes.filter((l) => l.kind === kind).map((l) => costOf(n, l.box))) }))
      .filter((o) => o.cost <= MAX_LABEL_COST)
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 4),
  )
  let best: (Num | null)[] = kinds.map(() => null)
  let bestScore = 0
  const chosen: (Num | null)[] = []
  const search = (i: number, score: number) => {
    if (i === kinds.length) {
      if (score > bestScore) {
        bestScore = score
        best = [...chosen]
      }
      return
    }
    chosen.push(null)
    search(i + 1, score)
    chosen.pop()
    for (const o of options[i]) {
      if (chosen.includes(o.n)) continue
      chosen.push(o.n)
      search(i + 1, score + (MAX_LABEL_COST - o.cost) + 0.01)
      chosen.pop()
    }
  }
  search(0, 0)
  best.forEach((n, i) => {
    if (n) n.kind = kinds[i]
  })
}

/** 読んだ順（上から下・左から右）。位置が分からない時は、渡された行の順 */
function readingOrder(a: Num, b: Num): number {
  if (!a.box || !b.box) return a.line - b.line || a.start - b.start
  const ay = a.box.y + a.box.h / 2
  const by = b.box.y + b.box.h / 2
  return Math.abs(ay - by) < Math.min(a.box.h, b.box.h) * 0.5 ? a.box.x - b.box.x : ay - by
}

const heightOf = (n: Num) => n.box?.h ?? 0

/** OCR で読んだ文字から、測った値を取り出す。見つからない項目は null */
export function extractVitals(lines: OcrLine[]): VitalsValues {
  const values: VitalsValues = { systolic: null, diastolic: null, pulse: null, spo2: null, temperature: null, weight: null }
  const nums: Num[] = []
  const labelBoxes: { kind: Kind; box: OcrBox }[] = []
  /** 写真のどこかに見えた見出し・単位（「mmHg」が見えたら血圧計、「%」「SpO2」が見えたらパルスオキシメーター） */
  const seen = new Set<Kind>()

  lines.forEach((line, i) => {
    const text = normalizeText(line.text)
    // 自信の低い読み取りは、模様や区切れた 7セグメントの線を、でたらめな文字に読んだものが多い
    if (text === '' || (line.confidence !== undefined && line.confidence < MIN_CONFIDENCE)) return
    const { labels, masked } = findLabels(text)
    for (const l of labels) seen.add(l.kind)
    const found = findNumbers(masked, i, line.box)
    const used = bindInline(found, labels)
    nums.push(...found)
    // 数字の無い四角の見出しは、位置で近くの数字に結びつける（何の値か1つに決まるものだけ）
    if (found.length === 0 && line.box) {
      const kinds = new Set(labels.filter((l) => !used.has(l) && l.kind !== 'bp').map((l) => l.kind))
      if (kinds.size === 1) labelBoxes.push({ kind: [...kinds][0], box: line.box })
    }
  })
  // オムロンの血圧計の多くは、液晶の横に家庭血圧の基準値「135」「85」が印刷されている。
  // 液晶の数字が読めないと、これを測った値と取り違えるので、両方が見えた時は、どちらも測った値とみなさない
  // （「-135」のように目盛りの線と続けて読まれることもあるので、読んだ文字そのもので確かめる）
  const allText = lines.map((l) => normalizeText(l.text)).join(' ')
  if (/(^|\D)135(?!\d)/.test(allText) && /(^|\D)85(?!\d)/.test(allText)) {
    for (const n of nums.filter((n) => n.decimals === 0 && (n.value === 135 || n.value === 85))) nums.splice(nums.indexOf(n), 1)
  }
  bindByPosition(nums, labelBoxes)

  // 写真の中の大きな数字だけを候補にする（本体に印刷された細かい数字・型番・日時をはじく）
  const maxH = Math.max(0, ...nums.map(heightOf))
  const prominent = (n: Num) => !n.box || maxH === 0 || n.box.h >= maxH * 0.35
  /** 写真の中の文字のうち、いちばん大きな字の高さ（数字が見出し・ロゴより小さい時は、測った値ではない） */
  const maxLineH = Math.max(0, ...lines.map((l) => l.box?.h ?? 0))
  const large = (n: Num) => !n.box || n.box.h >= maxLineH * 0.5
  const used = new Set<Num>()
  const take = (n: Num) => used.add(n)
  const free = (n: Num) => !used.has(n)
  const biggest = (list: Num[]) => list.reduce<Num | null>((best, n) => (!best || heightOf(n) > heightOf(best) ? n : best), null)

  // 1. 何の値か分かった数字（同じ種類がいくつかある時は、大きく出ている方）
  const labeled = (kind: Kind) => biggest(nums.filter((n) => free(n) && n.kind === kind && accept(kind, n) !== null))
  const fromLabel = (kind: Kind, key: keyof VitalsValues) => {
    const n = labeled(kind)
    if (n && values[key] === null) {
      values[key] = accept(kind, n)
      take(n)
    }
  }
  fromLabel('temp', 'temperature')
  fromLabel('tempF', 'temperature')
  fromLabel('weight', 'weight')
  fromLabel('spo2', 'spo2')
  fromLabel('pulse', 'pulse')
  fromLabel('sys', 'systolic')
  fromLabel('dia', 'diastolic')
  if (values.systolic !== null && values.diastolic !== null && values.systolic <= values.diastolic) {
    // 最高が最低以下なのは、読み違い。どちらも信用しない
    values.systolic = null
    values.diastolic = null
  }

  const bpSeen = seen.has('sys') || seen.has('dia') || seen.has('bp')
  const oxSeen = seen.has('spo2')
  const tempSeen = seen.has('temp') || seen.has('tempF')

  // 2. 体温計: 34.0〜43.0 の小数。小数点を読み落とした「365」は、℃ が見えた時か、いちばん大きな数字の時だけ 36.5 とみなす
  // （血圧計・パルスオキシメーターの写真では、3桁の数字は体温ではない）
  if (values.temperature === null) {
    const decimal = biggest(nums.filter((n) => free(n) && prominent(n) && !n.kind && n.decimals > 0 && accept('temp', n) !== null))
    const top = biggest(nums.filter((n) => free(n) && large(n)))
    const missingDot =
      bpSeen || oxSeen
        ? null
        : biggest(nums.filter((n) => free(n) && prominent(n) && !n.kind && n.decimals === 0 && accept('temp', n) !== null && (tempSeen || n === top)))
    const n = decimal ?? missingDot
    if (n) {
      values.temperature = accept('temp', n)
      take(n)
    }
  }

  // 3. 血圧計: 上から 最高 → 最低 → 脈拍。何の値か書いていない数字は、大きさと並びで決める
  const pool = nums
    .filter((n) => free(n) && prominent(n) && (!n.kind || n.kind === 'bp') && n.decimals === 0 && /^\d{2,3}$/.test(n.digits))
    .sort(readingOrder)
  if (!oxSeen && (values.systolic === null || values.diastolic === null)) {
    const validPair = (s: Num, d: Num) => accept('sys', s) !== null && accept('dia', d) !== null && s.value > d.value
    let pair: [Num, Num] | null = null
    if (values.systolic !== null) {
      const sysNum = nums.find((n) => used.has(n) && n.kind === 'sys')
      const d = pool.find((n) => (!sysNum || readingOrder(sysNum, n) < 0) && accept('dia', n) !== null && n.value < values.systolic!)
      if (d) {
        values.diastolic = d.value
        take(d)
      }
    } else if (values.diastolic !== null) {
      const diaNum = nums.find((n) => used.has(n) && n.kind === 'dia')
      const s = [...pool].reverse().find((n) => (!diaNum || readingOrder(n, diaNum) < 0) && accept('sys', n) !== null && n.value > values.diastolic!)
      if (s) {
        values.systolic = s.value
        take(s)
      }
    } else if (pool.length >= 2 && (bpSeen || pool.length <= MAX_UNLABELED_BP_NUMBERS)) {
      // 「mmHg」「SYS」などが見えないのに大きな数字がたくさんある写真（針の血圧計の目盛り 20・60・100・160…）は、血圧計の液晶ではない
      // いちばん大きな2つ（最高・最低は、脈拍より大きく出る）を上から順に。合わなければ、並びの順に隣どうし
      const big = [...pool].sort((a, b) => heightOf(b) - heightOf(a)).slice(0, 2).sort(readingOrder)
      if (pool.some((n) => n.box) && validPair(big[0], big[1])) pair = [big[0], big[1]]
      for (let i = 0; !pair && i + 1 < pool.length; i++) if (validPair(pool[i], pool[i + 1])) pair = [pool[i], pool[i + 1]]
    }
    if (pair) {
      const [s, d] = pair
      // 脈拍: 最低の後に出る数字
      const p = values.pulse === null ? pool.find((n) => n !== s && n !== d && free(n) && readingOrder(d, n) < 0 && accept('pulse', n) !== null) : undefined
      // 「mmHg」「SYS」などが見えない時は、3つ（最高・最低・脈拍）がそろった時だけ血圧計とみなす
      if (bpSeen || p || values.pulse !== null) {
        values.systolic = s.value
        values.diastolic = d.value
        take(s)
        take(d)
        if (p) {
          values.pulse = p.value
          take(p)
        }
      }
    }
  }
  // 最低だけ読めて最高が読めない時は、最低も使わない（最高の位置の数字を読めなかった写真では、
  // 最低の見出しに結びついた数字が、測定中のカフ圧などのことがある）
  if (values.systolic === null && values.diastolic !== null) values.diastolic = null
  // 血圧が分かっていて、脈拍だけ見出しが無い時は、最低の後の数字
  if (values.pulse === null && values.diastolic !== null && values.systolic !== null) {
    const diaNum = nums.find((n) => used.has(n) && n.value === values.diastolic && n.decimals === 0)
    const p = pool.find((n) => free(n) && (!diaNum || readingOrder(diaNum, n) < 0) && accept('pulse', n) !== null)
    if (p) {
      values.pulse = p.value
      take(p)
    }
  }

  // 4. パルスオキシメーター: 「SpO2」「%」が見えた時だけ。SpO2 は 70〜100、脈拍はその後の数字
  if (oxSeen) {
    const ints = nums.filter((n) => free(n) && prominent(n) && !n.kind && n.decimals === 0).sort(readingOrder)
    if (values.spo2 === null) {
      const n = ints.find((n) => accept('spo2', n) !== null)
      if (n) {
        values.spo2 = n.value
        take(n)
      }
    }
    if (values.pulse === null && values.spo2 !== null) {
      const n = ints.find((n) => free(n) && accept('pulse', n) !== null)
      if (n) {
        values.pulse = n.value
        take(n)
      }
    }
  }

  // 5. 体重計: kg が見えなくても、ほかに何も読めず、いちばん大きな数字が小数なら体重。
  // ただし 30〜46 は、体温計の数字を読み違えたもの（37.8 → 31.8）と、93.2〜109.4 は、華氏の体温計（°F を読み落とした 98.6）と、
  // 150 以上はポンド表示（175.6 lb）と、20 未満はストーン表示（11.3 st）と見分けられないので、kg が見えない時は採らない
  if (values.weight === null && !bpSeen && !oxSeen && !tempSeen && Object.values(values).every((v) => v === null)) {
    const top = biggest(nums.filter((n) => free(n) && large(n)))
    if (top && top.decimals > 0 && !top.kind && top.value >= 20 && top.value < 150 && !(top.value >= 30 && top.value < 46) && !(top.value >= 93.2 && top.value <= 109.4) && accept('weight', top) !== null) {
      values.weight = top.value
      take(top)
    }
  }
  return values
}
