/**
 * 画素の並び（RGBA）としての画像と、それを回す計算。ブラウザ機能に依存しない（テストできる）。
 * 端末の中の OCR（paddle.ts）で使う
 */

export interface RGBAImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** 90度単位で右に回す（横倒しに撮った写真のため）。何度回しても1回の走査で済ませる */
export function rotate90(img: RGBAImage, times: number): RGBAImage {
  const n = ((times % 4) + 4) % 4
  if (n === 0) return img
  const { data, width: w, height: h } = img
  // 1画素（RGBA の4バイト）を、32ビットの数1つとしてまとめて写す
  const src = new Uint32Array(data.buffer, data.byteOffset, w * h)
  const out = new Uint8ClampedArray(data.length)
  const dst = new Uint32Array(out.buffer)
  const ow = n === 2 ? w : h
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 右に 90°: (x, y) → (h-1-y, x)、180°: (w-1-x, h-1-y)、270°: (y, w-1-x)
      const nx = n === 1 ? h - 1 - y : n === 2 ? w - 1 - x : y
      const ny = n === 1 ? x : n === 2 ? h - 1 - y : w - 1 - x
      dst[ny * ow + nx] = src[y * w + x]
    }
  }
  return { data: out, width: ow, height: n === 2 ? h : w }
}

/**
 * ぼかす（半径 r の箱形の平均を、横・縦の順に。r が大きくても、画素ごとの計算の量は変わらない）。
 * 液晶の 7セグメントの数字は、線と線の間が空いているので、文字の場所を探すモデルが1つの字と見なさないことがある。
 * ぼかして線どうしをつなぐと、見つかりやすくなる（読む時は、ぼかす前の画像を使う）
 */
export function boxBlur(img: RGBAImage, r: number): RGBAImage {
  const { data, width: w, height: h } = img
  const out = new Uint8ClampedArray(data.length)
  if (r < 1) {
    out.set(data)
    return { data: out, width: w, height: h }
  }
  const tmp = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0
      let n = 0
      for (let x = -r; x < w; x++) {
        if (x + r < w) {
          sum += data[(y * w + x + r) * 4 + c]
          n++
        }
        if (x - r - 1 >= 0) {
          sum -= data[(y * w + x - r - 1) * 4 + c]
          n--
        }
        if (x >= 0) tmp[(y * w + x) * 3 + c] = sum / n
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0
      let n = 0
      for (let y = -r; y < h; y++) {
        if (y + r < h) {
          sum += tmp[((y + r) * w + x) * 3 + c]
          n++
        }
        if (y - r - 1 >= 0) {
          sum -= tmp[((y - r - 1) * w + x) * 3 + c]
          n--
        }
        if (y >= 0) out[(y * w + x) * 4 + c] = sum / n
      }
    }
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 255
  return { data: out, width: w, height: h }
}
