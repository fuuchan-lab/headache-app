import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forEachLimit } from './parallel.ts'

const tick = () => new Promise((r) => setTimeout(r, 1))

test('すべて処理し、同時に動くのは上限まで', async () => {
  const done: number[] = []
  let running = 0
  let peak = 0
  await forEachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    peak = Math.max(peak, ++running)
    await tick()
    running--
    done.push(n)
  })
  assert.deepEqual(done.sort(), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(peak, 3)
})

test('失敗したら新しい処理を始めず、始めた分が終わってから最初の失敗を投げる', async () => {
  const done: number[] = []
  await assert.rejects(
    forEachLimit([1, 2, 3, 4], 2, async (n) => {
      if (n === 1) throw new Error('first')
      await tick()
      done.push(n)
    }),
    /first/,
  )
  assert.deepEqual(done, [2])
})
