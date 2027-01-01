import type { Application, Job, Interview } from './types'

export type DecisionPayload = { decision: 'registered' | 'rejected'; reasons?: string[]; note?: string; replaceDetails?: boolean }
export const interestDecision = { decision: 'registered' as const }

export function draftLink(id: string) {
  return { edit: id, section: 'draft' }
}

// '제출 완료'는 채용 사이트에 보내는 동작이 아니다. 이미 접수한 뒤에만 누른다.
export function nextAction(item: Pick<Application,'status'|'documentResult'>, stage: string, hasStep: boolean) {
  if (['합격','불합격','탈락','포기','마감'].includes(item.status)) return 'closed'
  if (item.documentResult === '불합격') return 'rejected'
  if (['관심','작성 중','서류 준비','지원 준비'].includes(item.status)) return 'draft'
  if (/면접|인터뷰/.test(stage)) return 'interview'
  if (!hasStep && !stage && (item.documentResult === '합격' || item.status === '전형 진행')) return 'interview'
  return 'progress'
}

export function relatedApplication(item: Pick<Interview,'company'|'role'>,jobs: Job[],applications: Application[]){
  const normalize=(s:string)=>s?.trim().replace(/\s+/g,' ').toLowerCase()
  if(!normalize(item.role)||!normalize(item.company))return
  const matches=jobs.filter(job=>normalize(job.company)===normalize(item.company)&&normalize(job.role)===normalize(item.role))
  const records=applications.flatMap(application=>{
    const job=matches.find(row=>row.id===application.jobId)
    return job?[{application,job}]:[]
  })
  if(records.length===1)return records[0]
}

export function interviewQuestions(type:string){
  const focus=/기술|과제/.test(type)?'다른 구현 방법과 비교했을 때, 이 방식을 선택한 근거는 무엇인가요?':
    /인성|최종/.test(type)?'팀원과 의견이 갈렸을 때 무엇을 물어보고 어떻게 결정했나요?':
    '공고의 어떤 업무에 내 경험을 바로 쓸 수 있나요?'
  return [focus,'지원서의 성과 중 내가 직접 맡은 부분과 결과를 어떻게 확인했나요?',
    '입사 후 첫 달에 맡을 일에 관해 무엇을 물어보고 싶나요?']
}
