import type { LocalOcrProgress } from './ocrMessages.ts'
import { loadPaddle } from './paddleOcr.ts'
import { readVitalsFromPixels } from './readVitals.ts'
import type { RGBAImage } from './rgbaImage.ts'
import type { VitalsReading } from './vitalsReading.ts'

/** モデルを準備して、画素になった写真から値を読む。Worker の中でも、画面側でも同じように動く */
export async function recognize(
  base: string,
  pixels: RGBAImage,
  onProgress: (p: LocalOcrProgress) => void,
): Promise<VitalsReading> {
  const engine = await loadPaddle(base, (progress) => onProgress({ phase: 'loading', progress }))
  return readVitalsFromPixels(engine, pixels, (progress) => onProgress({ phase: 'recognizing', progress }))
}
