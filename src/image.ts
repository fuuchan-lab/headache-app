import { decodeImage } from './scan/decode.ts'

const MAX_SIZE = 1280

/** 写真を長辺 1280px 以内の JPEG に縮小する（保存容量とドライブ転送量を抑えるため） */
export async function shrinkImage(file: File): Promise<Blob> {
  // 古い Safari（iOS 15。iPhone 7 など）でも読めるよう、向きの指定が使えない時は img 要素で読み込む
  const img = await decodeImage(file)
  const scale = Math.min(1, MAX_SIZE / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  canvas.getContext('2d')!.drawImage(img.source, 0, 0, canvas.width, canvas.height)
  img.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('画像を変換できませんでした'))),
      'image/jpeg',
      0.85,
    )
  })
}
