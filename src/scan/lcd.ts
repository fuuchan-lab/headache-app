/**
 * 液晶（7セグメント）の数字を読むための下ごしらえ。ブラウザ機能に依存しない（テストできる）。
 *
 * 文字の場所を探すモデルは、血圧計の液晶の 3段の大きな数字（最高・最低・脈拍）を、
 * 1つの大きな四角（3行まとめて）として見つけることが多く、そのままでは1行の文字として読めない。
 * また、7セグメントの数字は線と線の間が空いているので、文字を読むモデルが漢字などと読み違える
 * （「101.8」→「旺8」）。そこで、
 * 1. 四角の中の「字の画素」（背景より暗い、または明るい画素）を探し、字ごとのまとまりから 1行ずつの四角に分ける
 * 2. 読む時は、白黒にして明るさの幅を広げ、字の線を太らせて、区切れた線をつなぐ
 */
import type { Box } from './paddle.ts'
import type { RGBAImage } from './rgbaImage.ts'

interface Ink {
  /** 字の画素なら 1（四角の中の位置。幅 w × 高さ h） */
  mask: Uint8Array
  /** 四角の中の明るさ（0〜255） */
  gray: Float32Array
  w: number
  h: number
  x0: number
  y0: number
  /** 字が背景より暗いか（液晶はふつう暗い字。光る表示・有機 EL は明るい字） */
  dark: boolean
}

const clampBox = (img: RGBAImage, b: Box) => {
  const x0 = Math.max(0, Math.floor(b.x0))
  const y0 = Math.max(0, Math.floor(b.y0))
  const x1 = Math.min(img.width, Math.ceil(b.x1))
  const y1 = Math.min(img.height, Math.ceil(b.y1))
  return { x0, y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}

/** 四角の中の明るさ */
function grayOf(img: RGBAImage, x0: number, y0: number, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h)
  const { data, width } = img
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = ((y + y0) * width + x + x0) * 4
      g[y * w + x] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    }
  }
  return g
}

const quantile = (sorted: Float32Array, f: number) => sorted[Math.floor((sorted.length - 1) * f)]

/**
 * 字の画素を探す。周り（四角の 1/8 ほどの範囲）の平均より、はっきり暗い（明るい）画素を字とみなす。
 * 字が暗いか明るいかは、四角の縁（字の無い背景）の明るさで決める
 */
function findInk(img: RGBAImage, box: Box): Ink | null {
  const { x0, y0, w, h } = clampBox(img, box)
  if (w < 8 || h < 8) return null
  const gray = grayOf(img, x0, y0, w, h)
  const sorted = Float32Array.from(gray).sort()
  const lo = quantile(sorted, 0.03)
  const hi = quantile(sorted, 0.97)
  if (hi - lo < 24) return null // 明るさの差がほとんど無い（字が無い）
  const bw = Math.max(1, Math.round(Math.min(w, h) * 0.06))
  const border: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (x < bw || y < bw || x >= w - bw || y >= h - bw) border.push(gray[y * w + x])
  }
  border.sort((a, b) => a - b)
  // 背景（縁）が全体の平均より明るければ、字は暗い（字の分だけ平均は背景から離れる）
  const dark = border[border.length >> 1] >= gray.reduce((s, v) => s + v, 0) / gray.length
  // 周りの平均（積分画像で求める）
  const r = Math.max(4, Math.round(Math.min(w, h) / 8))
  const W = w + 1
  const sum = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x]
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row
    }
  }
  const meanOf = (ax: number, ay: number, bx: number, by: number) =>
    (sum[by * W + bx] - sum[ay * W + bx] - sum[by * W + ax] + sum[ay * W + ax]) / ((bx - ax) * (by - ay))
  const k = Math.max(10, (hi - lo) * 0.2)
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const ay = Math.max(0, y - r)
    const by = Math.min(h, y + r + 1)
    for (let x = 0; x < w; x++) {
      const ax = Math.max(0, x - r)
      const bx = Math.min(w, x + r + 1)
      // 画素そのものではなく、3×3 の平均で比べる（液晶のざらつき・写真の細かいノイズを字と見なさない）
      const v = meanOf(Math.max(0, x - 1), Math.max(0, y - 1), Math.min(w, x + 2), Math.min(h, y + 2))
      const d = v - meanOf(ax, ay, bx, by)
      mask[y * w + x] = (dark ? d < -k : d > k) ? 1 : 0
    }
  }
  // 小さな点（ノイズ）と、液晶の枠・本体の縁のような細長い線は消す
  const minArea = Math.max(6, w * h * 0.0004)
  for (const c of components(mask, w, h)) {
    const cw = c.x1 - c.x0
    const ch = c.y1 - c.y0
    const frame = (cw > w * 0.7 && ch < h * 0.12) || (ch > h * 0.7 && cw < w * 0.12) || (cw > w * 0.9 && ch > h * 0.9 && c.n < cw * ch * 0.25)
    if (c.n < minArea || frame) for (const p of c.pixels) mask[p] = 0
  }
  return { mask, gray, w, h, x0, y0, dark }
}

