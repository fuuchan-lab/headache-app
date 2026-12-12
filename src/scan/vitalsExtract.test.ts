import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractVitals, fixDigits, normalizeText, type OcrLine } from './vitalsExtract.ts'

/** 写真の中の位置付きの1か所（x, y は左上、h は字の高さ。幅は文字数から見積もる） */
const at = (text: string, x: number, y: number, h: number, w = Math.max(1, [...text].length) * h * 0.6): OcrLine => ({
  text,
  box: { x, y, w, h },
})
/** 位置の無い行（文字だけ） */
const plain = (...texts: string[]): OcrLine[] => texts.map((text) => ({ text }))

const NONE = { systolic: null, diastolic: null, pulse: null, spo2: null, temperature: null, weight: null }

// --- 文字の下ごしらえ ---

test('7セグメントの読み違えやすい英字を数字に直す', () => {
  assert.equal(fixDigits('l2O'), '120')
  assert.equal(fixDigits('3b.S'), '36.5')
  assert.equal(fixDigits('B2'), '82')
  assert.equal(fixDigits('Z6'), '26')
  assert.equal(fixDigits('38.Y'), '38.4')
  assert.equal(fixDigits('I4S'), '145')
  assert.equal(fixDigits('G8'), '68')
  assert.equal(fixDigits('I|!'), '111')
})

test('全角・℃・小数点のカンマを、そろえる', () => {
  assert.equal(normalizeText('３６．５℃'), '36.5°C')
  assert.equal(normalizeText('36,5'), '36.5')
  assert.equal(normalizeText(' 98％ '), '98%')
})

// --- 体温計 ---

test('体温計: 大きな小数と、横の ℃', () => {
  const lines = [at('TERUMO', 40, 20, 14), at('36.5', 60, 80, 60), at('°C', 210, 90, 20), at('C232', 40, 180, 10)]
  assert.deepEqual(extractVitals(lines), { ...NONE, temperature: 36.5 })
})

test('体温計: 1つの行の「36.5℃」・全角', () => {
  assert.equal(extractVitals(plain('36.5℃')).temperature, 36.5)
  assert.equal(extractVitals(plain('３７．２℃')).temperature, 37.2)
  assert.equal(extractVitals(plain('38.9 C')).temperature, 38.9)
})

test('体温計: 小数点を読み落とした「365」は、℃ が見えれば 36.5', () => {
  const lines = [at('365', 60, 80, 60), at('℃', 210, 90, 20)]
  assert.equal(extractVitals(lines).temperature, 36.5)
})

test('体温計: ℃ が無くても、いちばん大きな数字が 340〜430 の3桁なら、小数点を補う', () => {
  assert.equal(extractVitals([at('372', 60, 80, 60), at('M', 10, 10, 10)]).temperature, 37.2)
  // 小さな字の 3桁（型番など）は採らない
  assert.equal(extractVitals([at('372', 60, 80, 10), at('Lo', 60, 120, 60)]).temperature, null)
})

test('体温計: 7セグメントの読み違い（3b.S → 36.5）', () => {
  assert.equal(extractVitals([at('3b.S', 60, 80, 60), at('°C', 210, 90, 20)]).temperature, 36.5)
})

test('体温計: 範囲外・エラー表示は読まない', () => {
  assert.deepEqual(extractVitals(plain('45.2°C')), NONE)
  assert.deepEqual(extractVitals([at('Lo', 60, 80, 60), at('°C', 210, 90, 20)]), NONE)
  assert.deepEqual(extractVitals(plain('Err')), NONE)
})

test('体温計: 華氏は摂氏に直す', () => {
  assert.equal(extractVitals(plain('98.6°F')).temperature, 37)
})

// --- 血圧計 ---

test('血圧計: 見出し（SYS・DIA・PULSE）が数字の左に別の四角で印刷されている', () => {
  const lines = [
    at('12/10', 20, 10, 16),
    at('8:30', 160, 10, 16),
    at('SYS', 10, 70, 18),
    at('mmHg', 10, 95, 12),
    at('128', 90, 50, 90),
    at('DIA', 10, 180, 18),
    at('mmHg', 10, 205, 12),
    at('82', 140, 160, 90),
    at('PULSE/min', 10, 280, 14),
    at('68', 170, 270, 45),
    at('HEM-7120', 60, 360, 12),
  ]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 128, diastolic: 82, pulse: 68 })
})

