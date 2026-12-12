import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxesFromMap, largestBoxes, readBoxes, rotateBox, type OrtSession, type PaddleEngine } from './paddle.ts'
import { boxBlur, rotate90 } from './rgbaImage.ts'

test('文字らしさの地図から、つながった領域ごとに四角を取り出す', () => {
  const w = 40
  const h = 20
  const map = new Float32Array(w * h)
  const fill = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) map[y * w + x] = v
  }
  fill(2, 3, 12, 8, 0.9)
  fill(20, 10, 36, 16, 0.8)
  fill(30, 1, 33, 3, 0.4) // 確からしさの低い領域は採らない
  const boxes = boxesFromMap(map, w, h)
  assert.equal(boxes.length, 2)
  // 文字より少し広げる
  assert.ok(boxes[0].x0 < 2 && boxes[0].x1 > 12 && boxes[0].y0 < 3 && boxes[0].y1 > 8)
})

test('画像を回した時の四角の位置は、画素を回した結果と合う', () => {
  // 幅 6・高さ 4 の画像の、左上の 2×1 の四角
  const box = { x0: 0, y0: 0, x1: 2, y1: 1 }
  assert.deepEqual(rotateBox(box, 6, 4, 0), box)
  assert.deepEqual(rotateBox(box, 6, 4, 1), { x0: 3, y0: 0, x1: 4, y1: 2 })
  assert.deepEqual(rotateBox(box, 6, 4, 2), { x0: 4, y0: 3, x1: 6, y1: 4 })
  assert.deepEqual(rotateBox(box, 6, 4, 3), { x0: 0, y0: 4, x1: 1, y1: 6 })
  // 画素を回すと、印を付けた左上の画素は、回した四角の中に来る
  const data = new Uint8ClampedArray(6 * 4 * 4)
  data.set([255, 0, 0, 255], 0)
  for (let t = 0; t < 4; t++) {
    const img = rotate90({ data, width: 6, height: 4 }, t)
    const b = rotateBox({ x0: 0, y0: 0, x1: 1, y1: 1 }, 6, 4, t)
    assert.equal(img.data[(b.y0 * img.width + b.x0) * 4], 255, `times=${t}`)
  }
})

test('四角が多すぎる時は、大きい順に上限まで', () => {
  const boxes = Array.from({ length: 50 }, (_, i) => ({ x0: 0, y0: 0, x1: i + 1, y1: 10 }))
  const top = largestBoxes(boxes, 3)
  assert.deepEqual(
    top.map((b) => b.x1),
    [50, 49, 48],
  )
})

test('四角ごとに読み、位置を付けて上から順に返す（CTC で同じ文字の続きと「空き」をまとめる）', async () => {
  const chars = ['1', '2', '8', 'S', 'Y']
  // 読む四角ごとに返す文字の番号（0 は「空き」）。「128」= 1,1,0,2,3 → 1・2・8、「SYS」= 4,5,0,4
  const outputs = [
    [4, 5, 0, 4],
    [1, 1, 0, 2, 3],
  ]
  let call = 0
  const rec: OrtSession = {
    inputNames: ['x'],
    run: async () => {
      const seq = outputs[call++]
      const classes = chars.length + 1
      const data = new Float32Array(seq.length * classes)
      seq.forEach((c, t) => (data[t * classes + c] = 0.9))
      return { y: { dims: [1, seq.length, classes], data } }
    },
  }
  const engine: PaddleEngine = { det: rec, rec, chars, tensor: () => null }
  const img = { data: new Uint8ClampedArray(100 * 100 * 4), width: 100, height: 100 }
  // 下の四角（SYS）を先に読んでも、上の四角（128）から返す
  const lines = await readBoxes(engine, img, [
    { x0: 0, y0: 60, x1: 40, y1: 80 },
    { x0: 0, y0: 10, x1: 60, y1: 50 },
  ])
  assert.deepEqual(
    lines.map((l) => [l.text, l.box]),
    [
      ['128', { x: 0, y: 10, w: 60, h: 40 }],
      ['SYS', { x: 0, y: 60, w: 40, h: 20 }],
    ],
  )
})

test('ぼかすと、1画素の黒い点が周りに広がり、明るさの合計は保たれる', () => {
  const w = 9
  const h = 9
  const data = new Uint8ClampedArray(w * h * 4).fill(0)
  data.set([90, 90, 90, 255], (4 * w + 4) * 4)
  const out = boxBlur({ data, width: w, height: h }, 1)
  // 3×3 に広がる
  assert.equal(out.data[(4 * w + 4) * 4], 10)
  assert.equal(out.data[(3 * w + 3) * 4], 10)
  assert.equal(out.data[(2 * w + 2) * 4], 0)
  assert.equal(out.data[3], 255)
  // r が 0 なら、そのまま
  assert.deepEqual(boxBlur({ data, width: w, height: h }, 0).data, data)
})