/**
 * 字の線の太さの見積もり。横に続く字の画素の長さ（縦の線を横切る）と、縦に続く長さ（横の線を横切る）の
 * それぞれの中央値の、小さい方（線に沿って測った長さを除くため）
 */
function strokeWidth(ink: Ink): number {
  const { mask, w, h } = ink
  const median = (outer: number, inner: number, at: (o: number, i: number) => number) => {
    const runs: number[] = []
    for (let o = 0; o < outer; o++) {
      let n = 0
      for (let i = 0; i <= inner; i++) {
        if (i < inner && mask[at(o, i)]) n++
        else if (n > 0) {
          runs.push(n)
          n = 0
        }
      }
    }
    if (runs.length === 0) return Infinity
    runs.sort((a, b) => a - b)
    return runs[runs.length >> 1]
  }
  const sw = Math.min(
    median(h, w, (y, x) => y * w + x),
    median(w, h, (x, y) => y * w + x),
  )
  return Number.isFinite(sw) ? sw : 1
}

/** 字の画素を、横に rx・縦に ry だけ太らせる（区切れた 7セグメントの線を1つの字にまとめる） */
function dilate(mask: Uint8Array, w: number, h: number, rx: number, ry = rx): Uint8Array {
  const tmp = new Uint8Array(mask.length)
  for (let y = 0; y < h; y++) {
    let last = -Infinity
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) last = x
      if (x - last <= rx) tmp[y * w + x] = 1
    }
    last = Infinity
    for (let x = w - 1; x >= 0; x--) {
      if (mask[y * w + x]) last = x
      if (last - x <= rx) tmp[y * w + x] = 1
    }
  }
  const out = new Uint8Array(mask.length)
  for (let x = 0; x < w; x++) {
    let last = -Infinity
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y
      if (y - last <= ry) out[y * w + x] = 1
    }
    last = Infinity
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y
      if (last - y <= ry) out[y * w + x] = 1
    }
  }
  return out
}

interface Blob {
  x0: number
  y0: number
  x1: number
  y1: number
  /** 画素の数 */
  n: number
  /** 画素の位置（keepPixels の時だけ） */
  pixels: number[]
}

/** つながった字の画素のまとまりごとの四角（四角の中の座標） */
function components(mask: Uint8Array, w: number, h: number, keepPixels = true): Blob[] {
  const seen = new Uint8Array(mask.length)
  const out: Blob[] = []
  const stack: number[] = []
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue
    seen[s] = 1
    stack.push(s)
    let x0 = w
    let y0 = h
    let x1 = 0
    let y1 = 0
    let n = 0
    const pixels: number[] = []
    while (stack.length > 0) {
      const p = stack.pop()!
      const px = p % w
      const py = (p - px) / w
      n++
      if (keepPixels) pixels.push(p)
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= mask.length || seen[q] || !mask[q]) continue
        if ((q === p - 1 && px === 0) || (q === p + 1 && px === w - 1)) continue
        seen[q] = 1
        stack.push(q)
      }
    }
    out.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, n, pixels })
  }
  return out
}

/**
 * 四角の中の大きな字を、1行ずつの四角に分ける（画像の座標）。
 * 字のまとまりのうち、いちばん高いものの 4割以上の高さのもの（大きな数字）を、
 * 縦に重なり、横に近いものどうしで1行にまとめる。小さな字（mmHg などの印刷）は、ここでは読まない
 */
