/**
 * 写真の読み取りに使う AI の API キーの保存。キーはこの端末にだけ保存し、ドライブには送らない。
 * （ドライブの settings.json に入れると、古いバージョンのアプリが設定を書き直した時に消えてしまうため。
 * また、利用者個人のキーを、ほかの場所に置かないため）
 */
const KEY = 'headache-ai-key'

export function loadAiKey(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveAiKey(value: string) {
  try {
    if (value) localStorage.setItem(KEY, value)
    else localStorage.removeItem(KEY)
  } catch {
    // 保存できない環境（プライベートブラウズなど）では、端末の中の OCR で読み取る
  }
}
