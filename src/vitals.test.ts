import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_VITALS_INPUT, parseVitals, toVitalsInput, type VitalsInput } from './vitals.ts'

const input = (v: Partial<VitalsInput>): VitalsInput => ({ ...EMPTY_VITALS_INPUT, ...v })

test('すべての欄を数値にする', () => {
  assert.deepEqual(
    parseVitals(input({ systolic: '128', diastolic: '82', pulse: '70', spo2: '98', temperature: '36.5', weight: '60.2' })),
    { ok: true, values: { systolic: 128, diastolic: 82, pulse: 70, spo2: 98, temperature: 36.5, weight: 60.2 } },
  )
})

test('測った欄だけでよい（体温だけ・体重だけ）', () => {
  assert.deepEqual(parseVitals(input({ temperature: '37' })), {
    ok: true,
    values: { systolic: null, diastolic: null, pulse: null, spo2: null, temperature: 37, weight: null },
  })
  const w = parseVitals(input({ weight: '58' }))
  assert.equal(w.ok && w.values.weight, 58)
})

test('全角の数字・小数点も受け付ける', () => {
  const r = parseVitals(input({ systolic: '１２８', diastolic: '８２', temperature: '３６．８' }))
  assert.equal(r.ok && r.values.systolic, 128)
  assert.equal(r.ok && r.values.temperature, 36.8)
})

test('何も入っていなければ empty', () => {
  assert.deepEqual(parseVitals(input({ pulse: '  ' })), { ok: false, reason: 'empty' })
})

test('血圧は最高・最低の両方が必要で、最高 > 最低', () => {
  assert.deepEqual(parseVitals(input({ systolic: '128' })), { ok: false, reason: 'bpIncomplete' })
  assert.deepEqual(parseVitals(input({ diastolic: '82', weight: '60' })), { ok: false, reason: 'bpIncomplete' })
  assert.deepEqual(parseVitals(input({ systolic: '82', diastolic: '128' })), { ok: false, reason: 'invalid' })
})

test('数字以外・範囲外・桁の多すぎる小数は invalid', () => {
  assert.deepEqual(parseVitals(input({ pulse: '7a' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ systolic: '128.5', diastolic: '82' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ temperature: '365' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ temperature: '36.55' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ weight: '0' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ spo2: '101' })), { ok: false, reason: 'invalid' })
  assert.deepEqual(parseVitals(input({ spo2: '97.5' })), { ok: false, reason: 'invalid' })
})

test('記録の値を入力欄の文字に戻せる', () => {
  const values = { systolic: 128, diastolic: 82, pulse: null, spo2: 97, temperature: 36.5, weight: null }
  assert.deepEqual(parseVitals(toVitalsInput(values)), { ok: true, values })
})