export function digitLines(img: RGBAImage, box: Box): { lines: Box[]; dark: boolean | null } {
  const ink = findInk(img, box)
  if (!ink) return { lines: [], dark: null }
  const { w, h, x0, y0, dark } = ink
  // 横は字の線の間・字と字の間をつなぐように太らせ、縦は少しだけ（上下の段がくっつかないように）
  const sw = strokeWidth(ink)
  const rx = Math.max(1, Math.ceil(sw * 0.8))
  const ry = Math.max(1, Math.round(sw * 0.3))
  const blobs = components(dilate(ink.mask, w, h, rx, ry), w, h, false)
    // 縁にくっついたまとまり（液晶の枠・四角の外の物）は字ではない
    .filter((b) => b.x0 > 0 && b.y0 > 0 && b.x1 < w && b.y1 < h)
  const maxH = Math.max(0, ...blobs.map((b) => b.y1 - b.y0))
  if (maxH < 8) return { lines: [], dark }
  const big = blobs.filter((b) => b.y1 - b.y0 >= maxH * 0.4).sort((a, b) => a.x0 - b.x0)
  const lines: { x0: number; y0: number; x1: number; y1: number }[] = []
  for (const b of big) {
    const bh = b.y1 - b.y0
    const line = lines.find((l) => {
      const overlap = Math.min(l.y1, b.y1) - Math.max(l.y0, b.y0)
      const lh = l.y1 - l.y0
      return overlap > Math.min(lh, bh) * 0.5 && b.x0 - l.x1 < Math.max(lh, bh) * 1.2
    })
    if (line) {
      line.x0 = Math.min(line.x0, b.x0)
      line.y0 = Math.min(line.y0, b.y0)
      line.x1 = Math.max(line.x1, b.x1)
      line.y1 = Math.max(line.y1, b.y1)
    } else lines.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 })
  }
  const out = lines
    .map((l) => {
      // 太らせた分を戻し、少し余白を付ける
      const pad = (l.y1 - l.y0) * 0.15
      return {
        x0: Math.max(0, x0 + l.x0 + rx - pad),
        y0: Math.max(0, y0 + l.y0 + ry - pad),
        x1: Math.min(img.width, x0 + l.x1 - rx + pad),
        y1: Math.min(img.height, y0 + l.y1 - ry + pad),
      }
    })
    .sort((a, b) => a.y0 - b.y0)
  // 字が暗いか明るいかは、元の四角（縁が背景）で決めたものを使う（行の四角は縁まで字が来て決められない）
  return { lines: out, dark }
}

/**
 * 読む前の下ごしらえ（認識に渡す大きさにした RGB）。白黒にし、明るさの幅を広げ、
 * 字を暗く・背景を明るくそろえ（光る表示は反転）、字の線を太らせて、区切れた 7セグメントの線をつなぐ
 */
export function lcdPrepare(rgb: Float32Array, w: number, h: number, dark: boolean | null): Float32Array {
  const n = w * h
  const g = new Float32Array(n)
  for (let i = 0; i < n; i++) g[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]
  const sorted = Float32Array.from(g).sort()
  const lo = quantile(sorted, 0.02)
  const hi = quantile(sorted, 0.98)
  // 字が暗いか明るいか分からない時は、多い方（背景）の明るさで決める
  const inkDark = dark ?? quantile(sorted, 0.5) - lo > hi - quantile(sorted, 0.5)
  const span = Math.max(1, hi - lo)
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, (g[i] - lo) / span))
    g[i] = (inkDark ? v : 1 - v) * 255
  }
  // 暗い字を1画素太らせて（最小値）、ならす（平均）
  const thick = new Float32Array(n)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 255
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < w) m = Math.min(m, g[yy * w + xx])
        }
      }
      thick[y * w + x] = m
    }
  }
  const out = new Float32Array(n * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      let c = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < w) {
            s += thick[yy * w + xx]
            c++
          }
        }
      }
      const v = s / c
      const p = (y * w + x) * 3
      out[p] = v
      out[p + 1] = v
      out[p + 2] = v
    }
  }
  return out
}

/** 字が背景より暗いか（四角の縁の明るさで決める）。決められない時は null */
export function inkIsDark(img: RGBAImage, box: Box): boolean | null {
  return findInk(img, box)?.dark ?? null
}

