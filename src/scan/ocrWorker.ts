/**
 * 端末の中の OCR を、画面とは別のスレッドで動かす Web Worker。
 * 読み取りの計算は1枚に数秒かかることがある。画面側で動かすと、その間ボタンもカメラの映像も固まるため
 */
import type { OcrRequest, OcrResponse } from './ocrMessages.ts'
import { recognize } from './recognize.ts'

const scope = self as unknown as {
  postMessage: (message: OcrResponse) => void
  onmessage: ((e: MessageEvent<OcrRequest>) => void) | null
}

scope.onmessage = ({ data: { id, base, pixels } }) => {
  recognize(base, pixels, (progress) => scope.postMessage({ id, kind: 'progress', progress })).then(
    (reading) => scope.postMessage({ id, kind: 'done', reading }),
    (e: unknown) => scope.postMessage({ id, kind: 'error', message: e instanceof Error ? e.message : String(e) }),
  )
}