test('血圧計: 見出しが読めなくても、上から 大・大・小 の3つの数字なら 最高・最低・脈拍', () => {
  const lines = [at('135', 90, 50, 90), at('88', 140, 160, 90), at('72', 170, 270, 45)]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 135, diastolic: 88, pulse: 72 })
})

test('血圧計: 1つの行に見出しと数字が並ぶ', () => {
  assert.deepEqual(extractVitals(plain('SYS 120 DIA 80 PUL 65')), { ...NONE, systolic: 120, diastolic: 80, pulse: 65 })
  assert.deepEqual(extractVitals(plain('SYS 142 mmHg', 'DIA 91 mmHg', 'PULSE 77 /min')), {
    ...NONE,
    systolic: 142,
    diastolic: 91,
    pulse: 77,
  })
})

test('血圧計: 日本語の見出し（最高・最低・脈拍）', () => {
  assert.deepEqual(extractVitals(plain('最高 118', '最低 76', '脈拍 70')), { ...NONE, systolic: 118, diastolic: 76, pulse: 70 })
})

test('血圧計: 7セグメントの読み違い（l3B → 138、B2 → 82）', () => {
  const lines = [at('mmHg', 10, 20, 12), at('l3B', 90, 50, 90), at('B2', 140, 160, 90), at('G4', 170, 270, 45)]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 138, diastolic: 82, pulse: 64 })
})

test('血圧計: mmHg が見えれば、数字が2つでも 最高・最低', () => {
  const lines = [at('mmHg', 10, 20, 12), at('124', 90, 50, 90), at('79', 140, 160, 90)]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 124, diastolic: 79 })
})

test('血圧計: 何の数字か手がかりが無い2つの数字は、推測しない', () => {
  assert.deepEqual(extractVitals([at('124', 90, 50, 90), at('79', 140, 160, 90)]), NONE)
})

test('血圧計: 最高が最低以下になる組み合わせは採らない', () => {
  assert.deepEqual(extractVitals(plain('SYS 80', 'DIA 120')), NONE)
  // 見出しの無い 70・110・65 は、どの並びでも 最高 > 最低 > 脈拍 にならない
  assert.deepEqual(extractVitals([at('70', 90, 50, 90), at('110', 140, 160, 90), at('65', 170, 270, 45)]), NONE)
})

test('血圧計: 範囲外の値は採らない', () => {
  assert.deepEqual(extractVitals(plain('SYS 320', 'DIA 80')).systolic, null)
  assert.deepEqual(extractVitals(plain('PUL 12')).pulse, null)
})

test('血圧計: 位置の無い行だけでも、上から3つの数字なら読む', () => {
  assert.deepEqual(extractVitals(plain('120', '80', '70')), { ...NONE, systolic: 120, diastolic: 80, pulse: 70 })
})

test('血圧計: 脈拍だけ見出しが無い時は、最低の後の数字', () => {
  const lines = [at('SYS', 10, 70, 18), at('131', 90, 50, 90), at('DIA', 10, 180, 18), at('84', 140, 160, 90), at('59', 170, 270, 45)]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 131, diastolic: 84, pulse: 59 })
})

// --- パルスオキシメーター ---

test('パルスオキシメーター: 見出し（%SpO2・PRbpm）が数字の上にある', () => {
  const lines = [at('%SpO2', 20, 10, 14), at('98', 20, 30, 70), at('PRbpm', 140, 10, 14), at('72', 140, 30, 70), at('PI 3.5', 20, 120, 12)]
  assert.deepEqual(extractVitals(lines), { ...NONE, spo2: 98, pulse: 72 })
})

test('パルスオキシメーター: 1つの行の「SpO2 97%」「PR 64」', () => {
  assert.deepEqual(extractVitals(plain('SpO2 97%', 'PR 64')), { ...NONE, spo2: 97, pulse: 64 })
  assert.deepEqual(extractVitals(plain('Sp02 96', '58 bpm')), { ...NONE, spo2: 96, pulse: 58 })
})

test('パルスオキシメーター: % だけ見えれば、上の数字が SpO2、次の数字が脈拍', () => {
  const lines = [at('96', 20, 30, 70), at('%', 100, 40, 20), at('80', 20, 130, 70)]
  assert.deepEqual(extractVitals(lines), { ...NONE, spo2: 96, pulse: 80 })
})

test('パルスオキシメーター: SpO2 の範囲外（70 未満）は採らない', () => {
  assert.equal(extractVitals(plain('SpO2 65%')).spo2, null)
})

