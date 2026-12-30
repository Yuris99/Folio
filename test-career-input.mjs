import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inputDate, validDate } from './src/career/model.ts'

test('날짜를 입력할 때 여섯 자리와 여덟 자리만 바꾸고 일자를 만들지 않는다', () => {
  for (const [input, expected] of [['202603','2026-03'],['20240229','2024-02-29'],[' 2026.09.02 ','2026-09-02'],
    ['2026/07','2026-07'],['2026-01-31','2026-01-31'],['진행 중','진행 중'],['','']]) {
    assert.equal(inputDate(input), expected)
  }
  for (const bad of ['20260229','202613','2026/1','2026-2','26.01','2026/03.01','2026학년','20260231','202604010']) {
    assert.equal(validDate(inputDate(bad)), false, bad)
  }
})

test('두 자리 연도로 추측하지 않고 실제 달과 1900~2100년만 허용한다',()=>{
  for(const s of ['260301','251201','189912','210101','2603-01','2101/01/01','19000229','21000229'])
    assert.equal(validDate(inputDate(s)),false,s)
  for(const s of ['260301','251201'])assert.equal(inputDate(s),s)
  for(const [s,month] of [['200301','2003-01'],['191201','1912-01'],['190001','1900-01'],['210012','2100-12']]){
    assert.equal(inputDate(s),month)
    assert.ok(validDate(month))
  }
  assert.ok(validDate(inputDate('20000229')))
})