/**
 * 1行の四角の中の字の画素（大津の方法で明るさを2つに分け、字の側を 1 にする）。
 * 行の四角はほとんどが字と液晶の背景なので、全体で1つの境目で分けられる
 */
function lineMask(img: RGBAImage, box: Box, dark: boolean): { mask: Uint8Array; w: number; h: number } | null {
  const { x0, y0, w, h } = clampBox(img, box)
  if (w < 6 || h < 10) return null
  const raw = grayOf(img, x0, y0, w, h)
  // 3×3 でならす（ざらつきを字と見なさない）
  const gray = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      let n = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
            s += raw[yy * w + xx]
            n++
          }
        }
      }
      gray[y * w + x] = s / n
    }
  }
  // 周りの平均（行の高さほどの範囲）より、はっきり暗い（明るい）画素を字とみなす（写り込み・明るさのむらに強い）
  const sorted = Float32Array.from(gray).sort()
  const lo = quantile(sorted, 0.03)
  const hi = quantile(sorted, 0.97)
  if (hi - lo < 24) return null
  const k = (hi - lo) * 0.15
  const R = Math.max(4, Math.round(h * 0.6))
  const W = w + 1
  const sum = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x]
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row
    }
  }
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const ay = Math.max(0, y - R)
    const by = Math.min(h, y + R + 1)
    for (let x = 0; x < w; x++) {
      const ax = Math.max(0, x - R)
      const bx = Math.min(w, x + R + 1)
      const mean = (sum[by * W + bx] - sum[ay * W + bx] - sum[by * W + ax] + sum[ay * W + ax]) / ((bx - ax) * (by - ay))
      const d = gray[y * w + x] - mean
      mask[y * w + x] = (dark ? d < -k : d > k) ? 1 : 0
    }
  }
  // 四角の縁にかかる横長・縦長のまとまり（液晶の枠・影）と、小さな点は消す
  for (const c of components(mask, w, h)) {
    const cw = c.x1 - c.x0
    const ch = c.y1 - c.y0
    const edge = c.x0 === 0 || c.y0 === 0 || c.x1 === w || c.y1 === h
    // 上下の縁にかかる低いまとまりは、枠・上下の段の字の切れ端
    const verticalEdge = (c.y0 === 0 || c.y1 === h) && ch < h * 0.35
    if (c.n < Math.max(4, h * h * 0.002) || verticalEdge || (edge && (cw > w * 0.6 || ch > h * 0.9) && c.n < cw * ch * 0.5)) {
      for (const p of c.pixels) mask[p] = 0
    }
  }
  return { mask, w, h }
}

/** 7セグメントの点灯の並び（上・右上・右下・下・左下・左上・真ん中）と数字 */
const SEGMENT_DIGITS: Record<string, string> = {
  '1111110': '0',
  '0110000': '1',
  '1101101': '2',
  '1111001': '3',
  '0110011': '4',
  '1011011': '5',
  '1011111': '6',
  '0011111': '6',
  '1110000': '7',
  '1110010': '7',
  '1111111': '8',
  '1111011': '9',
  '1110011': '9',
}

/**
 * 液晶の 7セグメントの数字の1行を、線の点き方から読む（文字を読むモデルが読めない、大きな斜めの数字のため）。
 * 斜体を真っすぐに直し、何も無い縦の列で1字ずつに分け、字ごとに7本の線の位置に字の画素があるかを見る。
 * どれか1字でも 7セグメントの数字の形に合わなければ、読まない（null）
 */
