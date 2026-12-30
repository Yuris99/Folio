import {test} from 'node:test'
import assert from 'node:assert/strict'
import { draftLink, interestDecision, nextAction } from './src/applicationFlow.ts'

test('관심 저장은 접수나 메모를 만들지 않고 선택한 지원 ID를 연다',()=>{
  assert.deepEqual(interestDecision,{decision:'registered',reasons:[],note:''})
  assert.deepEqual(draftLink('second'),{edit:'second',section:'draft'})
  for(const status of ['관심','지원 준비','작성 중','서류 준비'])assert.equal(nextAction({status},'서류 마감',true),'draft')
})
test('서류 탈락과 종료된 지원에는 면접을 권하지 않는다',()=>{
  for(const status of ['합격','탈락','포기','마감','불합격'])assert.equal(nextAction({status},'면접',true),'closed')
  assert.equal(nextAction({status:'전형 진행',documentResult:'불합격'},'면접',true),'rejected')
  assert.equal(nextAction({status:'전형 진행',documentResult:'합격'},'과제',true),'progress')
  assert.equal(nextAction({status:'결과 대기',documentResult:'합격'},'',false),'interview')
  assert.equal(nextAction({status:'전형 진행'},'최종 면접',true),'interview')
  assert.equal(nextAction({status:'전형 진행'},'코딩 테스트',false),'progress')
})

import {relatedApplication, interviewQuestions} from './src/applicationFlow.ts'
test('면접은 회사와 직무가 모두 맞는 한 건만 연결한다',()=>{
  const item={company:'달빛 공방',role:'WEB'}
  const jobs=[{...item,id:'1'},{...item,role:'디자인',id:'2'}]
  const apps=[{jobId:'1'},{jobId:'2'}]
  assert.equal(relatedApplication({...item,role:' web '},jobs,apps).application,apps[0])
  assert.equal(relatedApplication(item,jobs,[...apps,{jobId:'1'}]),undefined)
  assert.equal(relatedApplication({...item,role:''},jobs,apps),undefined)
  assert.match(interviewQuestions('기술 면접')[0],/구현/)
  assert.match(interviewQuestions('최종 면접')[0],/팀원/)
})
