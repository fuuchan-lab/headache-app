import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digitLines, inkIsDark, lcdPrepare } from './lcd.ts'

/** 明るい背景（液晶）に、暗い四角（字）を描いた画像 */
function lcd(w: number, h: number, blocks: [number, number, number, number][], dark = true) {
  const data = new Uint8ClampedArray(w * h * 4)
  const bg = dark ? 200 : 20
  const ink = dark ? 30 : 230
  for (let i = 0; i < w * h; i++) data.set([bg, bg, bg, 255], i * 4)
  for (const [x0, y0, x1, y1] of blocks) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([ink, ink, ink, 255], (y * w + x) * 4)
  }
  return { data, width: w, height: h }
}

/** 7セグメントの「8」に似た字（縦線2本・横線3本、線の間をすき間で区切る） */
function eight(x: number, y: number, s: number): [number, number, number, number][] {
  const t = Math.max(2, Math.round(s / 8))
  return [
    [x + t + 1, y, x + s - t - 1, y + t],
    [x + t + 1, y + s - t / 2, x + s - t - 1, y + s + t / 2],
    [x + t + 1, y + 2 * s - t, x + s - t - 1, y + 2 * s],
    [x, y + t + 1, x + t, y + s - 2],
    [x + s - t, y + t + 1, x + s, y + s - 2],
    [x, y + s + 2, x + t, y + 2 * s - t - 1],
    [x + s - t, y + s + 2, x + s, y + 2 * s - t - 1],
  ]
}

test('液晶の3段の数字（1つの四角）を、1行ずつの四角に分ける', () => {
  const blocks = [...eight(20, 10, 24), ...eight(52, 10, 24), ...eight(84, 10, 24), ...eight(52, 75, 24), ...eight(84, 75, 24), ...eight(70, 140, 16), ...eight(94, 140, 16)]
  const img = lcd(130, 190, blocks)
  const { lines } = digitLines(img, { x0: 0, y0: 0, x1: 130, y1: 190 })
  assert.equal(lines.length, 3)
  // 上から順に、それぞれの段の数字を含む
  assert.ok(lines[0].y0 <= 10 && lines[0].y1 >= 58)
  assert.ok(lines[1].y0 <= 75 && lines[1].y1 >= 123 && lines[1].x0 <= 52)
  assert.ok(lines[2].y0 <= 140 && lines[2].x0 > 50)
})

test('字が暗いか明るいかを、四角の縁の明るさで決める', () => {
  const blocks = eight(20, 10, 24)
  assert.equal(inkIsDark(lcd(60, 70, blocks, true), { x0: 0, y0: 0, x1: 60, y1: 70 }), true)
  assert.equal(inkIsDark(lcd(60, 70, blocks, false), { x0: 0, y0: 0, x1: 60, y1: 70 }), false)
})

test('読む前の下ごしらえは、明るい字（有機 EL）を暗い字に反転し、線を太らせる', () => {
  const w = 10
  const h = 5
  const rgb = new Float32Array(w * h * 3).fill(10)
  // 真ん中の1画素だけ明るい字
  rgb.set([250, 250, 250], (2 * w + 5) * 3)
  const out = lcdPrepare(rgb, w, h, false)
  // 字の所は暗く、周りにも広がり、遠くの背景は明るい
  assert.ok(out[(2 * w + 5) * 3] < 128)
  assert.ok(out[(2 * w + 6) * 3] < 255)
  assert.equal(out[0], 255)
})
