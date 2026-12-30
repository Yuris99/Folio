import {test} from 'node:test'
import assert from 'node:assert/strict'
import {exampleSteps} from './src/exampleSteps.ts'
import {readFileSync} from 'node:fs'

test('예시를 닫을 때까지 실제 계정과 저장소를 사용하지 않는다',()=>{
  assert.deepEqual(exampleSteps.map(step=>step.label),['추천 공고','관심','지원 준비','전형 진행','면접 준비'])
  assert.match(exampleSteps[2].tip,/채용 사이트/)
  const source=readFileSync(new URL('./src/components/ExampleTour.tsx',import.meta.url),'utf8')
  assert.doesNotMatch(source,/fetch\(|api\.|mutate|Workspace|localStorage|sessionStorage/)
  assert.match(source,/close=\(\)=>setStep\(null\)/)
})
