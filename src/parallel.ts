/**
 * items を、同時に limit 件までずつ処理する（1件ずつ待つより速く、一度に送りすぎもしない）。ブラウザ機能に依存しない。
 * 失敗したら新しい処理は始めず、始めた分がすべて終わってから、最初の失敗を投げる
 * （途中まで終わった分を、呼び出し側が安全に記録できるように）
 */
export async function forEachLimit<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed = false
  let failure: unknown
  const worker = async () => {
    while (next < items.length && !failed) {
      const item = items[next++]
      try {
        await run(item)
      } catch (e) {
        if (!failed) failure = e
        failed = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  if (failed) throw failure
}
