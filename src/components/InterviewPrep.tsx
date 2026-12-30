import { createPortal } from 'react-dom'
import { useState } from 'react'
import type { Application, Interview, Job } from '../types'
import { interviewQuestions, relatedApplication } from '../applicationFlow'
import { Modal } from './Modal'

type Props = {
  item: Interview
  jobs: Job[]
  applications: Application[]
}

export function InterviewPrep({item,jobs,applications}:Props){
  const [open,setOpen]=useState(false)
  const record=relatedApplication(item,jobs,applications)
  return <>
    <button className="button small" onClick={()=>setOpen(true)}>면접 준비</button>
    {open&&createPortal(<Modal title={item.company+' · '+item.role} kicker={item.type} onClose={()=>setOpen(false)}>
      <section className="interview-prep">
        <h3>면접 전 확인</h3>
        <p>{item.date.replace('T',' ')} · {item.type}</p>
        <p>안내문에서 장소나 접속 링크, 필요한 서류를 확인하세요.</p>
        {record?<details>
          <summary>공고와 지원서 다시 읽기</summary>
          <h4>공고 본문</h4>
          <p>{record.job.description?.trim()||'저장한 공고 본문이 없어요.'}</p>
          <h4>내 지원서 초안</h4>
          <p>{record.application.memo?.trim()||'저장한 초안이 없어요.'}</p>
        </details>:<p>회사와 직무가 일치하는 지원이 한 건일 때만 여기에 초안을 보여 줘요.</p>}
        <h3>소리 내어 연습하기</h3>
        <ol>{interviewQuestions(item.type).map(question=><li key={question}>{question}</li>)}</ol>
        <div className="modal-actions"><button className="button primary" onClick={()=>setOpen(false)}>닫기</button></div>
      </section>
    </Modal>,document.body)}
  </>
}
