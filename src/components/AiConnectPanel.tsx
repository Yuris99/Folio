import { useEffect, useState } from 'react';
import { api, type AiKey } from '../api';

const date = (value: string) => value ? new Date(value).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '아직 없음';
// MCP 프롬프트(lib/folio-mcp.js prompts)와 같은 목록입니다. Claude Code에서는 /mcp__folio__<이름>으로 부릅니다.
const examples = [
  { prompt: 'recommend_jobs', title: '추천 공고 찾기', say: '내 경력이랑 거절 이유 보고 서울 백엔드 공고 10개 찾아서 Folio 추천에 넣어 줘' },
  { prompt: 'check_watch_companies', title: '관심 기업 새 공고', say: 'Folio 관심 기업들 채용 페이지 확인해서 새 공고 있으면 추천에 넣어 줘' },
  { prompt: 'update_progress', title: '전형 진행 기록', say: '카카오 서류 붙었어. 1차 면접은 다음 주 화요일 오후 2시야' },
  { prompt: 'draft_cover_letter', title: '자기소개서 초안', say: '네이버 지원 자소서 초안을 대화로 보여 줘. 문항은 지원 동기 700자' },
  { prompt: 'prepare_interview', title: '면접 준비', say: '가장 가까운 면접 예상 질문이랑 답변 근거 정리해 줘' },
  { prompt: 'weekly_review', title: '주간 점검', say: '내 Folio 점검하고 이번 주 할 일 정리해 줘' }
];
const errorText = (error: unknown) => error instanceof Error ? error.message : '요청을 처리하지 못했습니다.';

// Folio MCP: Claude Code, Codex and other AI agents read and update Folio with a personal AI key.
export function AiConnectPanel() {
  const [keys, setKeys] = useState<AiKey[]>([]);
  const [name, setName] = useState('Claude Code');
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  useEffect(() => { api.listAiKeys().then(setKeys).catch(item => setError(errorText(item))); }, []);

  const url = api.mcpUrl(), key = fresh?.token || '<AI 연결 키>';
  const guides = [
    { id: 'claude', label: 'Claude Code', hint: '터미널에서 한 번 실행하면 모든 프로젝트에서 씁니다.', text: `claude mcp add --transport http --scope user folio ${url} --header "Authorization: Bearer ${key}"` },
    { id: 'codex', label: 'Codex', hint: '키를 환경 변수 FOLIO_MCP_KEY에 넣고(Windows: setx FOLIO_MCP_KEY "키"), 아래를 ~/.codex/config.toml에 붙입니다.', text: `[mcp_servers.folio]\nurl = "${url}"\nbearer_token_env_var = "FOLIO_MCP_KEY"` },
    { id: 'other', label: '다른 AI', hint: 'MCP를 지원하는 프로그램이면 이 값으로 연결합니다. 키는 이 MCP 주소에서만 사용합니다.', text: `주소: ${url}\n방식: Streamable HTTP\n헤더: Authorization: Bearer ${key}` }
  ];

  async function copy(id: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(id); window.setTimeout(() => setCopied(current => current === id ? '' : current), 2000); }
    catch { setError('복사하지 못했습니다. 직접 선택해 복사해 주세요.'); }
  }
  async function create() {
    setBusy(true); setError('');
    try { const created = await api.createAiKey(name.trim()); const { token, ...view } = created; setKeys(items => [view, ...items]); setFresh({ name: view.name, token }); }
    catch (item) { setError(errorText(item)); }
    finally { setBusy(false); }
  }
  async function revoke(item: AiKey) {
    if (!window.confirm(`“${item.name}” 키를 폐기할까요? 이 키로 연결한 AI는 바로 Folio에 접근할 수 없게 됩니다.`)) return;
    try { await api.revokeAiKey(item.id); setKeys(items => items.filter(row => row.id !== item.id)); if (fresh && item.prefix === fresh.token.slice(0, 12)) setFresh(null); }
    catch (error) { setError(errorText(error)); }
  }

  return <section className="import-large-card ai-connect">
    <div className="import-page-step"><span>AI</span><div><h2>AI 에이전트 연결 (Folio MCP)</h2><p>Claude Code·Codex 같은 AI가 기존 메모·문서를 포함한 기록을 읽고 추천 공고·관심 기업·공고·지원·면접을 저장하거나 경력 검토 항목을 제안할 수 있습니다. 삭제와 계정 설정은 AI가 할 수 없습니다.</p></div></div>
    <div className="ai-connect-create">
      <label>키 이름<input value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="예: Claude Code" /></label>
      <button className="button primary" disabled={busy || !name.trim()} onClick={() => void create()}>새 키 만들기</button>
    </div>
    {fresh && <div className="ai-connect-fresh" role="status">
      <b>“{fresh.name}” 키를 만들었습니다. 이 화면을 떠나면 다시 볼 수 없으니 지금 복사해 두세요.</b>
      <div className="ai-connect-code"><code>{fresh.token}</code><button className="button small" onClick={() => void copy('token', fresh.token)}>{copied === 'token' ? '복사됨' : '키 복사'}</button></div>
    </div>}
    <div className="ai-connect-guides">{guides.map(guide => <div key={guide.id}>
      <h3>{guide.label}</h3><p>{guide.hint}</p>
      <div className="ai-connect-code"><pre>{guide.text}</pre><button className="button small" onClick={() => void copy(guide.id, guide.text)}>{copied === guide.id ? '복사됨' : '복사'}</button></div>
    </div>)}</div>
    {!fresh && <p className="ai-connect-note">명령 안의 &lt;AI 연결 키&gt;는 새 키를 만들면 자동으로 채워집니다.</p>}
    <div className="ai-connect-examples">
      <h3>AI에게 이렇게 말해 보세요</h3>
      <p>연결된 AI는 Folio 작업 지침(사실만 쓰기, 등록·거절과 직무선호도는 내가 정하기, 바꾼 내용 알려 주기)을 먼저 읽고 일합니다. Claude Code에서는 <code>/mcp__folio__이름</code>으로 바로 부를 수도 있습니다.</p>
      <ul>{examples.map(item => <li key={item.prompt}><b>{item.title}</b><span>“{item.say}”</span><code>/mcp__folio__{item.prompt}</code></li>)}</ul>
    </div>
    <h3 className="ai-connect-list-title">만든 키 {keys.length ? `${keys.length}개` : ''}</h3>
    {keys.length ? <ul className="ai-connect-list">{keys.map(item => <li key={item.id}>
      <div><b>{item.name}</b><small>{item.prefix}… · 만든 날 {date(item.createdAt)} · 마지막 사용 {date(item.lastUsedAt)}</small></div>
      <button className="button small danger" onClick={() => void revoke(item)}>폐기</button>
    </li>)}</ul> : <p className="ai-connect-note">아직 만든 키가 없습니다. AI마다 따로 만들어 두면 하나만 폐기할 수 있습니다.</p>}
    {error && <p className="import-error">{error}</p>}
  </section>;
}
