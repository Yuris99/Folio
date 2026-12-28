import { useMemo, useState, type ChangeEvent } from 'react';
import { api } from '../api';
import { importPrompts, parseImport, type ImportKind } from '../components/CareerImportModal';
import { AiConnectPanel } from '../components/AiConnectPanel';
import { PageHead } from '../components/Common';
import type { Mutation } from '../hooks/useFolio';

const configs: Record<ImportKind,{label:string;description:string;icon:string;prompt:string;destination:string}> = {
  career:{...importPrompts.career,icon:'◇',destination:'커리어'}, applications:{...importPrompts.applications,icon:'▦',destination:'지원 관리'}, 'company-analysis':{...importPrompts['company-analysis'],icon:'◎',destination:'공고·기업 상세'}, interviews:{...importPrompts.interviews,icon:'◉',destination:'면접'},
};

export function ImportsPage({ mutate }: { mutate: Mutation }) {
  const [kind,setKind]=useState<ImportKind>('career'); const [text,setText]=useState(''); const [notice,setNotice]=useState('');
  const validation=useMemo(()=>{if(!text.trim())return{value:null,error:'',count:0};try{const value=parseImport(text,kind);const count=value.format==='folio-chat-import'?Object.values(value.data).reduce((sum,list)=>sum+list.length,0):Object.entries(value).reduce((sum,[key,item])=>sum+(!['format','version'].includes(key)&&Array.isArray(item)?item.length:0),0);return{value,error:'',count};}catch(error){return{value:null,error:error instanceof Error?error.message:'JSON 형식을 확인해 주세요.',count:0};}},[text,kind]);
  function select(next:ImportKind){setKind(next);setText('');setNotice('');}
  async function copy(){await navigator.clipboard.writeText(configs[kind].prompt);setNotice('프롬프트를 복사했습니다. 기존 AI 채팅에 붙여넣으세요.');}
  function file(event:ChangeEvent<HTMLInputElement>){const selected=event.target.files?.[0];if(!selected)return;const reader=new FileReader();reader.onload=()=>setText(String(reader.result||''));reader.readAsText(selected);}
  async function submit(){
    if(!validation.value)return
    try{
      if(validation.value.format==='folio-career-import'){
        const {imported}=await mutate('커리어 가져오기',()=>api.importCareerData(validation.value))
        const summary='기본정보 '+imported.profileFields+'칸, 이력 '+imported.profileItems+'건, 제안 '+imported.facts+'건을 저장했습니다.'
        setNotice(summary+(imported.skippedDuplicates
          ?' 이전 자료에 있는 항목은 건너뛰었어요. 지운 기록은 자동으로 돌아오지 않아요. 커리어의 ‘이전 자료와 원문’을 보고 다시 추가해 주세요.'
          :' 커리어에서 확인해 주세요.'))
      }else{
        await mutate(configs[kind].label+' 가져오기',()=>api.importChatData(validation.value))
        setNotice(validation.count+'개 항목을 '+configs[kind].destination+'에 저장했습니다.')
      }
      setText('')
    }catch{setNotice('')}
  }
  return <>
    <PageHead kicker="AI" title="AI 연결" description="외부 AI에 연결하려면 아래에서 키를 만들어 등록하세요. 키 없이도 채팅 결과를 JSON으로 가져올 수 있습니다." />
    <section className="import-page">
      <AiConnectPanel />
      <h2 className="import-section-title">AI 채팅에서 가져오기</h2>
      <div className="import-page-step"><span>1</span><div><h2>가져올 데이터 선택</h2><p>채팅의 주제에 맞는 형식을 선택하세요. 종류가 섞여 있다면 각각 한 번씩 가져오는 것이 정확합니다.</p></div></div>
      <div className="import-big-grid">{(Object.keys(configs) as ImportKind[]).map(item=><button key={item} className={kind===item?'active':''} onClick={()=>select(item)}><i>{configs[item].icon}</i><span><b>{configs[item].label}</b><small>{configs[item].description}</small><em>저장 위치 · {configs[item].destination}</em></span></button>)}</div>
      <div className="import-page-columns">
        <section className="import-large-card"><div className="import-page-step"><span>2</span><div><h2>기존 채팅에 프롬프트 입력</h2><p>{configs[kind].label} 전용 포맷으로 정리하도록 요청합니다.</p></div></div><pre>{configs[kind].prompt}</pre><button className="button primary large" onClick={()=>void copy()}>프롬프트 전체 복사</button></section>
        <section className="import-large-card"><div className="import-page-step"><span>3</span><div><h2>AI가 만든 JSON 붙여넣기</h2><p>답변 전체를 복사하세요. 코드 블록이 포함되어도 처리합니다.</p></div></div><textarea rows={18} value={text} onChange={event=>setText(event.target.value)} placeholder="여기에 JSON을 붙여넣으세요"/><div className="import-submit-row"><label className="button file-button">JSON 파일 선택<input hidden type="file" accept="application/json,.json" onChange={file}/></label><button className="button primary large" disabled={!validation.value} onClick={()=>void submit()}>Folio에 가져오기</button></div>{validation.error&&<p className="import-error">{validation.error}</p>}{validation.value&&<div className="import-ready"><b>{kind==='career'?'커리어 자료 형식 확인됨':validation.count+'개 항목 확인됨'}</b><span>{configs[kind].destination}에 저장할 준비가 됐습니다.</span></div>}</section>
      </div>{notice&&<div className="import-page-notice">✓ {notice}</div>}
    </section>
  </>;
}