test('パルスオキシメーター: 手がかりの無い2つの数字（98・72）は、推測しない', () => {
  assert.deepEqual(extractVitals([at('98', 20, 30, 70), at('72', 20, 130, 70)]), NONE)
})

// --- 体重計 ---

test('体重計: 大きな小数と kg', () => {
  assert.deepEqual(extractVitals([at('62.4', 60, 80, 60), at('kg', 220, 110, 20)]), { ...NONE, weight: 62.4 })
  assert.deepEqual(extractVitals(plain('58.15kg')), { ...NONE, weight: 58.15 })
})

test('体重計: kg の付いた 38.5 は、体温ではなく体重', () => {
  assert.deepEqual(extractVitals(plain('38.5 kg')), { ...NONE, weight: 38.5 })
})

test('体重計: kg が読めなくても、ほかに何も無く、いちばん大きな数字が小数なら体重', () => {
  assert.deepEqual(extractVitals([at('71.8', 60, 80, 60), at('TANITA', 60, 10, 12)]), { ...NONE, weight: 71.8 })
})

test('体重計: 0.0 kg（乗る前の表示）は読まない', () => {
  assert.deepEqual(extractVitals(plain('0.0 kg')), NONE)
})

// --- 推測しない ---

test('数字の無い写真・日付・時刻・型番だけの写真からは、何も取り出さない', () => {
  assert.deepEqual(extractVitals([]), NONE)
  assert.deepEqual(extractVitals(plain('OMRON', 'HEM-7120', '2026/12/10 08:30')), NONE)
  assert.deepEqual(extractVitals(plain('Bob')), NONE)
})

test('見出しと単位がくっついて読めた行（PRbpm・SYSmmHg）', () => {
  assert.equal(extractVitals(plain('PRbpm 66')).pulse, 66)
  assert.deepEqual(extractVitals(plain('SYSmmHg 133', 'DIAmmHg 85')), { ...NONE, systolic: 133, diastolic: 85 })
})

test('血圧計: 見出しと数字が1つの四角に読めた（「SYS mmHg 128」）', () => {
  const lines = [at('SYS mmHg 128', 10, 50, 90, 400), at('DIA mmHg 82', 10, 160, 90, 400), at('PUL /min 68', 10, 270, 45, 300)]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 128, diastolic: 82, pulse: 68 })
})

test('体重計: kg が見えない 30〜46 の小数は、体温計の読み違い（37.8 → 31.8）かもしれないので採らない', () => {
  assert.deepEqual(extractVitals([at('31.8', 60, 80, 60)]), NONE)
  assert.equal(extractVitals([at('31.8', 60, 80, 60), at('kg', 220, 110, 20)]).weight, 31.8)
})

test('自信の低い読み取り（40 未満）は使わない', () => {
  const lines: OcrLine[] = [
    { ...at('46', 90, 50, 90), confidence: 14 },
    { ...at('78', 140, 160, 90), confidence: 38 },
    { ...at('59', 170, 270, 45), confidence: 64 },
    { ...at('mmHg', 10, 20, 12), confidence: 90 },
  ]
  assert.deepEqual(extractVitals(lines), NONE)
})

// --- 実際の写真で OCR が読んだ文字（ウェブの測定器の写真 117枚で確かめた時のもの） ---

test('体温計: °F の ° を読み落とした「1018F」は 101.8°F（38.8℃）', () => {
  assert.equal(extractVitals([at('1018F', 650, 380, 60)]).temperature, 38.8)
})

test('体温計: 小数点を読み落とし、° を数字と読んだらしい「4125」「3595」は、桁を推測せず空にする', () => {
  assert.equal(extractVitals([at('4125', 300, 150, 50), at('The', 480, 160, 20)]).temperature, null)
  assert.equal(extractVitals([at('3595', 250, 320, 25), at('11.11.202010:11', 430, 380, 23)]).temperature, null)
})

test('体温計: 小数第2位まである体温（「38.94」= 38.4 の ° を 9 と読んだもの）は、すぐ後ろに ℃ が無ければ採らない', () => {
  assert.equal(extractVitals([at('38.94', 250, 520, 90), at('1/0', 300, 760, 40)]).temperature, null)
  assert.equal(extractVitals(plain('36.52℃')).temperature, 36.52)
})

