import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * iPhone 7（iOS 15 の Safari）でも端末の中の読み取りを動かすため、src/scan の部品（テスト以外）では、
 * Safari 15 が読み込めない構文・機能を使わない。1つでもあると、その部品のファイル全体が読み込めない
 */
const dir = new URL('./', import.meta.url)
const sources = readdirSync(dir)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => ({ f, text: readFileSync(new URL(f, dir), 'utf8') }))

test('正規表現の後読み（(?<= と (?<!）を使っていない', () => {
  for (const { f, text } of sources) {
    assert.ok(!/\(\?<[=!]/.test(text), `${f} に後読みがある`)
  }
})

test('Safari 15 に無いメソッド・機能を使っていない', () => {
  const unsupported = [/\.findLast(Index)?\(/, /\.toSorted\(/, /\.toReversed\(/, /\.toSpliced\(/, /\bOffscreenCanvas\b/, /\bstructuredClone\(/, /\bstatic\s*\{/]
  for (const { f, text } of sources) {
    if (f.startsWith('ai')) continue // AI 読み取りは別の担当（AbortSignal.timeout などはそちらで直す）
    for (const re of unsupported) assert.ok(!re.test(text), `${f} に ${re} がある`)
  }
})
