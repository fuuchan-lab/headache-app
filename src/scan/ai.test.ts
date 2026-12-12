import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseAiJson, toVitalsReading } from './ai.ts'
import { applyReading } from './vitalsReading.ts'
import { EMPTY_VITALS_INPUT } from '../vitals.ts'

test('血圧計の答えを測定値にそろえる', () => {
  const r = toVitalsReading({
    device: 'blood_pressure_monitor',
    systolic: '128',
    diastolic: ' 82 ',
    pulse: '70',
    spo2: '',
    temperature: '',
    weight: '',
    text: 'SYS 128\nDIA 82\nPUL 70',
  })
  assert.deepEqual(r.values, { systolic: 128, diastolic: 82, pulse: 70, spo2: null, temperature: null, weight: null })
  assert.equal(r.text, 'SYS 128\nDIA 82\nPUL 70')
})

test('体温計・パルスオキシメーター・体重計', () => {
  assert.equal(toVitalsReading({ temperature: '36.8' }).values.temperature, 36.8)
  const ox = toVitalsReading({ spo2: '97', pulse: '64' })
  assert.equal(ox.values.spo2, 97)
  assert.equal(ox.values.pulse, 64)
  assert.equal(toVitalsReading({ weight: 60.2 }).values.weight, 60.2)
})

test('ありえない値・最高と最低の逆転・片方だけの血圧は捨てる', () => {
  assert.equal(toVitalsReading({ temperature: '98.6' }).values.temperature, null) // 華氏
  assert.equal(toVitalsReading({ spo2: '120' }).values.spo2, null)
  const swapped = toVitalsReading({ systolic: '80', diastolic: '120', pulse: '70' })
  assert.equal(swapped.values.systolic, null)
  assert.equal(swapped.values.diastolic, null)
  assert.equal(swapped.values.pulse, 70)
  assert.equal(toVitalsReading({ systolic: '128' }).values.systolic, null)
  assert.deepEqual(toVitalsReading(null).values.pulse, null)
})

test('AI の答えの JSON を、```json で囲まれていても読む', () => {
  assert.deepEqual(parseAiJson('{"pulse":"70"}'), { pulse: '70' })
  assert.deepEqual(parseAiJson('```json\n{"pulse":"70"}\n```'), { pulse: '70' })
  assert.throws(() => parseAiJson('読めませんでした'))
})

test('読み取った値だけを入力欄に入れ、手で入れた欄は残す', () => {
  const input = { ...EMPTY_VITALS_INPUT, weight: '61.0' }
  const next = applyReading(input, { systolic: 128, diastolic: 82, pulse: 70, spo2: null, temperature: 36, weight: null })
  assert.deepEqual(next, { ...EMPTY_VITALS_INPUT, systolic: '128', diastolic: '82', pulse: '70', temperature: '36.0', weight: '61.0' })
})