test('体重計: kg の見えない 93.2〜109.4 の小数は、°F の体温計かもしれないので採らない（96.3°F・102.2°F）', () => {
  assert.deepEqual(extractVitals([at('96.3', 600, 300, 40)]), NONE)
  assert.deepEqual(extractVitals([at('102.2', 320, 1250, 90), at('VETOoON', 0, 1150, 60)]), NONE)
})

test('体重計: 10kg 未満・整数・先頭が 0 の数字（読み落とし・目盛り）は採らない', () => {
  assert.deepEqual(extractVitals([at('5.0', 500, 500, 100)]), NONE)
  assert.deepEqual(extractVitals([at('003.3', 300, 1000, 120)]), NONE)
  assert.deepEqual(extractVitals([at('5', 600, 500, 60), at('0', 700, 500, 60), at('KG', 750, 560, 20)]), NONE)
})

test('血圧計: オムロンの液晶の横に印刷された基準値「135」「85」は、測った値にしない', () => {
  const lines = [at('OmROn', 600, 400, 60), at('mmHg', 380, 500, 25), at('135', 300, 560, 40), at('mmHg', 380, 640, 25), at('85', 310, 700, 40)]
  assert.deepEqual(extractVitals(lines), NONE)
  const labeled = [at('SYS', 200, 200, 40), at('mmHg', 200, 240, 20), at('135', 60, 380, 40), at('DIA', 200, 400, 40), at('85', 60, 520, 40), at('PULSE', 200, 600, 30)]
  assert.deepEqual(extractVitals(labeled), NONE)
})

test('血圧計: 見出しの無い大きな数字がたくさんある写真（針の血圧計の目盛り）からは、血圧を推測しない', () => {
  const dial = ['100', '160', '60', '20', '200', '230', '200'].map((t, i) => at(t, 100 + (i % 3) * 80, 100 + Math.floor(i / 3) * 60, 30))
  assert.deepEqual(extractVitals(dial), NONE)
})

test('体温計: 小文字の f（「98.6f」）も華氏', () => {
  assert.equal(extractVitals([at('98.6f', 300, 300, 60)]).temperature, 37)
})

test('血圧計: 最低だけ読めて最高が読めない時は、空（測定中のカフ圧「49」）。最高だけなら最高は入れる', () => {
  const inflating = [at('最高', 100, 200, 30), at('血庄', 100, 230, 30), at('49', 250, 220, 60), at('最低', 100, 300, 30), at('mmHg', 100, 330, 20)]
  assert.deepEqual(extractVitals(inflating), NONE)
  assert.deepEqual(extractVitals(plain('SYS 128', 'PULSE 105')), { ...NONE, systolic: 128, pulse: 105 })
  assert.deepEqual(extractVitals(plain('DIA 85', 'PULSE 84')), { ...NONE, pulse: 84 })
})

test('血圧計: 目盛りの線と続けて読まれた「-135」と「85」も、印刷の基準値として除く', () => {
  const lines = [at('49', 250, 220, 60), at('-135', 400, 230, 20), at('最低', 100, 300, 30), at('85', 400, 330, 20), at('脈拍', 100, 400, 30)]
  assert.deepEqual(extractVitals(lines), NONE)
})

test('体重計: kg が見えない 150 以上（ポンド）・20 未満（ストーン）の小数は採らない', () => {
  assert.deepEqual(extractVitals([at('175.6', 300, 300, 60), at('TANITA', 300, 200, 20)]), NONE)
  assert.deepEqual(extractVitals([at('11.3', 300, 300, 60), at('EKS', 300, 400, 20)]), NONE)
  assert.deepEqual(extractVitals([at('65.0', 300, 300, 60), at('kg', 450, 300, 30)]), { ...NONE, weight: 65 })
})

test('血圧計: 横に並んだ表示（Systolic・Diastole・Pulse Rate の下に数字）を、見出しの真下の数字に結びつける', () => {
  const lines = [
    at('Systolic', 125, 154, 26, 56),
    at('Diastole', 188, 163, 31, 64),
    at('Pulse', 269, 178, 25, 44),
    at('159', 128, 186, 38, 53),
    at('Rate', 270, 192, 21, 38),
    at('99', 205, 200, 33, 41),
    at('BPM', 275, 204, 13, 25),
    at('76', 282, 217, 26, 30),
  ]
  assert.deepEqual(extractVitals(lines), { ...NONE, systolic: 159, diastolic: 99, pulse: 76 })
})