export function readSevenSegment(img: RGBAImage, box: Box, dark: boolean): string | null {
  const m = lineMask(img, box, dark)
  if (!m) return null
  const { mask, w, h } = m
  // 字のある縦の範囲（字の画素が多い行）
  const rows = new Array<number>(h).fill(0)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows[y] += mask[y * w + x]
  const rowMax = Math.max(...rows)
  if (rowMax === 0) return null
  let top = 0
  while (top < h && rows[top] < rowMax * 0.08) top++
  let bottom = h - 1
  while (bottom > top && rows[bottom] < rowMax * 0.08) bottom--
  const H = bottom - top + 1
  if (H < 10) return null
  // 斜体の傾き（右上がり）を、空の列がいちばん多くなる傾きで見つけて直す
  let bestShear = 0
  let bestEmpty = -1
  let bestCols: number[] = []
  for (const shear of [0, 0.05, 0.1, 0.15, 0.2, 0.25, -0.05]) {
    const cols = new Array<number>(w + Math.ceil(H * 0.3) + 2).fill(0)
    for (let y = top; y <= bottom; y++) {
      const shift = Math.round((bottom - y) * shear)
      for (let x = 0; x < w; x++) if (mask[y * w + x]) cols[x - shift + Math.ceil(H * 0.06) + 1]++
    }
    let first = cols.findIndex((c) => c > 0)
    let last = cols.length - 1
    while (last > 0 && cols[last] === 0) last--
    let empty = 0
    for (let x = first; x <= last; x++) if (cols[x] === 0) empty++
    if (first < 0) first = 0
    if (empty > bestEmpty) {
      bestEmpty = empty
      bestShear = shear
      bestCols = cols
    }
  }
  const offset = Math.ceil(H * 0.06) + 1
  const at = (x: number, y: number) => {
    // 傾きを直した座標 (x, y) の画素
    const sx = x + Math.round((bottom - y) * bestShear) - offset
    return sx >= 0 && sx < w && y >= 0 && y < h ? mask[y * w + sx] : 0
  }
  // 字ごとの横の範囲（字の画素のある列が続く所）
  if ((globalThis as { __seg?: boolean }).__seg) console.log('shear', bestShear, 'H', H, 'w', w)
  const cells: [number, number][] = []
  for (let x = 0; x < bestCols.length; ) {
    if (bestCols[x] === 0) {
      x++
      continue
    }
    const s = x
    while (x < bestCols.length && bestCols[x] > 0) x++
    cells.push([s, x])
  }
  let text = ''
  for (const [s, e] of cells) {
    const cw = e - s
    // 字の縦の範囲（この列の中）
    let ct = bottom
    let cb = top
    let n = 0
    for (let y = top; y <= bottom; y++) {
      for (let x = s; x < e; x++) {
        if (at(x, y)) {
          n++
          if (y < ct) ct = y
          if (y > cb) cb = y
        }
      }
    }
    const ch = cb - ct + 1
    if ((globalThis as { __seg?: boolean }).__seg) console.log('raw', s, e, ct, cb, n)
    if (n === 0) continue
    // 小さな点: 下の方なら小数点、それ以外（汚れ・記号の切れ端）は読まない
    if (ch < H * 0.3 && cw < H * 0.3) {
      if (ct > top + H * 0.7 && text !== '' && !text.includes('.')) text += '.'
      else if (n > H * 0.5) return null
      continue
    }
    if (ch < H * 0.75) return null // 字の高さに足りない（記号・小さな字）
    if (cw < H * 0.3) {
      text += '1'
      continue
    }
    if (cw > H * 0.9) return null // 2字がくっついている
    const frac = (fx0: number, fy0: number, fx1: number, fy1: number) => {
      let on = 0
      let all = 0
      for (let y = Math.round(top + fy0 * H); y < Math.round(top + fy1 * H); y++) {
        for (let x = Math.round(s + fx0 * cw); x < Math.round(s + fx1 * cw); x++) {
          all++
          on += at(x, y)
        }
      }
      return all === 0 ? 0 : on / all
    }
    const segs = [
      frac(0.3, 0, 0.7, 0.18), // 上
      frac(0.7, 0.15, 1, 0.45), // 右上
      frac(0.7, 0.55, 1, 0.85), // 右下
      frac(0.3, 0.82, 0.7, 1), // 下
      frac(0, 0.55, 0.3, 0.85), // 左下
      frac(0, 0.15, 0.3, 0.45), // 左上
      frac(0.3, 0.41, 0.7, 0.59), // 真ん中
    ]
    // はっきり点いている（0.25 以上）か、はっきり消えている（0.12 未満）かのどちらかでなければ読まない
    if ((globalThis as { __seg?: boolean }).__seg) console.log('cell', s, e, cw, H, segs.map((v) => v.toFixed(2)).join(' '))
    if (segs.some((v) => v >= 0.12 && v < 0.25)) return null
    const digit = SEGMENT_DIGITS[segs.map((v) => (v >= 0.25 ? '1' : '0')).join('')]
    if (digit === undefined) return null
    text += digit
  }
  text = text.replace(/\.$/, '')
  return /^\d+(\.\d+)?$/.test(text) ? text : null
}
