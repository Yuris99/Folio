import { createPortal } from 'react-dom'
import { useState } from 'react'
import { Modal } from './Modal'
import { exampleSteps } from '../exampleSteps'
import './ExampleTour.css'

// 체험은 이 컴포넌트 안에서만 진행하고, 실제 워크스페이스와 섞지 않는다.
export function ExampleTour(){
  const [step,setStep]=useState<number|null>(null)
  const current=step===null?undefined:exampleSteps[step]
  const close=()=>setStep(null)
  return <>
    <button className="button example-trigger" type="button" onClick={()=>setStep(0)}>예시로 둘러보기</button>
    {current&&step!==null&&createPortal(<Modal title="달빛공방 · 웹 개발자" kicker="가상 지원 예시" compact onClose={close}>
      <div className="example-tour">
        <p>연습용이에요. 닫으면 처음으로 돌아가고 내 기록에는 남지 않아요.</p>
        <div role="status">
          <div className="example-track" aria-hidden="true">
            {exampleSteps.map(({title},i)=><span key={title} className={i<=step?'done':''}/>)}
          </div>
          <small>{step+1} / {exampleSteps.length} · {current.label}</small>
          <h3>{current.title}</h3>
          <blockquote>{current.example}</blockquote>
          <p>{current.tip}</p>
        </div>
        <div className="modal-actions">
          <button className="button" type="button" onClick={()=>step===0?close():setStep(step-1)}>{step===0?'닫기':'이전'}</button>
          <button className="button primary" type="button" onClick={()=>step===exampleSteps.length-1?close():setStep(step+1)}>{current.action}</button>
        </div>
      </div>
    </Modal>,document.body)}
  </>
}
