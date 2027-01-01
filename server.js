const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { isDeepStrictEqual } = require('node:util');
const { pipeline } = require('node:stream/promises');
const career = require('./lib/career');
const discovery = require('./lib/job-discovery');
const watch = require('./lib/watch-companies');
const { createMcp, kstToday } = require('./lib/folio-mcp');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'dist');
function loadEnvFile() {
  const file=path.join(ROOT,'.env');
  if(!fs.existsSync(file))return;
  for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
    const match=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if(!match||process.env[match[1]]!==undefined)continue;
    let value=match[2];
    if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
    process.env[match[1]]=value;
  }
}
if (process.env.FOLIO_TEST !== '1') loadEnvFile();
const PORT = Number(process.env.PORT || 4173);
const DATA_DIR = process.env.FOLIO_DATA_DIR ? path.resolve(process.env.FOLIO_DATA_DIR) : path.join(ROOT, '.data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const IS_PROD = process.env.NODE_ENV === 'production';
const RELEASE = /^[a-f0-9]{40}$/i.test(process.env.FOLIO_RELEASE || '') ? process.env.FOLIO_RELEASE.toLowerCase() : null;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const APP_ORIGIN = (process.env.APP_ORIGIN || '').replace(/\/$/,'');
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || '';
const DEV_AUTH_BYPASS = !IS_PROD && process.env.FOLIO_DEV_AUTH_BYPASS === 'true';
const MAX_UPLOAD_BYTES = 100_000_000;
function byteLimit(name, fallback) {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  if (/^[0-9]+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value)>0) return Number(value);
  console.warn(`${name}에 양의 정수를 입력하세요. 기본값 ${fallback}바이트를 사용합니다.`);
  return fallback;
}
const WORKSPACE_LIMIT = byteLimit('FOLIO_WORKSPACE_LIMIT_BYTES',20_000_000);
const ATTACHMENT_LIMIT = byteLimit('FOLIO_ATTACHMENT_LIMIT_BYTES',1_000_000_000);
const MAX_REQUEST_BYTES = 140_000_000;
const MAX_JSON_DEPTH = 64;
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.md':'text/markdown; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.bmp':'image/bmp', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2' };
const oauthStates = new Map();
const emailKey = value => String(value || '').trim().toLowerCase();
const allowedEmails = new Set((process.env.FOLIO_ALLOWED_EMAILS || '').split(',')
  .map(emailKey).filter(Boolean));
const demoEnabled = !IS_PROD && (DEV_AUTH_BYPASS || !GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET);
function localDemo(req) {
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
  return demoEnabled && loopback && !req.headers.forwarded && !req.headers['x-forwarded-for']
    && !req.headers['x-real-ip'] && !req.headers['x-forwarded-host']
    && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
}
function allowedUser(req, user) {
  if (!user) return false;
  if (user.providerId === 'local-google-demo') return localDemo(req);
  return !IS_PROD || !allowedEmails.size || allowedEmails.has(emailKey(user.email));
}

function uid() { return crypto.randomUUID(); }
function now() { return new Date().toISOString(); }
function defaultWorkspace(name = '사용자', email = '') {
  return {
    preferences: { scoring:'off', stages:'simple' },
    profile: {
      name,
      englishName:'',
      role:'',
      target:'',
      summary:'',
      email,
      phone:'',
      birthDate:'',
      location:'',
      address:'',
      employmentType:'',
      desiredLocation:'',
      salary:'',
      availableDate:'',
      education:'',
      period:'',
      github:'',
      portfolio:'',
      blog:'',
      linkedin:'',
      links:[],
      skills:[],
      educations:[],
      experiences:[],
      projects:[],
      certifications:[],
      languages:[],
      awards:[],
      activities:[],
      militaryServices:[]
    },
    stories: [], jobs: [], applications: [], archivedApplications: [], tasks: [], docs: [], interviews: [], attachments: [], consultations: [], vaultNotes: [],
    careerVaultVersion:1, careerSources:[], careerFacts:[]
  };
}
function careerFact(category,title,organization='',period='',description='',achievements='',skills=[]) {
  return {id:uid(),category,title:String(title||'').trim(),organization:String(organization||'').trim(),period:String(period||'').trim(),description:String(description||'').trim(),achievements:String(achievements||'').trim(),skills:(skills||[]).filter(Boolean),sourceIds:[],status:'review',sensitive:false,createdAt:now(),updatedAt:now()};
}
function ensureCareerVault(workspace) {
  if(workspace.careerVaultVersion===1&&Array.isArray(workspace.careerSources)&&Array.isArray(workspace.careerFacts))return false;
  if(!Array.isArray(workspace.careerSources))workspace.careerSources=(workspace.attachments||[]).map(file=>({id:uid(),name:file.name,type:'resume',attachmentId:file.id,status:'ready',createdAt:file.createdAt||now()}));
  const p=workspace.profile||{}, facts=[];
  for(const item of p.educations||[])if(item.school)facts.push(careerFact('education',item.school,item.major,[item.startDate,item.endDate].filter(Boolean).join(' ~ '),[item.degree,item.status,item.gpa,item.description].filter(Boolean).join(' · ')));
  for(const item of p.experiences||[])if(item.company||item.position)facts.push(careerFact('experience',item.position||item.company,item.company,[item.startDate,item.endDate].filter(Boolean).join(' ~ '),[item.department,item.employmentType,item.description].filter(Boolean).join(' · '),item.achievements));
  for(const item of p.projects||[])if(item.name)facts.push(careerFact('project',item.name,item.organization,[item.startDate,item.endDate].filter(Boolean).join(' ~ '),[item.role,item.description,item.url].filter(Boolean).join(' · '),item.achievements,String(item.tech||'').split(',').map(x=>x.trim())));
  for(const item of p.certifications||[])if(item.name)facts.push(careerFact('certification',item.name,item.issuer,item.acquiredDate));
  for(const item of p.languages||[])if(item.name)facts.push(careerFact('language',item.name,'',item.acquiredDate,[item.level,item.score].filter(Boolean).join(' · ')));
  for(const item of p.awards||[])if(item.name)facts.push(careerFact('activity',item.name,item.issuer,item.date,item.description));
  if((p.skills||[]).length)facts.push(careerFact('skill','보유 기술','','','검증된 기술 및 도구','',p.skills));
  if(!Array.isArray(workspace.careerFacts))workspace.careerFacts=facts;
  workspace.careerVaultVersion=1;
  return true;
}
function completePastProcessSteps(workspace, reference = Date.now()) {
  let changed=false;
  for(const application of workspace.applications||[])for(const step of application.processSteps||[]){
    if(!step.date||step.dateTbd||['완료','취소'].includes(step.status))continue;
    const raw=String(step.date);
    const target=/^\d{4}-\d{2}-\d{2}$/.test(raw)||step.timeTbd?new Date(`${raw.slice(0,10)}T23:59:59+09:00`):new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)?raw:`${raw}:00+09:00`);
    if(!Number.isNaN(target.getTime())&&target.getTime()<reference){step.status='완료';changed=true;}
  }
  return changed;
}
function assertDataDirectoryWritable() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const probe = path.join(DATA_DIR, `.folio-write-check-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (error) {
    console.error(`FOLIO_DATA_DIR is not writable: ${DATA_DIR}`);
    throw error;
  }
}
function hasWorkspace(user) {
  return user?.workspace != null && typeof user.workspace === 'object' && !Array.isArray(user.workspace);
}
const workspaceUnavailable = [503,'작업 공간을 열 수 없습니다. 관리자에게 자료 복구를 요청하세요.','WORKSPACE_UNAVAILABLE'];

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let raw;
  try {
    raw = fs.readFileSync(DB_FILE, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (fs.existsSync(DB_FILE + '.tmp')) throw new Error('db.json 없이 db.json.tmp만 남았습니다. 두 파일의 위치와 사본을 확인하고 복구한 뒤 시작하세요.');
    return { users:{}, sessions:{} };
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('Cannot parse db.json. Restore the data directory before starting.'); }
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!record(parsed?.users) || !record(parsed.sessions) ||
      Object.values(parsed.users).some(user => !record(user))) {
    throw new Error('Invalid db.json structure. Refusing to start.');
  }
  if (Object.values(parsed.users).some(user => !hasWorkspace(user))) {
    console.warn('작업 공간이 없는 계정은 자료 복구 전까지 사용할 수 없습니다.');
  }
  return parsed;
}
assertDataDirectoryWritable();
let db = loadDb();
function pruneExpiredSessions() {
  const current=Date.now(), sessions={...db.sessions};
  for(const [id,session] of Object.entries(sessions))if(new Date(session.expiresAt).getTime()<=current)delete sessions[id];
  for(const [state,pending] of oauthStates)if(pending.expiresAt<=current)oauthStates.delete(state);
  if(Object.keys(sessions).length!==Object.keys(db.sessions).length)saveDb({...db,sessions});
}
function persist(operation) {
  try {
    return operation();
  } catch (cause) {
    const error = new Error('저장하지 못했습니다.', {cause});
    error.code = 'SAVE_FAILED';
    throw error;
  }
}
function writeDb(next) {
  persist(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const temp = `${DB_FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(next, null, 2));
    fs.renameSync(temp, DB_FILE);
  });
}
function saveDb(next) {
  writeDb(next);
  db = next;
}
function saveUser(user, changes) {
  // Keep the live user reference for concurrent calendar and MCP requests.
  const id = Object.keys(db.users).find(key => db.users[key] === user);
  if (id === undefined) throw new Error('UNKNOWN_USER');
  writeDb({...db, users:{...db.users, [id]:{...user,...changes}}});
  Object.assign(user,changes);
}
function send(res, status, payload, headers = {}) {
  const body = payload == null ? '' : JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Content-Length':Buffer.byteLength(body), ...headers });
  res.end(body);
}
function ok(res, data, status = 200) { send(res, status, { data }); }
function fail(res, status, message, code = 'REQUEST_FAILED', details) { send(res, status, { message, code, details }); }
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map(v => { const i=v.indexOf('='); return [v.slice(0,i).trim(), decodeURIComponent(v.slice(i+1))]; }));
}
function sessionCookie(id, maxAge = 60 * 60 * 24 * 14) { return `folio_session=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${IS_PROD?'; Secure':''}`; }
function getUser(req) {
  if (req.folioUser) return req.folioUser;
  const session = db.sessions[cookies(req).folio_session];
  if (!session || new Date(session.expiresAt) < new Date()) return null;
  const user = db.users[session.userId];
  return allowedUser(req, user) ? user : null;
}
function requireUser(req,res) {
  const user = getUser(req);
  if (!user) return fail(res,401,'로그인이 필요합니다.','UNAUTHENTICATED');
  if (!hasWorkspace(user)) return fail(res,...workspaceUnavailable);
  return user;
}
function checkJsonDepth(value, depth = 1) {
  if (value === null || typeof value !== 'object') return;
  if (depth > MAX_JSON_DEPTH) throw new Error('INVALID_JSON');
  if (Array.isArray(value)) {
    for (const item of value) checkJsonDepth(item, depth + 1);
  } else {
    for (const key of Object.keys(value)) checkJsonDepth(value[key], depth + 1);
  }
}
async function body(req) {
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>MAX_REQUEST_BYTES) throw new Error('PAYLOAD_TOO_LARGE'); chunks.push(chunk); }
  if (!chunks.length) return {};
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('INVALID_JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('INVALID_JSON');
  checkJsonDepth(data);
  return data;
}
function publicUser(user) { return { id:user.id, name:user.name, email:user.email, avatarUrl:user.avatarUrl || '' }; }
function removeUserUploads(userId) {
  const root=path.resolve(DATA_DIR,'uploads');
  const target=path.resolve(root,String(userId));
  if(target.startsWith(`${root}${path.sep}`)&&fs.existsSync(target))persist(()=>fs.rmSync(target,{recursive:true,force:true}));
}
function exportWorkspace(user) {
  const workspace=structuredClone(user.workspace);
  workspace.vaultNotes=Array.isArray(workspace.vaultNotes)?workspace.vaultNotes:[];
  workspace.attachments=(workspace.attachments||[]).map(({storageName,...item})=>item);
  return {format:'folio-export',version:1,exportedAt:now(),user:publicUser(user),workspace};
}
function createSession(userId) {
  const id = crypto.randomBytes(32).toString('base64url');
  const session = { userId, expiresAt:new Date(Date.now()+14*86400000).toISOString() };
  saveDb({...db,sessions:{...db.sessions,[id]:session}});
  return id;
}
function upsertUser(identity, user = Object.values(db.users).find(u => u.providerId === identity.providerId)) {
  if (user && !hasWorkspace(user)) return null;
  if (!user) { user={ id:uid(), providerId:identity.providerId, name:identity.name, email:identity.email, avatarUrl:identity.avatarUrl||'', createdAt:now(), workspace:defaultWorkspace(identity.name,identity.email) }; saveDb({...db,users:{...db.users,[user.id]:user}}); }
  else { saveUser(user,{ providerId:identity.providerId, name:identity.name, email:identity.email, avatarUrl:identity.avatarUrl||user.avatarUrl }); }
  return user;
}
function origin(req) { return APP_ORIGIN || `${req.headers['x-forwarded-proto'] || (IS_PROD?'https':'http')}://${req.headers.host}`; }
function googleRedirectUri(req) { return GOOGLE_REDIRECT_URI || `${origin(req)}/api/v1/auth/google/callback`; }
function safeReturnTo(value, req) { try { const url=new URL(value||'/',origin(req)); return url.origin===origin(req)?url.href:`${origin(req)}/`; } catch { return `${origin(req)}/`; } }

const OAUTH_TTL_SECONDS = 600;
function oauthCookieName(state) {
  return (IS_PROD ? '__Host-' : '') + 'folio_oauth_' + state;
}
function oauthCookie(state, nonce) {
  return `${oauthCookieName(state)}=${nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${nonce ? OAUTH_TTL_SECONDS : 0}${IS_PROD ? '; Secure' : ''}`;
}
function startOAuth(req,res,pending,options) {
  const random = bytes => crypto.randomBytes(bytes).toString('base64url');
  const state=random(24), verifier=random(48), nonce=random(32);
  const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
  oauthStates.set(state,{...pending,verifier,nonce,expiresAt:Date.now()+OAUTH_TTL_SECONDS*1000});
  const params=new URLSearchParams({
    client_id:GOOGLE_CLIENT_ID,redirect_uri:googleRedirectUri(req),response_type:'code',
    state,code_challenge:challenge,code_challenge_method:'S256',...options
  });
  res.writeHead(302,{Location:`https://accounts.google.com/o/oauth2/v2/auth?${params}`,'Set-Cookie':oauthCookie(state,nonce)});
  res.end();
}

async function googleStart(req,res,url) {
  const returnTo=safeReturnTo(url.searchParams.get('returnTo'),req);
  if (demoEnabled) {
    if (!localDemo(req)) return fail(res,403,'데모는 이 PC에서만 사용할 수 있습니다.','LOCAL_ONLY');
    const user=upsertUser({providerId:'local-google-demo',name:'Folio 사용자',email:'demo@folio.local'});
    if (!user) return fail(res,...workspaceUnavailable);
    const session=createSession(user.id);
    res.writeHead(302,{Location:returnTo,'Set-Cookie':sessionCookie(session)}); return res.end();
  }
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return fail(res,503,'Google OAuth 환경 변수가 설정되지 않았습니다.','GOOGLE_AUTH_NOT_CONFIGURED');
  }
  return startOAuth(req,res,{returnTo},{scope:'openid email profile',prompt:'select_account'});
}
// 캘린더 연결 결과는 JSON 대신 원래 화면으로 돌려보내고 ?calendar=<결과> 로 알려 줍니다.
function redirectWithCalendarResult(res,returnTo,result){
  let location=returnTo;
  try{const url=new URL(returnTo);url.searchParams.set('calendar',result);location=url.href;}catch{}
  res.writeHead(302,{Location:location});res.end();
}
async function googleCallback(req,res,url) {
  const state=url.searchParams.get('state'), code=url.searchParams.get('code'), pending=oauthStates.get(state);
  if(!pending || pending.expiresAt<=Date.now() || cookies(req)[oauthCookieName(state)]!==pending.nonce) {
    return fail(res,400,'요청을 시작한 브라우저에서 다시 시도해 주세요.','INVALID_OAUTH_STATE');
  }
  oauthStates.delete(state);
  res.setHeader('Set-Cookie',oauthCookie(state,''));
  const calendar=pending.kind==='calendar';
  const calendarUser=calendar && getUser(req);
  const changedAccount=()=>fail(res,403,'처음 로그인한 계정에서 캘린더 연결을 다시 시작해 주세요.','CALENDAR_ACCOUNT_CHANGED');
  if(calendar && calendarUser?.id!==pending.userId)return changedAccount();
  if(url.searchParams.get('error')||!code){
    if(calendar)return redirectWithCalendarResult(res,pending.returnTo,url.searchParams.get('error')==='access_denied'?'denied':'failed');
    return fail(res,400,'Google 로그인이 취소되었습니다.','OAUTH_CANCELLED');
  }
  const tokenRes=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:GOOGLE_CLIENT_ID,client_secret:GOOGLE_CLIENT_SECRET,code,code_verifier:pending.verifier,grant_type:'authorization_code',redirect_uri:googleRedirectUri(req)})});
  if(!tokenRes.ok){
    console.error('Google token exchange failed',tokenRes.status,await tokenRes.text().catch(()=>''));
    if(calendar)return redirectWithCalendarResult(res,pending.returnTo,'failed');
    return fail(res,502,'Google 토큰 교환에 실패했습니다.','GOOGLE_TOKEN_FAILED');
  }
  const tokens=await tokenRes.json();
  if(calendar){
    const user=getUser(req);
    if(!user || user!==calendarUser)return changedAccount();
    // 세분화된 동의 화면에서 캘린더 체크박스를 끄면 토큰은 오지만 권한이 없습니다.
    if(!String(tokens.scope||'').split(' ').includes(CALENDAR_SCOPE))return redirectWithCalendarResult(res,pending.returnTo,'scope');
    const refreshToken=tokens.refresh_token||user.googleCalendar?.refreshToken||'';
    if(!refreshToken)return redirectWithCalendarResult(res,pending.returnTo,'failed');
    saveUser(user,{googleCalendar:{...user.googleCalendar,refreshToken,connectedAt:now(),eventIds:user.googleCalendar?.eventIds||{}}});
    return redirectWithCalendarResult(res,pending.returnTo,'connected');
  }
  const infoRes=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:`Bearer ${tokens.access_token}`}});
  if(!infoRes.ok) return fail(res,502,'Google 사용자 정보를 가져오지 못했습니다.','GOOGLE_PROFILE_FAILED');
  const info=await infoRes.json();
  if (typeof info.sub !== 'string' || !info.sub.trim() || info.sub === 'local-google-demo' ||
      typeof info.email !== 'string' || !emailKey(info.email) || info.email_verified !== true || !allowedUser(req,{providerId: info.sub,email: info.email})) {
    return fail(res,403,'허용된 Google 계정으로 로그인하세요.','ACCOUNT_NOT_ALLOWED');
  }
  const accounts = Object.values(db.users);
  const byId = accounts.filter(u => u.providerId === info.sub);
  const email = emailKey(info.email);
  const byEmail = byId.length ? [] : accounts.filter(u => emailKey(u.email) === email);
  if (byId.length > 1 || byEmail.length > 1) {
    return fail(res,403,'일치하는 계정이 여러 개입니다. 관리자에게 기존 계정 확인을 요청하세요.','AMBIGUOUS_ACCOUNT');
  }
  const existing = byId[0] || byEmail[0];
  if (!byId.length && existing?.providerId && existing.providerId !== 'local-google-demo' && !allowedEmails.has(email)) {
    return fail(res,403,'기존 로그인 정보와 다릅니다. 관리자에게 허용 이메일 설정을 확인해 달라고 요청하세요.','ACCOUNT_ID_MISMATCH');
  }
  const user=upsertUser({providerId:info.sub,name:info.name||info.email,email:info.email,avatarUrl:info.picture},existing);
  if (!user) return fail(res,...workspaceUnavailable);
  const session=createSession(user.id);
  res.appendHeader('Set-Cookie',sessionCookie(session));
  res.writeHead(302,{Location:pending.returnTo}); res.end();
}

const CALENDAR_SCOPE='https://www.googleapis.com/auth/calendar.events';
async function googleCalendarStart(req,res,url,user){
  const returnTo=safeReturnTo(url.searchParams.get('returnTo'),req);
  if(!GOOGLE_CLIENT_ID||!GOOGLE_CLIENT_SECRET)return redirectWithCalendarResult(res,returnTo,'not-configured');
  const options={scope:CALENDAR_SCOPE,access_type:'offline',prompt:'consent',include_granted_scopes:'true'};
  if(user.email&&!user.email.endsWith('@folio.local'))options.login_hint=user.email;
  return startOAuth(req,res,{kind:'calendar',userId:user.id,returnTo},options);
}

const calendarQueue = new WeakMap();
async function queueCalendarSync(user) {
  const previous = calendarQueue.get(user) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => syncGoogleCalendar(user));
  calendarQueue.set(user, current);
  try {
    return await current;
  } finally {
    if (calendarQueue.get(user) === current) calendarQueue.delete(user);
  }
}

function checkCalendarConnection(user, connection) {
  if (!connection?.refreshToken || db.users[user.id] !== user || user.googleCalendar !== connection) {
    throw new Error('CALENDAR_NOT_CONNECTED');
  }
}

async function calendarRequest(url, options) {
  // Bound both the connection and the response body for each Google call.
  const signal = AbortSignal.timeout(12_000);
  const expired = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  });
  const response = await Promise.race([fetch(url, {...options,signal}), expired]);
  const {ok, status} = response;
  if (ok && options.method !== 'POST') {
    if (response.body) await Promise.race([response.body.cancel(), expired]);
    return {ok,status};
  }
  const data = await Promise.race([response.json().catch(()=>null), expired]);
  return {ok,status,data};
}

async function calendarAccessToken(user, connection) {
  const response=await calendarRequest('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:GOOGLE_CLIENT_ID,client_secret:GOOGLE_CLIENT_SECRET,refresh_token:connection.refreshToken,grant_type:'refresh_token'})});
  checkCalendarConnection(user,connection);
  const tokens=response.data;
  if(!response.ok){
    if(tokens?.error==='invalid_grant')saveUser(user,{googleCalendar:{...connection,refreshToken:undefined}});
    const error=new Error('CALENDAR_TOKEN_FAILED');error.status=response.status;error.reason=tokens?.error;throw error;
  }
  if(!tokens?.access_token)throw new Error('CALENDAR_TOKEN_FAILED');
  if(tokens.scope&&!String(tokens.scope).split(' ').includes(CALENDAR_SCOPE)){saveUser(user,{googleCalendar:{...connection,refreshToken:undefined}});throw new Error('CALENDAR_SCOPE_MISSING');}
  return tokens.access_token;
}

function calendarTime(value){
  if(/^\d{4}-\d{2}-\d{2}$/.test(value)){const end=new Date(`${value}T00:00:00Z`);end.setUTCDate(end.getUTCDate()+1);return {start:{date:value},end:{date:end.toISOString().slice(0,10)}};}
  const local=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value),dateTime=local?`${value.length===16?`${value}:00`:value}+09:00`:value;
  const start=new Date(dateTime);if(Number.isNaN(start.getTime()))return null;const end=new Date(start.getTime()+60*60_000);return {start:{dateTime:start.toISOString(),timeZone:'Asia/Seoul'},end:{dateTime:end.toISOString(),timeZone:'Asia/Seoul'}};
}

function scheduleWorkspace(workspace){
  const rejected=status=>['불합격','탈락'].includes(status);
  const rejectedIds=new Set([...(workspace.applications||[]),...(workspace.archivedApplications||[])].filter(item=>rejected(item.status)).map(item=>item.jobId));
  const rejectedJobs=(workspace.jobs||[]).filter(job=>rejectedIds.has(job.id));
  const normalize=value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase();
  return {...workspace,applications:(workspace.applications||[]).filter(item=>!rejected(item.status)&&!rejectedIds.has(item.jobId)),jobs:(workspace.jobs||[]).filter(job=>!rejectedIds.has(job.id)),interviews:(workspace.interviews||[]).filter(item=>!rejectedJobs.some(job=>normalize(job.company)===normalize(item.company)&&normalize(job.role)===normalize(item.role)))};
}

// '서류 마감' 단계는 공고 마감 일정과 같으므로 한 번만 만듭니다. (src/utils.ts duplicatesJobDeadline과 같은 규칙)
function duplicatesJobDeadline(step,job){return String(step.name||'').trim()==='서류 마감'&&Boolean(job?.deadline)&&String(step.date||'').slice(0,10)===job.deadline.slice(0,10);}

function applicationsForRead(workspace) {
  const applications = structuredClone(workspace.applications || []);
  completePastProcessSteps({applications});
  return applications;
}

function folioCalendarEvents(workspace){
  workspace=scheduleWorkspace({...workspace,applications:applicationsForRead(workspace)});
  const result=[],invalid=[],trackedJobIds=new Set((workspace.applications||[]).map(item=>item.jobId));
  const add=(key,summary,description,value)=>{const time=calendarTime(value);if(time)result.push({key,summary,description,...time});else invalid.push(key);};
  for(const job of workspace.jobs||[])if(job.deadline&&trackedJobIds.has(job.id))add(`job:${job.id}`,`[Folio] ${job.company} 지원 마감`,[job.role,job.url].filter(Boolean).join('\n'),job.deadline);
  for(const item of workspace.interviews||[])if(item.date)add(`interview:${item.id}`,`[Folio] ${item.company} ${item.type}`,[item.role,item.memo].filter(Boolean).join('\n'),item.date);
  for(const application of workspace.applications||[]){const job=(workspace.jobs||[]).find(item=>item.id===application.jobId);for(const step of application.processSteps||[])if(step.date&&!['완료','취소'].includes(step.status)&&!duplicatesJobDeadline(step,job))add(`process:${application.id}:${step.id}`,`[Folio] ${job?.company||'지원'} ${step.name}`,job?.role||'',step.date);}
  return {events:result,invalid};
}

function googleCalendarFailure({data,status}){
  return data?.error?.errors?.[0]?.reason||data?.error?.status||String(status);
}

async function syncGoogleCalendar(user){
  const connection=user.googleCalendar;
  checkCalendarConnection(user,connection);
  const token=await calendarAccessToken(user,connection);
  const eventIds={...connection.eventIds}, built=folioCalendarEvents(user.workspace);
  const events=built.events, active=new Set(events.map(item=>item.key));
  let created=0,updated=0,removed=0,failed=0;
  const failures=[];
  const headers={Authorization:`Bearer ${token}`,'Content-Type':'application/json'};
  const endpoint='https://www.googleapis.com/calendar/v3/calendars/primary/events';
  const eventUrl=id=>endpoint+'/'+encodeURIComponent(id);
  await Promise.all(Object.entries(eventIds).filter(([key])=>!active.has(key)).map(async([key,eventId])=>{
    try{
      const response=await calendarRequest(eventUrl(eventId),{method:'DELETE',headers});
      if(response.ok||[404,410].includes(response.status)){delete eventIds[key];removed++;return;}
      failed++;failures.push(`${key}:delete:${googleCalendarFailure(response)}`);
    }catch{failed++;failures.push(`${key}:delete:network`);}
  }));
  checkCalendarConnection(user,connection);
  await Promise.all(events.map(async({key,...source})=>{
    const body=JSON.stringify({...source,extendedProperties:{private:{folioKey:key}}});
    const eventId=eventIds[key];
    try{
      let response;
      if(eventId)response=await calendarRequest(eventUrl(eventId),{method:'PATCH',headers,body});
      if(!eventId||[404,410].includes(response.status)){
        checkCalendarConnection(user,connection);
        response=await calendarRequest(endpoint,{method:'POST',headers,body});
        if(response.ok){
          if(!response.data?.id)throw new Error('MISSING_EVENT_ID');
          eventIds[key]=response.data.id;created++;
        }
      }else if(response.ok)updated++;
      if(!response.ok){failed++;failures.push(`${key}:${googleCalendarFailure(response)}`);}
    }catch{failed++;failures.push(`${key}:network`);}
  }));
  checkCalendarConnection(user,connection);
  const lastSyncedAt=now();
  saveUser(user,{googleCalendar:{...connection,eventIds,lastSyncedAt}});
  // 모든 요청이 같은 이유로 실패하면 개별 일정이 아니라 설정 문제입니다.
  if(events.length&&failed===events.length&&failures.every(item=>/accessNotConfigured|SERVICE_DISABLED/.test(item)))throw new Error('CALENDAR_API_DISABLED');
  if(events.length&&failed===events.length&&failures.every(item=>/insufficientPermissions|PERMISSION_DENIED|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(item))){saveUser(user,{googleCalendar:{...user.googleCalendar,refreshToken:undefined}});throw new Error('CALENDAR_SCOPE_MISSING');}
  return {created,updated,removed,failed,skipped:built.invalid.length,total:events.length,lastSyncedAt,failures:failures.slice(0,10)};
}

function calendarSyncFailure(res,user,error){
  const known={
    CALENDAR_NOT_CONNECTED:[401,'Google Calendar가 연결되어 있지 않습니다. 먼저 연결해 주세요.'],
    CALENDAR_TOKEN_FAILED:[401,'Google Calendar 연결이 만료되었습니다. 다시 연결해 주세요.'],
    CALENDAR_SCOPE_MISSING:[403,'캘린더 일정 권한이 허용되지 않았습니다. 다시 연결하면서 캘린더 일정 권한 항목을 체크해 주세요.'],
    CALENDAR_API_DISABLED:[502,'Google Cloud 프로젝트에서 Google Calendar API가 꺼져 있습니다. API 라이브러리에서 사용 설정해 주세요.']
  }[error?.message];
  const [status,message]=known||[502,'Google Calendar 동기화에 실패했습니다. 잠시 후 다시 시도해 주세요.'];
  const code=known ? error.message : 'CALENDAR_SYNC_FAILED';
  return fail(res,status,message,code,{connected:Boolean(user.googleCalendar?.refreshToken),reason:known && error.reason || code,status:error?.status});
}

const careerCategories=new Set(['profile','education','experience','project','skill','certification','language','activity','other']);
function normalizeCareerFact(item,sourceId) {
  const category=careerCategories.has(item?.category)?item.category:'other';
  return {id:uid(),category,title:String(item?.title||'확인할 정보').slice(0,200),organization:String(item?.organization||'').slice(0,200),period:String(item?.period||'').slice(0,100),description:String(item?.description||'').slice(0,10000),achievements:String(item?.achievements||'').slice(0,5000),skills:(Array.isArray(item?.skills)?item.skills:[]).map(String).map(x=>x.trim()).filter(Boolean).slice(0,30),sourceIds:[sourceId],status:'review',sensitive:Boolean(item?.sensitive),createdAt:now(),updatedAt:now()};
}
// ---------- AI keys: the user's own AI agents (Folio MCP) act as the user ----------
// Bearer credentials are checked on every MCP request.
const AI_KEY_LIMIT={windowMs:60_000,max:120}, MAX_AI_KEYS=10;
const aiKeyHits=new Map();
const tokenHash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
const aiKeyView=({hash,...key})=>key;
function aiKeyAuth(req) {
  const header=req.headers.authorization||'';
  if(!header)return {};
  const value=/^Bearer (folio_[A-Za-z0-9_-]{43})$/.exec(header)?.[1];
  const hash=value&&tokenHash(value);
  for(const user of Object.values(db.users)){
    const key=hash&&(user.aiKeys||[]).find(item=>item.hash===hash);
    if (!hasWorkspace(user)) continue;
    if(!key || !allowedUser(req,user))continue;
    const current=Date.now(),hits=(aiKeyHits.get(key.id)||[]).filter(time=>current-time<AI_KEY_LIMIT.windowMs);
    if(hits.length>=AI_KEY_LIMIT.max)return {error:[429,'요청이 너무 많습니다. 1분 뒤에 다시 시도해 주세요.','RATE_LIMITED']};
    hits.push(current);aiKeyHits.set(key.id,hits);
    if(!key.lastUsedAt||current-Date.parse(key.lastUsedAt)>60_000){saveUser(user,{aiKeys:user.aiKeys.map(item=>item===key?{...key,lastUsedAt:now()}:item)});}
    return {user,keyId:key.id};
  }
  return {error:[401,'AI 연결 키가 올바르지 않습니다. Folio의 AI 연결 화면에서 새 키를 만들어 주세요.','INVALID_AI_KEY']};
}
// Only MCP tools construct requests with viaKey. Direct bearer REST access is disabled.
function permittedToolRoute(method, route) {
  if (method === 'GET') return route === '/api/v1/bootstrap';
  if (method === 'PATCH') return /^\/api\/v1\/(applications|jobs|interviews|watch-companies)\/[^/]+$/.test(route);
  return method === 'POST' && /^\/api\/v1\/(applications(\/[^/]+\/advance)?|jobs|interviews|career-facts|watch-companies(\/[^/]+\/checked)?|discovery\/postings(\/[^/]+\/decision)?)$/.test(route);
}

// Run an /api/v1 request in-process as the key's user, so MCP tools reuse the same handlers and checks.
function callApi(user,method,apiPath,payload) {
  const req=Readable.from(payload===undefined?[]:[Buffer.from(JSON.stringify(payload))]);
  Object.assign(req,{method,url:`/api/v1${apiPath}`,headers:{},folioUser:user,viaKey:true});
  return new Promise((resolve,reject)=>{
    let status=200;
    const res={headersSent:false,setHeader(){},writeHead(code){status=code;this.headersSent=true;return this;},
      end(text){try{resolve({status,body:text?JSON.parse(String(text)):null});}catch(error){reject(error);}}};
    api(req,res,new URL(req.url,'http://folio.internal')).catch(reject);
  });
}
const mcp=createMcp({callApi});
async function mcpEndpoint(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.headers.origin&&req.headers.origin!==origin(req))return fail(res,403,'유효하지 않은 요청 출처입니다.','INVALID_ORIGIN');
  if(req.method!=='POST'){res.writeHead(405,{Allow:'POST'});return res.end();}
  const auth=aiKeyAuth(req);
  if(!auth.user){const [status,message,code]=auth.error||[401,'Authorization: Bearer <AI 연결 키> 헤더가 필요합니다.','MISSING_AI_KEY'];return send(res,status,{jsonrpc:'2.0',id:null,error:{code:-32001,message}},status===401?{'WWW-Authenticate':'Bearer realm="Folio"'}:{});}
  return mcp.handle(req,res,auth.user,send,auth.keyId);
}

// Finish the current process step in one go: passed moves on to the next step, failed closes the application.
// A document step (name contains '서류') finishing as passed only means it was submitted.
function advanceApplication(item,payload) {
  const steps=(Array.isArray(item.processSteps)?item.processSteps:[]).map(step=>({...step}));
  let index=steps.findIndex(step=>step.status==='진행 중');if(index<0)index=steps.findIndex(step=>step.status==='예정');
  if(index<0)return null;
  const step=steps[index],passed=payload.result!=='불합격',isDocument=String(step.name||'').includes('서류');
  const today=kstToday();
  step.status='완료';
  if(passed){
    if(!isDocument)step.result='합격';
    if(isDocument&&!item.appliedAt)item.appliedAt=today;
    // Reaching a later step means the documents passed.
    if(!isDocument&&!item.documentResult)item.documentResult='합격';
    if(['관심','작성 중','서류 준비','지원 준비'].includes(item.status))item.status='전형 진행';
  }else{
    step.result='불합격';item.status='불합격';
    if(isDocument)item.documentResult='불합격';
    else for(const [i,earlier] of steps.entries())if(i<index&&earlier.status!=='취소'&&!earlier.result&&!String(earlier.name||'').includes('서류'))Object.assign(earlier,{status:'완료',result:'합격'});
    const reason=String(payload.reason||'').trim().slice(0,2000);if(reason)item.rejectionReason=reason;
  }
  const next=passed?steps.find(row=>row.status==='진행 중')||steps.find(row=>row.status==='예정'):undefined;
  if(passed&&!next&&!isDocument)item.status='결과 대기';
  Object.assign(item,{processSteps:steps,nextProcess:next?.name||'',next:next?.name||'',nextDate:next?.dateTbd?'':next?.date||'',updatedAt:now()});
  return {application:item,completed:{name:step.name,result:step.result||''},next:next?{name:next.name,date:next.dateTbd?'':next.date||''}:null};
}

function matchingJobs(jobs, payload) {
  const label = value => String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
  const address = job => String(job.url || '').trim();
  const due = job => job.alwaysOpen ? '상시' : String(job.deadline || '').trim();
  const company = label(payload.company), role = label(payload.role);
  const url = address(payload), deadline = due(payload);
  const exact = [], partial = [];
  for (const job of jobs) {
    if (label(job.company) !== company || label(job.role) !== role) continue;
    const savedUrl = address(job), savedDue = due(job);
    if (url && savedUrl && url !== savedUrl) continue;
    if (deadline && savedDue && deadline !== savedDue) continue;
    if (url === savedUrl && deadline === savedDue) exact.push(job);
    else partial.push(job);
  }
  return exact.length ? exact : partial;
}

function preserveJobFields(job, payload) {
  const empty = value => value == null || (typeof value === 'string' && !value.trim()) ||
    (Array.isArray(value) && !value.length);
  for (const [key,value] of Object.entries(payload)) {
    if (empty(value)) delete payload[key];
  }
  if (payload.companyAnalysis) {
    // MCP fills omitted research fields with empty defaults and adds a timestamp.
    const changes = Object.entries(payload.companyAnalysis).filter(([key,value]) => key !== 'analyzedAt' && !empty(value));
    if (!changes.length) delete payload.companyAnalysis;
    else if (job.companyAnalysis) {
      payload.companyAnalysis = {...job.companyAnalysis,...Object.fromEntries(changes),analyzedAt:payload.companyAnalysis.analyzedAt};
    }
  }
}

function validProcessSteps(steps) {
  const optional = (value, type) => value === undefined || typeof value === type;
  const validId = id => optional(id,'string') || typeof id === 'number';
  const validTodo = todo => typeof todo?.text === 'string' && validId(todo.id) && optional(todo.done,'boolean');
  // Older records can lack IDs, dates or status and can have additional result fields.
  return Array.isArray(steps) && steps.every(step =>
    typeof step?.name === 'string' && step.name.trim() && validId(step.id) &&
    optional(step.date,'string') && optional(step.status,'string') && optional(step.result,'string') &&
    optional(step.dateTbd,'boolean') && optional(step.timeTbd,'boolean') &&
    (step.todos === undefined || (Array.isArray(step.todos) && step.todos.every(validTodo))));
}

function prepareWorkspace(w) {
  w.archivedApplications=Array.isArray(w.archivedApplications)?w.archivedApplications:[];
  w.vaultNotes=Array.isArray(w.vaultNotes)?w.vaultNotes:[];
  if(!Array.isArray(w.consultations))w.consultations=[];
  const discoveryState=discovery.ensureDiscovery(w);
  const watchItems=watch.ensureWatch(w);
  return {discoveryState,watchItems,migrated:ensureCareerVault(w)};
}

class WorkspaceLimitError extends Error {}
function workspaceBytes(w) {
  return Buffer.byteLength(JSON.stringify(w,null,2));
}
function checkWorkspaceSize(user,w,edited) {
  const size=workspaceBytes(w);
  if (size<=WORKSPACE_LIMIT) return;
  // Compare the same schema, including defaults for older records.
  const before={...user.workspace,discovery:{...user.workspace.discovery}};
  prepareWorkspace(before);
  const previousSize=workspaceBytes(before);
  if (size<=previousSize) return;
  // A first edit of an old record can add a timestamp larger than the user's reduction.
  if (edited && previousSize>WORKSPACE_LIMIT) {
    const list=['jobs','applications','interviews','careerFacts','attachments'].find(key=>w[key]?.includes(edited));
    const original=list && before[list]?.find(item=>item.id===edited.id);
    if (original && !Object.hasOwn(original,'updatedAt')) {
      delete edited.updatedAt;
      if (workspaceBytes(w)<previousSize) return;
    }
  }
  throw new WorkspaceLimitError();
}
function attachmentBytes(dir) {
  let bytes=0;
  for (const file of fs.readdirSync(dir,{withFileTypes:true})) {
    if (file.isFile()) bytes+=fs.statSync(path.join(dir,file.name)).size;
  }
  return bytes;
}
async function api(req,res,url) {
  try {
    return await handleApi(req,res,url);
  } catch (error) {
    if (!(error instanceof WorkspaceLimitError)) throw error;
    return fail(res,413,'자료 용량 한도를 넘습니다. 내용을 줄이거나 불필요한 자료를 삭제해 주세요.','WORKSPACE_LIMIT');
  }
}
async function handleApi(req,res,url) {
  const method=req.method, route=url.pathname;
  if(!req.folioUser&&req.headers.authorization){
    const auth=aiKeyAuth(req);
    if(!auth.user)return fail(res,...auth.error);
    return fail(res,403,'AI 연결 키는 MCP 주소에서만 사용할 수 있습니다.','KEY_NOT_ALLOWED');
  }
  if(req.viaKey&&!permittedToolRoute(method,route))return fail(res,403,'AI 연결 키로는 할 수 없는 작업입니다. Folio 화면에서 직접 해 주세요.','KEY_NOT_ALLOWED');
  if(method==='GET'&&route==='/api/v1/health') return ok(res,{status:'ok',release:RELEASE,demo:localDemo(req),googleConfigured:Boolean(GOOGLE_CLIENT_ID&&GOOGLE_CLIENT_SECRET)});
  if(method==='GET'&&route==='/api/v1/auth/google') return googleStart(req,res,url);
  if(method==='GET'&&route==='/api/v1/auth/google/callback') return googleCallback(req,res,url);
  if(method==='GET'&&route==='/api/v1/auth/session'){const user=requireUser(req,res);if(user)return ok(res,publicUser(user));return;}
  if(method==='POST'&&route==='/api/v1/auth/logout'){const id=cookies(req).folio_session;if(id){const sessions={...db.sessions};delete sessions[id];saveDb({...db,sessions});}res.writeHead(204,{'Set-Cookie':sessionCookie('',0)});return res.end();}
  const user=requireUser(req,res); if(!user)return;
  const reading = method === 'GET';
  const payload = reading ? {} : await body(req);
  if (!reading && getUser(req) !== user) return fail(res,401,'로그인이 필요합니다.','UNAUTHENTICATED');
  if(method==='POST'&&route==='/api/v1/calendar/sync'){
    try{return ok(res,await queueCalendarSync(user));}
    catch(error){
      if(error.code==='SAVE_FAILED')throw error;
      return calendarSyncFailure(res,user,error);
    }
  }
  const jobWrite = (method === 'POST' && route === '/api/v1/jobs') ||
    (method === 'PATCH' && /^\/api\/v1\/jobs\/[^/]+$/.test(route));
  const withDocumentResult = method === 'POST' && route === '/api/v1/applications/with-document-result';
  if (withDocumentResult && !['합격','불합격'].includes(payload.documentResult)) {
    return fail(res,400,'서류 결과를 합격 또는 불합격으로 선택하세요.','INVALID_DOCUMENT_RESULT');
  }
  const createApplication = withDocumentResult || (method === 'POST' && route === '/api/v1/applications');
  const applicationWrite = createApplication ||
    (method === 'PATCH' && /^\/api\/v1\/applications\/[^/]+$/.test(route));
  if (jobWrite && ['pageContent','pageHtml','pages'].some(key => Object.hasOwn(payload,key))) {
    return fail(res,409,'공고 메모 편집이 종료되었습니다. 입력 내용을 따로 복사한 뒤 새로고침해 주세요.','LEGACY_JOB_NOTES');
  }
  if (applicationWrite && payload.processSteps !== undefined) {
    if (!validProcessSteps(payload.processSteps)) {
      return fail(res,400,'전형 목록의 단계 이름과 입력 형식을 확인해 주세요.','INVALID_PROCESS_STEPS');
    }
    if (req.viaKey) payload.processSteps = payload.processSteps.map(step => ({
      id:step.id || uid(), name:step.name.trim(), date:step.date || '', status:step.status || '예정',
      ...(step.date ? {} : {dateTbd:true})
    }));
  }
  // Build each write from the latest workspace after reading the entire request.
  const w = reading
    ? {...user.workspace, discovery:{...user.workspace.discovery}}
    : structuredClone(user.workspace);
  const {discoveryState,watchItems,migrated}=prepareWorkspace(w);
  // 면접을 기록하지 않던 자료도 첫 일정을 추가할 수 있게 합니다.
  // 다른 요청에 빈 배열을 추가하면 기존 계정의 용량 계산이 달라집니다.
  if (w.interviews == null && (route === '/api/v1/interviews' || route.startsWith('/api/v1/interviews/') ||
      (route === '/api/v1/chat-import' && payload?.kind === 'interviews'))) w.interviews = [];
  const saveWorkspace = (edited) => {
    // Deletion can leave a small archive entry or a record of a removed posting.
    if (!reading && method!=='DELETE') checkWorkspaceSize(user,w,edited);
    saveUser(user,{workspace:w});
  };
  if(migrated && reading)saveWorkspace();
  if(route==='/api/v1/career-book' && (reading||method==='PUT')){
    const current=career.snapshot(w,user);
    if(reading)return send(res,200,{data:current},{'Cache-Control':'no-store'});
    if(payload?.owner!==user.id)return fail(res,403,'로그인한 계정이 바뀌었습니다.','ACCOUNT_CHANGED');
    if(payload.revision!==current.revision)return fail(res,409,'다른 창에서 자료가 바뀌었습니다. 내 초안과 최신 자료를 비교하세요.','CAREER_CONFLICT');
    const blocked=[];
    if(!career.prepare(payload.book,current.book,w,payload.deleted,blocked))return fail(res,400,'입력한 기록과 연결한 지원을 확인하세요.','INVALID_CAREER');
    const next=payload.book;
    // A normal edit cannot extend or revive permission for private columns.
    next.until=current.book.until;
    if(payload.share===true){
      if(next.grants.length){
        const {keyId,applicationId}=next.grantFor||{};
        if(blocked.includes(applicationId)||current.book.plans.some(p=>p.id===applicationId)&&!w.applications.some(a=>a.id===applicationId)){
          return fail(res,409,'다른 창에서 보관한 지원이라 바꿀 수 없어요.','CAREER_CONFLICT');
        }
        if(typeof keyId!=='string'||!keyId||!user.aiKeys?.some(key=>key.id===keyId)||
           (applicationId!==''&&(!w.applications.some(a=>a.id===applicationId)||!next.plans.some(p=>p.id===applicationId)))){
          return fail(res,400,'허용할 연결 키와 지원을 다시 확인해 주세요.','INVALID_GRANT');
        }
        next.grantFor={keyId,applicationId};
        next.until=Date.now()+3600000;
      }else{delete next.grantFor;next.until=0;}
    }else if(!isDeepStrictEqual(next.grants,current.book.grants)||!isDeepStrictEqual(next.grantFor,current.book.grantFor)){
      return fail(res,400,'봇에게 보일 정보에서 직접 변경해 주세요.','INVALID_GRANT');
    }
    w.careerBook=next;
    career.remember(w,user);
    w.careerRevision=uid();
    saveWorkspace();
    const result=career.snapshot(w,user);
    if(blocked.length)result.blockedPlans=blocked;
    return ok(res,result);
  }
  if(method==='GET'&&route==='/api/v1/bootstrap'){
    // Keep the historical auto-completion view without rewriting the original records.
    const applications = applicationsForRead(w);
    return ok(res,{...w,applications,discovery:{items:discoveryState.items.map(item=>discovery.postingView(w,item))}});}
  if(method==='GET'&&route==='/api/v1/discovery/status')return ok(res,{items:discoveryState.items.map(item=>discovery.postingView(w,item))});
  if(method==='GET'&&route==='/api/v1/ai-keys')return ok(res,(user.aiKeys||[]).map(aiKeyView));
  const aiKeyMatch=route.match(/^\/api\/v1\/ai-keys\/([^/]+)$/);
  if(aiKeyMatch&&method==='DELETE'){
    const aiKeys=(user.aiKeys||[]).filter(key=>key.id!==aiKeyMatch[1]);
    if(aiKeys.length===(user.aiKeys||[]).length)return fail(res,404,'AI 연결 키를 찾을 수 없습니다.','NOT_FOUND');
    saveUser(user,{aiKeys});aiKeyHits.delete(aiKeyMatch[1]);res.writeHead(204);return res.end();
  }
  if(method==='GET'&&route==='/api/v1/calendar/status')return ok(res,{connected:Boolean(user.googleCalendar?.refreshToken),lastSyncedAt:user.googleCalendar?.lastSyncedAt||'',configured:Boolean(GOOGLE_CLIENT_ID&&GOOGLE_CLIENT_SECRET)});
  if(method==='GET'&&route==='/api/v1/calendar/connect')return googleCalendarStart(req,res,url,user);
  if(method==='POST'&&route==='/api/v1/calendar/disconnect'){saveUser(user,{googleCalendar:undefined});res.writeHead(204);return res.end();}
  if(method==='GET'&&route==='/api/v1/account/export')return send(res,200,{data:exportWorkspace({...user,workspace:w})},{'Content-Disposition':`attachment; filename="folio-export-${kstToday()}.json"`,'Cache-Control':'no-store'});
  let fileMatch=route.match(/^\/api\/v1\/files\/([^/]+)$/);
  if(fileMatch&&method==='GET'){
    const item=(w.attachments||[]).find(x=>x.id===fileMatch[1]);if(!item)return fail(res,404,'파일을 찾을 수 없습니다.','NOT_FOUND');
    const filePath=path.join(DATA_DIR,'uploads',user.id,item.storageName);if(!fs.existsSync(filePath))return fail(res,404,'파일을 찾을 수 없습니다.','NOT_FOUND');
    res.writeHead(200,{'Content-Type':item.type||'application/octet-stream','Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(item.name)}`,'Content-Length':fs.statSync(filePath).size});return pipeline(fs.createReadStream(filePath),res);
  }
  if(method==='POST'&&route==='/api/v1/ai-keys'){
    if(req.headers.origin&&req.headers.origin!==origin(req))return fail(res,403,'유효하지 않은 요청 출처입니다.','INVALID_ORIGIN');
    const aiKeys=Array.isArray(user.aiKeys)?user.aiKeys:[];
    if(aiKeys.length>=MAX_AI_KEYS)return fail(res,400,`AI 연결 키는 ${MAX_AI_KEYS}개까지 만들 수 있습니다. 쓰지 않는 키를 먼저 폐기해 주세요.`,'TOO_MANY_AI_KEYS');
    const name=String(payload.name||'').trim().slice(0,60);if(!name)return fail(res,400,'어떤 AI가 쓸 키인지 이름을 입력해 주세요.','INVALID_AI_KEY_NAME');
    const token=`folio_${crypto.randomBytes(32).toString('base64url')}`;
    const key={id:uid(),name,hash:tokenHash(token),prefix:token.slice(0,12),createdAt:now(),lastUsedAt:''};
    saveUser(user,{aiKeys:[key,...aiKeys]});return ok(res,{...aiKeyView(key),token},201);
  }
  if(route.startsWith('/api/v1/discovery/')){
    if(req.headers.origin&&req.headers.origin!==origin(req))return fail(res,403,'유효하지 않은 요청 출처입니다.','INVALID_ORIGIN');
    try{
      if(method==='POST'&&route==='/api/v1/discovery/postings'){
        const raw=discovery.newPosting(payload,'manual');
        if((req.viaKey || payload.manualRestore !== true) && discovery.isDeletedPosting(discoveryState,raw))return fail(res,409,'삭제한 추천 공고라 다시 넣지 않았습니다.','DELETED_POSTING');
        const result=discovery.mergePosting(discoveryState.items,raw);
        saveWorkspace();return ok(res,discovery.postingView(w,result.item),result.added?201:200);
      }
      const postingMatch=route.match(/^\/api\/v1\/discovery\/postings\/([^/]+)(?:\/(save|decision))?$/);
      if(postingMatch){
        const item=discoveryState.items.find(x=>x.id===postingMatch[1]);if(!item)return fail(res,404,'추천 공고를 찾을 수 없습니다.','NOT_FOUND');
        if(method==='POST'&&postingMatch[2]==='save'){const job=discovery.savePosting(w,item);saveWorkspace();return ok(res,job);}
        if(method==='POST'&&postingMatch[2]==='decision'){
          const {job,application}=discovery.decidePosting(w,item,payload);
          saveWorkspace();
          return ok(res,{posting:discovery.postingView(w,item),job,application});
        }
        if(method==='DELETE'&&!postingMatch[2]){discovery.deletePosting(discoveryState,item);saveWorkspace();res.writeHead(204);return res.end();}
        if(method==='PATCH'&&!postingMatch[2]){
          if(payload.hidden===undefined&&payload.tags===undefined)throw new Error('INVALID_POSTING');
          if(payload.hidden!==undefined){
            if(typeof payload.hidden!=='boolean')throw new Error('INVALID_POSTING');
            discovery.checkDecision(item,payload.expectedDecidedAt);
            item.hidden=payload.hidden;
            if(!item.hidden&&item.decision?.kind==='rejected')delete item.decision;
          }
          if(payload.tags!==undefined)discovery.setTags(item,payload.tags);
          saveWorkspace();return ok(res,discovery.postingView(w,item));
        }
      }
    }catch(error){
      if(error.message==='POSTING_REJECTED')return fail(res,409,'다른 기기에서 거절했어요. 거절함에서 공고를 확인하고 거절을 취소한 뒤 관심에 저장하세요.',error.message);
      if(error.message==='DECISION_CHANGED')return fail(res,409,'다른 기기에서 공고의 결정이나 이유를 바꿨어요. 최신 공고를 다시 열어 확인해 주세요.',error.message);
      const messages={
        INVALID_POSTING:'공고 제목, 올바른 URL, 마감일(YYYY-MM-DD), 평가 단계(1~5), 평점(0~5), 링크 주소를 확인해 주세요.',
        INVALID_DECISION:'등록 또는 거절을 선택해 주세요.',
        INVALID_DECISION_TIME:'공고를 다시 열어 최신 결정 시각(decision.decidedAt)을 확인하고 expectedDecidedAt에 넣어 주세요.',
        INVALID_REPLACE_DETAILS:'이유와 메모를 직접 바꾸려면 replaceDetails에 true를 넣고, 그대로 두려면 생략하세요.',
        INVALID_DECISION_DETAILS:'이유(reasons)는 배열로 보내세요. 직접 수정할 때는 메모(note)도 문자열로 함께 보내세요.'
      };
      if(!Object.hasOwn(messages,error.message))throw error;
      return fail(res,400,messages[error.message],error.message);
    }
  }
  if(route==='/api/v1/watch-companies'||route.startsWith('/api/v1/watch-companies/')){
    if(req.headers.origin&&req.headers.origin!==origin(req))return fail(res,403,'유효하지 않은 요청 출처입니다.','INVALID_ORIGIN');
    try{
      if(method==='POST'&&route==='/api/v1/watch-companies'){const result=watch.addWatch(watchItems,payload);saveWorkspace();return ok(res,result.item,result.added?201:200);}
      // Opening the watch list clears the "new posting" marks.
      if(method==='POST'&&route==='/api/v1/watch-companies/seen'){w.watchSeenAt=now();saveWorkspace();return ok(res,{watchSeenAt:w.watchSeenAt});}
      const watchMatch=route.match(/^\/api\/v1\/watch-companies\/([^/]+)(?:\/(checked))?$/);
      if(watchMatch){
        const item=watchItems.find(x=>x.id===watchMatch[1]);if(!item)return fail(res,404,'관심 기업을 찾을 수 없습니다.','NOT_FOUND');
        if(method==='POST'&&watchMatch[2]==='checked'){watch.markChecked(item,payload);saveWorkspace();return ok(res,item);}
        if(method==='PATCH'&&!watchMatch[2]){watch.updateWatch(watchItems,item,payload);saveWorkspace();return ok(res,item);}
        if(method==='DELETE'&&!watchMatch[2]){w.watchCompanies=watchItems.filter(x=>x!==item);saveWorkspace();res.writeHead(204);return res.end();}
      }
    }catch(error){
      const messages={INVALID_WATCH:'회사명과 올바른 채용 페이지 주소(http/https)를 확인해 주세요.',DUPLICATE_WATCH:'같은 이름의 관심 기업이 이미 있습니다.',TOO_MANY_WATCH:`관심 기업은 ${watch.MAX_WATCH}개까지 둘 수 있습니다.`};
      if(!messages[error.message])throw error;
      return fail(res,error.message==='DUPLICATE_WATCH'?409:400,messages[error.message],error.message);
    }
  }
  if(method==='POST'&&route==='/api/v1/chat-import'){
    const kinds=new Set(['applications','company-analysis','interviews']);
    if(payload?.format!=='folio-chat-import'||payload?.version!==1||!kinds.has(payload?.kind)||!payload.data||typeof payload.data!=='object'||Array.isArray(payload.data))return fail(res,400,'Folio 채팅 가져오기 형식이 올바르지 않습니다.','INVALID_CHAT_IMPORT');
    for(const value of Object.values(payload.data))if(!Array.isArray(value))return fail(res,400,'가져오기 항목은 배열이어야 합니다.','INVALID_CHAT_IMPORT_LIST');
    const clean=(value,max=10000)=>String(value??'').trim().slice(0,max);
    let total=0,skippedDuplicates=0;
    const findJob=(company,role)=>w.jobs.find(job=>clean(job.company).toLowerCase()===clean(company).toLowerCase()&&clean(job.role).toLowerCase()===clean(role).toLowerCase());
    const ensureJob=(company,role)=>{let job=findJob(company,role);if(!job&&clean(company)){job={id:uid(),company:clean(company,200),role:clean(role,200),deadline:'',url:'',description:'',skills:[],createdAt:now()};w.jobs.unshift(job);total++;}return job;};
    if(payload.kind==='applications'){
      for(const raw of payload.data.jobs||[]){if(!raw||typeof raw!=='object'||!clean(raw.company))continue;if(findJob(raw.company,raw.role)){skippedDuplicates++;continue;}w.jobs.unshift({id:uid(),company:clean(raw.company,200),role:clean(raw.role,200),deadline:clean(raw.deadline,50),url:clean(raw.url,2000),description:clean(raw.description),skills:(Array.isArray(raw.skills)?raw.skills:[]).map(x=>clean(x,100)).filter(Boolean).slice(0,50),createdAt:now()});total++;}
      const statuses=new Set(['관심','지원 준비','전형 진행','결과 대기','불합격']);
      for(const raw of payload.data.applications||[]){if(!raw||typeof raw!=='object')continue;const job=ensureJob(raw.company,raw.role);if(!job)continue;if(w.applications.some(item=>item.jobId===job.id)){skippedDuplicates++;continue;}w.applications.unshift({id:uid(),jobId:job.id,status:statuses.has(raw.status)?raw.status:'관심',next:clean(raw.next,500),memo:clean(raw.memo,5000),createdAt:now(),updatedAt:now()});total++;}
    }
    if(payload.kind==='company-analysis')for(const raw of payload.data.analyses||[]){if(!raw||typeof raw!=='object'||!clean(raw.company))continue;const job=ensureJob(raw.company,raw.role);if(!job)continue;const list=(value,max=100)=>Array.isArray(value)?value.map(x=>clean(x,1000)).filter(Boolean).slice(0,max):[];job.companyAnalysis={overview:clean(raw.overview,20000),products:list(raw.products),industry:clean(raw.industry,500),culture:list(raw.culture),recentTopics:list(raw.recentTopics),roleResponsibilities:list(raw.roleResponsibilities),requirements:list(raw.requirements),preferred:list(raw.preferred),fitEvidence:list(raw.fitEvidence),gaps:list(raw.gaps),interviewTopics:list(raw.interviewTopics),sources:(Array.isArray(raw.sources)?raw.sources:[]).map(source=>({title:clean(source?.title,500),url:clean(source?.url,2000)})).filter(source=>source.title||source.url).slice(0,100),analyzedAt:now()};job.skills=[...new Set([...(job.skills||[]),...job.companyAnalysis.requirements,...job.companyAnalysis.preferred])].slice(0,100);total++;}
    if(payload.kind==='interviews')for(const raw of payload.data.interviews||[]){if(!raw||typeof raw!=='object'||!clean(raw.company))continue;const key=[raw.company,raw.role,raw.date,raw.type].map(x=>clean(x).toLowerCase()).join('|');if(w.interviews.some(item=>[item.company,item.role,item.date,item.type].map(x=>clean(x).toLowerCase()).join('|')===key)){skippedDuplicates++;continue;}w.interviews.push({id:uid(),company:clean(raw.company,200),role:clean(raw.role,200),date:clean(raw.date,50),type:clean(raw.type,100)||'기타',memo:clean(raw.memo,5000),prepared:Math.max(0,Math.min(100,Number(raw.prepared)||0)),createdAt:now()});total++;}
    if(payload.kind==='interviews')w.interviews.sort((a,b)=>a.date.localeCompare(b.date));
    saveWorkspace();return ok(res,{workspace:w,imported:{total,skippedDuplicates}});
  }
  if(method==='POST'&&route==='/api/v1/career-import'){
    if(payload?.format!=='folio-career-import'||payload?.version!==1)return fail(res,400,'Folio 커리어 가져오기 형식이 올바르지 않습니다.','INVALID_IMPORT_FORMAT');
    const listKeys=['educations','experiences','projects','certifications','languages','awards','activities','militaryServices'];
    if(payload.profile!==undefined&&(typeof payload.profile!=='object'||Array.isArray(payload.profile)))return fail(res,400,'profile 형식이 올바르지 않습니다.','INVALID_IMPORT_PROFILE');
    for(const key of [...listKeys,'careerFacts'])if(payload[key]!==undefined&&!Array.isArray(payload[key]))return fail(res,400,`${key}는 배열이어야 합니다.`,'INVALID_IMPORT_LIST');
    const cleanText=(value,max=10000)=>String(value??'').trim().slice(0,max);
    const profileKeys=['name','englishName','role','target','summary','email','phone','birthDate','location','address','github','portfolio','blog','linkedin'];
    if(w.careerBook&&!w.careerOrigin)career.remember(w,user);
    const incoming=Object.fromEntries(profileKeys.map(k=>[k,cleanText(payload.profile?.[k])]));
    let profileFields=0,profileItems=0,skippedDuplicates=0;
    for(const key of profileKeys){const value=incoming[key];if(value&&!w.profile[key]){w.profile[key]=value;profileFields++;}}
    const incomingSkills=Array.isArray(payload.profile?.skills)?payload.profile.skills.map(x=>cleanText(x,100)).filter(Boolean):[];
    if(incomingSkills.length&&!w.profile.skills)w.profile.skills=[];
    const knownSkills=new Set((w.profile.skills||[]).map(x=>String(x).toLowerCase()));
    for(const skill of incomingSkills)if(!knownSkills.has(skill.toLowerCase())){w.profile.skills.push(skill);knownSkills.add(skill.toLowerCase());profileFields++;}
    const identityKeys={educations:['school','major','startDate'],experiences:['company','position','startDate'],projects:['name','organization','startDate'],certifications:['name','issuer','acquiredDate'],languages:['name','level','score'],awards:['name','issuer','date'],activities:['name','organization','startDate'],militaryServices:['branch','role','startDate']};
    for(const key of listKeys){
      const target=Array.isArray(w.profile[key])?w.profile[key]:(w.profile[key]=[]);
      const identity=item=>identityKeys[key].map(field=>cleanText(item?.[field],200).toLowerCase()).join('|');
      const known=new Set(target.map(identity));
      for(const raw of payload[key]||[]){if(!raw||typeof raw!=='object'||Array.isArray(raw))continue;const item={};for(const [field,value] of Object.entries(raw))item[field]=Array.isArray(value)?value.map(x=>cleanText(x,100)).filter(Boolean):cleanText(value);const id=identity(item);if(!id.replaceAll('|',''))continue;if(known.has(id)){skippedDuplicates++;continue;}target.push(item);known.add(id);profileItems++;}
    }
    const source={id:uid(),name:`AI 채팅 가져오기 ${new Date().toISOString().slice(0,10)}`,type:'career-note',status:'review',createdAt:now()};
    const suppliedFacts=Array.isArray(payload.careerFacts)?payload.careerFacts.filter(x=>x&&typeof x==='object'&&!Array.isArray(x)):[];
    const candidates=suppliedFacts.length?suppliedFacts:career.profileFacts(payload);
    const knownFacts=new Set(w.careerFacts.filter(x=>x.status!=='excluded').map(x=>`${x.category}|${String(x.title).trim().toLowerCase()}|${String(x.organization).trim().toLowerCase()}|${String(x.period).trim().toLowerCase()}`));
    const facts=[];
    for(const raw of candidates){const fact=normalizeCareerFact(raw,source.id);if(!fact.title.trim())continue;const key=`${fact.category}|${fact.title.toLowerCase()}|${fact.organization.toLowerCase()}|${fact.period.toLowerCase()}`;if(knownFacts.has(key)){skippedDuplicates++;continue;}knownFacts.add(key);facts.push(fact);}
    // Retain the original generated facts for older clients without asking twice.
    if(!suppliedFacts.length)for(const fact of facts)fact.fromProfile=true;
    if(facts.length){w.careerSources.unshift(source);w.careerFacts.unshift(...facts);}
    if(w.careerBook){
      career.importChanges(w,user,incoming);
      w.careerRevision=uid();
    }
    const represented=career.represented(w);
    saveWorkspace();return ok(res,{workspace:w,imported:{profileFields,profileItems,facts:facts.filter(f=>!represented.has(f.id)).length,skippedDuplicates}});
  }
  if(method==='POST'&&route==='/api/v1/workspace/reset'){
    saveUser(user,{botToken:undefined,aiKeys:undefined,workspace:defaultWorkspace(user.name,user.email)});
    removeUserUploads(user.id);
    return ok(res,user.workspace);
  }
  if(method==='DELETE'&&route==='/api/v1/account'){
    const sessions={...db.sessions},users={...db.users};
    for(const [id,session] of Object.entries(sessions))if(session.userId===user.id)delete sessions[id];
    delete users[user.id];
    saveDb({...db,users,sessions});
    removeUserUploads(user.id);
    res.writeHead(204,{'Set-Cookie':sessionCookie('',0)});return res.end();
  }
  if(method==='PUT'&&route==='/api/v1/preferences'){
    if (!['off','junior'].includes(payload?.scoring) || !['simple','korean'].includes(payload?.stages)) {
      return fail(res,400,'지원 양식을 확인하세요.','INVALID_PREFERENCES');
    }
    w.preferences={scoring:payload.scoring,stages:payload.stages};
    saveWorkspace();
    return ok(res,w.preferences);
  }
  if(w.careerBook&&((method==='PUT'&&route==='/api/v1/profile')||(method==='POST'&&route==='/api/v1/career-stories')||
    (method==='POST'&&route==='/api/v1/career-facts'&&payload.status==='verified')||
    (['PATCH','DELETE'].includes(method)&&route.startsWith('/api/v1/career-facts/')))){
    return fail(res,409,'내 정보 화면이 바뀌었습니다. 쓰던 글을 먼저 복사한 뒤 새로고침해 주세요.','CAREER_UPDATED');
  }
  if(method==='PUT'&&route==='/api/v1/profile'){w.profile={...w.profile,...payload};saveWorkspace();return ok(res,w.profile);}
  if(method==='POST'&&route==='/api/v1/career-stories'){const item={...payload,id:uid(),createdAt:now()};w.stories.unshift(item);saveWorkspace();return ok(res,item,201);}
  if(method==='POST'&&route==='/api/v1/career-sources'){
    if(!payload.name)return fail(res,400,'원본 이름을 입력하세요.','INVALID_SOURCE');
    if(payload.attachmentId&&!(w.attachments||[]).some(x=>x.id===payload.attachmentId))return fail(res,404,'연결할 파일을 찾을 수 없습니다.','NOT_FOUND');
    const rawText=String(payload.rawText||'');
    if(rawText.length>150_000)return fail(res,400,'텍스트는 150,000자까지 저장할 수 있습니다. 나누어 등록해 주세요.','SOURCE_TOO_LONG');
    const item={id:uid(),name:String(payload.name).slice(0,200),type:['resume','portfolio','career-note'].includes(payload.type)?payload.type:'resume',attachmentId:payload.attachmentId||undefined,rawText:rawText||undefined,status:'ready',createdAt:now()};
    w.careerSources.unshift(item);saveWorkspace();return ok(res,item,201);
  }
  const sourceMatch=route.match(/^\/api\/v1\/career-sources\/([^/]+)$/);
  if(sourceMatch&&method==='DELETE'){
    const index=w.careerSources.findIndex(x=>x.id===sourceMatch[1]);if(index<0)return fail(res,404,'원본을 찾을 수 없습니다.','NOT_FOUND');
    const [source]=w.careerSources.splice(index,1);
    for(const row of [...w.careerFacts,...(w.careerBook?.entries||[])]){
      if(Array.isArray(row.sourceIds))row.sourceIds=row.sourceIds.filter(id=>id!==source.id);
    }
    const shared=w.careerSources.some(s=>s.attachmentId===source.attachmentId);
    const fileIndex=source.attachmentId&&!shared ? (w.attachments||[]).findIndex(x=>x.id===source.attachmentId) : -1;
    const [file]=fileIndex>=0 ? w.attachments.splice(fileIndex,1) : [];
    saveWorkspace();
    if(file)persist(()=>fs.rmSync(path.join(DATA_DIR,'uploads',user.id,file.storageName),{force:true}));
    res.writeHead(204);return res.end();
  }
  if(method==='POST'&&route==='/api/v1/career-facts'){
    const item=normalizeCareerFact(payload,'');item.sourceIds=Array.isArray(payload.sourceIds)?payload.sourceIds.filter(id=>w.careerSources.some(source=>source.id===id)):[];item.status=['review','verified','excluded'].includes(payload.status)?payload.status:'review';item.sensitive=Boolean(payload.sensitive);w.careerFacts.unshift(item);saveWorkspace();return ok(res,item,201);
  }
  let factMatch=route.match(/^\/api\/v1\/career-facts\/([^/]+)$/);
  if(factMatch&&method==='PATCH'){
    const item=w.careerFacts.find(x=>x.id===factMatch[1]);if(!item)return fail(res,404,'커리어 정보를 찾을 수 없습니다.','NOT_FOUND');
    if(payload.category!==undefined&&careerCategories.has(payload.category))item.category=payload.category;
    for(const key of ['title','organization','period','description','achievements'])if(payload[key]!==undefined)item[key]=String(payload[key]).slice(0,key==='description'?10000:5000);
    if(payload.skills!==undefined)item.skills=(Array.isArray(payload.skills)?payload.skills:[]).map(String).map(x=>x.trim()).filter(Boolean).slice(0,30);
    if(payload.sourceIds!==undefined)item.sourceIds=(Array.isArray(payload.sourceIds)?payload.sourceIds:[]).filter(id=>w.careerSources.some(source=>source.id===id));
    if(payload.status!==undefined&&['review','verified','excluded'].includes(payload.status))item.status=payload.status;
    if(payload.sensitive!==undefined)item.sensitive=Boolean(payload.sensitive);
    item.updatedAt=now();saveWorkspace(item);return ok(res,item);
  }
  if(factMatch&&method==='DELETE'){const before=w.careerFacts.length;w.careerFacts=w.careerFacts.filter(x=>x.id!==factMatch[1]);if(before===w.careerFacts.length)return fail(res,404,'커리어 정보를 찾을 수 없습니다.','NOT_FOUND');saveWorkspace();res.writeHead(204);return res.end();}
  const deletion = route.match(/^\/api\/v1\/jobs\/([^/]+)(\/deletion)?$/);
  if (deletion && (deletion[2] ? reading : method === 'DELETE')) {
    if (req.headers.origin && req.headers.origin !== origin(req)) return fail(res,403,'유효하지 않은 요청 출처입니다.','INVALID_ORIGIN');
    const job = w.jobs.find(j => j.id === deletion[1]);
    if (!job) return fail(res,404,'공고를 찾을 수 없습니다.','NOT_FOUND');
    if (w.jobs.filter(j => j.id === job.id).length > 1) return fail(res,409,'공고 ID가 중복되어 삭제하지 않았습니다.','AMBIGUOUS_JOB');
    const active = (w.applications || []).filter(a => a.jobId === job.id);
    const archived = w.archivedApplications.filter(a => a.jobId === job.id);
    if (active.some(a => a.status !== '관심' || a.appliedAt || a.documentResult)) {
      return fail(res,409,'진행 중이거나 접수 기록이 있는 지원이 있습니다. 지원 관리에서 해당 지원을 수정해 먼저 ‘보관함으로 이동’을 눌러 주세요.','ACTIVE_APPLICATION');
    }
    // A file may be shared. Without a separate file list, removing its last link can make it inaccessible.
    const hasFiles = item => item.attachmentIds?.length || item.attachmentId || item.coverImage;
    const pageHasFiles = page => hasFiles(page) || page.children?.some(pageHasFiles);
    if (job.pages?.some(pageHasFiles) || job.coverImage || [...active,...archived].some(hasFiles)) {
      return fail(res,409,'이전 메모나 지원에 첨부된 자료가 있어 공고를 삭제할 수 없습니다. 자료를 보호하기 위해 그대로 두었습니다.','LINKED_FILES');
    }
    if (hasFiles(job)) return fail(res,409,'첨부 파일이 있습니다. 공고 상세에서 필요한 파일을 먼저 내려받고 연결을 해제해 주세요.','LINKED_FILES');

    // Match stored IDs only. The display fallback by company and role can match a different vacancy.
    const postings = discoveryState.items.filter(p => p.savedJobId === job.id || (job.discoveryPostingId && p.id === job.discoveryPostingId));
    if (postings.some(p => (p.savedJobId && p.savedJobId !== job.id) ||
        w.jobs.some(j => j.id !== job.id && j.discoveryPostingId === p.id))) {
      return fail(res,409,'같은 추천에 여러 공고가 연결되어 삭제하지 않았습니다. 추천 공고의 연결을 확인해 주세요.','SHARED_POSTING');
    }
    const applicationIds = new Set([...active,...archived].map(a => a.id));
    const linked = row => row.jobId === job.id || (row.applicationId && applicationIds.has(row.applicationId));
    const docs = (w.docs || []).filter(linked);
    const interviews = (w.interviews || []).filter(linked);
    const version = crypto.createHash('sha256').update(JSON.stringify([job,active,archived,postings,docs,interviews])).digest('hex');
    if (reading) return ok(res,{version,company:job.company,role:job.role,interests:active.length,archived:archived.length,
      postings:postings.length,documents:docs.length,notes:Boolean(job.pages?.length || job.pageContent || job.pageHtml),analysis:Boolean(job.companyAnalysis)});
    if (payload.version !== version) return fail(res,409,'공고나 연결 기록이 바뀌었습니다. 창을 닫고 삭제 내용을 다시 확인해 주세요.','JOB_CHANGED');

    for (const row of [...docs,...interviews]) {
      if (row.jobId === job.id) delete row.jobId;
      if (applicationIds.has(row.applicationId)) delete row.applicationId;
    }
    for (const posting of postings) discovery.deletePosting(discoveryState,posting);
    w.jobs = w.jobs.filter(j => j !== job);
    if (active.length) w.applications = w.applications.filter(a => a.jobId !== job.id);
    w.archivedApplications = w.archivedApplications.filter(a => a.jobId !== job.id);
    career.retire(w,applicationIds);
    saveWorkspace();
    res.writeHead(204); return res.end();
  }

  if (jobWrite) {
    let item;
    if (method === 'POST') {
      if (req.viaKey) {
        const matches = matchingJobs(w.jobs,payload);
        if (matches.length > 1) return fail(res,409,'같은 조건의 공고가 여러 개입니다. 공고 ID를 지정해 주세요.','AMBIGUOUS_JOB');
        item = matches[0];
        if (item) preserveJobFields(item,payload);
      }
      if (!item) {
        const defaults = req.viaKey ? {url:'',description:'',skills:[]} : {};
        item = {...defaults,...payload,id:uid(),alwaysOpen:Boolean(payload.alwaysOpen),
          deadline:payload.alwaysOpen ? '' : String(payload.deadline || ''),createdAt:now()};
        w.jobs.unshift(item);
        saveWorkspace();
        return ok(res,item,201);
      }
    } else {
      const id = route.split('/').at(-1);
      item = w.jobs.find(job => job.id === id);
      if (!item) return fail(res,404,'공고를 찾을 수 없습니다.','NOT_FOUND');
    }
    for (const key of ['company','role','location','deadline','alwaysOpen','url','notionUrl','description','skills','companyAnalysis','coverImage','attachmentIds']) {
      if (payload[key] !== undefined) item[key] = payload[key];
    }
    if (item.alwaysOpen) item.deadline = '';
    item.updatedAt = now();
    saveWorkspace(item);
    return ok(res,item);
  }
  if (createApplication) {
    if (payload.jobId && !w.jobs.some(job => job.id === payload.jobId)) return fail(res,404,'공고가 삭제되었습니다. 목록을 새로고침해 주세요.','NOT_FOUND');
    const same=(a,b)=>String(a||'').trim().replace(/\s+/g,' ').toLocaleLowerCase()===String(b||'').trim().replace(/\s+/g,' ').toLocaleLowerCase(),score=(value,min,max)=>Math.min(max,Math.max(min,Number(value)||0));let job=w.jobs.find(j=>j.id===payload.jobId)||w.jobs.find(j=>same(j.company,payload.company)&&same(j.role,payload.role));if(!job){job={id:uid(),company:String(payload.company||'').trim(),role:String(payload.role||'').trim(),location:payload.location||'',deadline:payload.alwaysOpen?'':payload.deadline||'',alwaysOpen:Boolean(payload.alwaysOpen),url:payload.url||'',notionUrl:payload.notionUrl||'',description:'',skills:[]};w.jobs.unshift(job)}else for(const key of ['location','deadline','alwaysOpen','url','notionUrl'])if(payload[key]!==undefined)job[key]=payload[key];if(job.alwaysOpen)job.deadline='';const item={id:uid(),jobId:job.id,status:payload.status||'관심',considering:Boolean(payload.considering),careerGrade:['S','A','B','C','D'].includes(payload.careerGrade)?payload.careerGrade:undefined,expectedGrade:['S','A','B','C','D'].includes(payload.expectedGrade)?payload.expectedGrade:undefined,careerLevel:Math.round(score(payload.careerLevel,0,5)),compensationLevel:Math.round(score(payload.compensationLevel,0,5)),passLevel:Math.round(score(payload.passLevel,0,5)),workLevel:Math.round(score(payload.workLevel,0,5)),applicationFitScore:score(payload.applicationFitScore,0,25),compensationScore:score(payload.compensationScore,0,15),companyScore:score(payload.companyScore,0,5),locationScore:score(payload.locationScore,0,10),processScore:score(payload.processScore,0,10),priorityAdjustment:score(payload.priorityAdjustment,-10,10),appliedAt:payload.appliedAt||'',nextProcess:payload.nextProcess||payload.next||'',nextDate:payload.nextDate||'',processSteps:Array.isArray(payload.processSteps)?payload.processSteps:[],next:payload.nextProcess||payload.next||'',memo:payload.memo||'',rejectionReason:String(payload.rejectionReason||''),createdAt:now()};
    if (payload.documentResult !== undefined) item.documentResult = ['합격','불합격'].includes(payload.documentResult) ? payload.documentResult : '';
    // Only a new, minimal browser request gets the starter form. Explicit stages and MCP have their own defaults.
    if (!req.viaKey && !payload.status && !item.processSteps.length && !item.nextProcess && !item.nextDate) {
      const date = job.alwaysOpen ? '' : job.deadline || '';
      item.next = item.nextProcess = '서류 마감';
      item.nextDate = date;
      item.processSteps = [{id:uid(), name:item.next, date, dateTbd:!date, status:'예정'}];
    }
    w.applications.unshift(item);saveWorkspace();return ok(res,item,201);
  }
  if(method==='POST'&&route==='/api/v1/interviews'){const item={...payload,id:uid(),createdAt:now()};w.interviews.push(item);w.interviews.sort((a,b)=>a.date.localeCompare(b.date));saveWorkspace();return ok(res,item,201);}
  let interviewMatch=route.match(/^\/api\/v1\/interviews\/([^/]+)$/);
  if(interviewMatch&&method==='PATCH'){const item=w.interviews.find(x=>x.id===interviewMatch[1]);if(!item)return fail(res,404,'면접 일정을 찾을 수 없습니다.','NOT_FOUND');Object.assign(item,payload,{updatedAt:now()});w.interviews.sort((a,b)=>a.date.localeCompare(b.date));saveWorkspace(item);return ok(res,item);}
  if(interviewMatch&&method==='DELETE'){const before=w.interviews.length;w.interviews=w.interviews.filter(x=>x.id!==interviewMatch[1]);if(before===w.interviews.length)return fail(res,404,'면접 일정을 찾을 수 없습니다.','NOT_FOUND');saveWorkspace();res.writeHead(204);return res.end();}
  if(method==='POST'&&route==='/api/v1/files'){
    if(!payload.name||!payload.data)return fail(res,400,'파일 정보가 필요합니다.','INVALID_FILE');
    const allowedTypes=new Set(['application/pdf','image/png','image/jpeg','image/gif','image/webp','image/bmp','image/x-ms-bmp','image/x-bmp','image/dib']);
    if(!allowedTypes.has(payload.type))return fail(res,415,'PDF, PNG, JPG, GIF, WebP, BMP 파일만 업로드할 수 있습니다.','INVALID_FILE_TYPE');
    const raw=String(payload.data).replace(/^data:[^;]+;base64,/,'');let buffer=Buffer.from(raw,'base64');if(buffer.length>MAX_UPLOAD_BYTES)return fail(res,413,'파일은 100MB 이하여야 합니다.','FILE_TOO_LARGE');
    const dibHeaderSize=buffer.length>=4?buffer.readUInt32LE(0):0;
    if([12,40,52,56,108,124].includes(dibHeaderSize)&&buffer.subarray(0,2).toString()!=='BM'){
      const pixelOffset=14+dibHeaderSize,header=Buffer.alloc(14);header.write('BM');header.writeUInt32LE(buffer.length+14,2);header.writeUInt32LE(pixelOffset,10);buffer=Buffer.concat([header,buffer]);
    }
    const detectedType=buffer.subarray(0,5).toString()==='%PDF-'?'application/pdf':buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':buffer[0]===255&&buffer[1]===216?'image/jpeg':buffer.subarray(0,3).toString()==='GIF'?'image/gif':buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP'?'image/webp':buffer.subarray(0,2).toString()==='BM'?'image/bmp':'';
    if(!detectedType)return fail(res,415,'파일 내용이 올바르지 않습니다.','INVALID_FILE_CONTENT');
    if(buffer.length>MAX_UPLOAD_BYTES)return fail(res,413,'파일은 100MB 이하여야 합니다.','FILE_TOO_LARGE');
    const id=uid(),storageName=`${id}.bin`,dir=path.join(DATA_DIR,'uploads',user.id);
    const used=persist(()=>{
      fs.mkdirSync(dir,{recursive:true});
      return attachmentBytes(dir);
    });
    if(used+buffer.length>ATTACHMENT_LIMIT)return fail(res,413,'첨부 파일의 총용량 한도를 넘습니다. 더 작은 파일을 올리거나 불필요한 첨부를 삭제해 주세요.','ATTACHMENT_LIMIT');
    const item={id,name:String(payload.name).slice(0,200),type:detectedType,size:buffer.length,storageName,createdAt:now()};w.attachments=w.attachments||[];w.attachments.push(item);
    checkWorkspaceSize(user,w);
    const filePath=path.join(dir,storageName);
    try {
      persist(()=>fs.writeFileSync(filePath,buffer));
      saveUser(user,{workspace:w});
    } catch (error) {
      persist(()=>fs.rmSync(filePath,{force:true}));
      throw error;
    }
    return ok(res,item,201);
  }
  if(fileMatch&&method==='PATCH'){const item=(w.attachments||[]).find(x=>x.id===fileMatch[1]);if(!item)return fail(res,404,'파일을 찾을 수 없습니다.','NOT_FOUND');const name=String(payload.name||'').trim().slice(0,200);if(!name)return fail(res,400,'파일 이름을 입력해 주세요.','INVALID_FILE_NAME');item.name=name;item.updatedAt=now();saveWorkspace(item);return ok(res,item);}
  if(fileMatch&&method==='DELETE'){const index=(w.attachments||[]).findIndex(x=>x.id===fileMatch[1]);if(index<0)return fail(res,404,'파일을 찾을 수 없습니다.','NOT_FOUND');const [item]=w.attachments.splice(index,1);const filePath=path.join(DATA_DIR,'uploads',user.id,item.storageName);saveWorkspace();persist(()=>fs.rmSync(filePath,{force:true}));res.writeHead(204);return res.end();}
  // 요청 본문을 모두 받은 뒤 읽은 최신 지원과 비교합니다. 비교값은 저장하지 않습니다.
  const expectedUpdatedAt = url.searchParams.get('expectedUpdatedAt');
  const changedSinceRead = item => expectedUpdatedAt !== null && expectedUpdatedAt !== (item.updatedAt || '');
  const conflict = () => fail(res,409,'다른 화면에서 지원 기록이 바뀌었습니다.','APPLICATION_CHANGED');
  const advanceMatch=route.match(/^\/api\/v1\/applications\/([^/]+)\/advance$/);
  if(advanceMatch&&method==='POST'){
    const item=w.applications.find(x=>x.id===advanceMatch[1]);if(!item)return fail(res,404,'지원 기록을 찾을 수 없습니다.','NOT_FOUND');
    if (changedSinceRead(item)) return conflict();
    if(payload.result!==undefined&&!['합격','불합격'].includes(payload.result))return fail(res,400,'result는 합격 또는 불합격이어야 합니다.','INVALID_RESULT');
    const draft = structuredClone(item);
    completePastProcessSteps({applications:[draft]});
    // 다른 탭이나 경과한 일정 때문에 화면과 현재 단계가 달라졌으면 다음 단계까지 넘기지 않습니다.
    if (payload.expectedStepId !== undefined) {
      const steps = draft.processSteps || [];
      const current = steps.find(step => step.status === '진행 중') || steps.find(step => step.status === '예정');
      if (current?.id !== payload.expectedStepId) return fail(res,409,'현재 단계가 바뀌었습니다. 새로고침한 뒤 다음 전형을 확인하세요.','STEP_CHANGED');
    }
    const result=advanceApplication(draft,payload);if(!result)return fail(res,409,'넘길 전형 단계가 없습니다. 먼저 전형 단계를 등록해 주세요.','NO_PROCESS_STEP');
    Object.assign(item,draft);
    saveWorkspace();return ok(res,result);
  }
  const restoreMatch=route.match(/^\/api\/v1\/applications\/([^/]+)\/restore$/);
  if(restoreMatch&&method==='POST'){
    const index=w.archivedApplications.findIndex(x=>x.id===restoreMatch[1]);
    if(index<0)return fail(res,404,'보관된 지원 기록을 찾을 수 없습니다.','NOT_FOUND');
    const item=w.archivedApplications[index];
    if(w.applications.some(x=>x.jobId===item.jobId))return fail(res,409,'이미 지원 관리에 등록된 공고입니다.','CONFLICT');
    w.archivedApplications.splice(index,1);delete item.archivedAt;item.updatedAt=now();w.applications.unshift(item);saveWorkspace();return ok(res,item);
  }
  let match=route.match(/^\/api\/v1\/applications\/([^/]+)$/);
  if(match&&method==='PATCH'){const item=w.applications.find(x=>x.id===match[1]);if(!item)return fail(res,404,'지원 기록을 찾을 수 없습니다.','NOT_FOUND');
    if (changedSinceRead(item)) return conflict();
    if (Array.isArray(payload.processSteps)) {
      const stored = item.processSteps || [];
      const shown = applicationsForRead({applications:[item]})[0].processSteps || [];
      const byId = new Map(stored.map((step, index) => [step.id,index]));
      payload.processSteps = payload.processSteps.map((step, index) => {
        const position = step.id ? byId.get(step.id) : index;
        const previous = stored[position];
        if (!previous || previous.id !== step.id) return step;
        const view = shown[position];
        if (isDeepStrictEqual(step,view)) return previous;
        if (!req.viaKey) return step;
        // The MCP form only contains the step identity, name, date and status.
        if (step.name === view.name && step.date === (view.date || '') && step.status === view.status) return previous;
        const merged = {...previous,...step};
        if (step.date !== previous.date) {
          merged.dateTbd = !step.date;
          merged.timeTbd = false;
        } else if (!Object.hasOwn(previous,'dateTbd')) delete merged.dateTbd;
        return merged;
      });
    }
    for(const key of ['careerLevel','compensationLevel','passLevel','workLevel'])if(payload[key]!==undefined)payload[key]=Math.min(5,Math.max(0,Math.round(Number(payload[key])||0)));for(const [key,min,max] of [['applicationFitScore',0,25],['compensationScore',0,15],['companyScore',0,5],['locationScore',0,10],['processScore',0,10],['priorityAdjustment',-10,10]])if(payload[key]!==undefined)payload[key]=Math.min(max,Math.max(min,Number(payload[key])||0));for(const key of ['careerGrade','expectedGrade'])if(payload[key]!==undefined&&!['S','A','B','C','D'].includes(payload[key]))payload[key]=undefined;if(payload.documentResult!==undefined&&!['합격','불합격'].includes(payload.documentResult))payload.documentResult='';Object.assign(item,payload,{updatedAt:now()});const job=w.jobs.find(j=>j.id===item.jobId);if(job){for(const key of ['company','role','location','deadline','alwaysOpen','url','notionUrl'])if(payload[key]!==undefined)job[key]=payload[key];if(job.alwaysOpen)job.deadline='';}saveWorkspace(item);return ok(res,item);}
  if(match&&method==='DELETE'){const index=w.applications.findIndex(x=>x.id===match[1]);if(index<0)return fail(res,404,'지원 기록을 찾을 수 없습니다.','NOT_FOUND');const [item]=w.applications.splice(index,1);w.archivedApplications.unshift({...item,archivedAt:now()});career.retire(w,new Set([item.id]));saveWorkspace();res.writeHead(204);return res.end();}
  return fail(res,404,'API 경로를 찾을 수 없습니다.','NOT_FOUND');
}

async function staticFile(req,res,url) {
  const file=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if(file.split('/').some(part=>part.startsWith('.'))){res.writeHead(404);return res.end('Not found');}
  if(!fs.existsSync(PUBLIC_DIR)){res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8'});return res.end('Frontend build is not available. Run npm run build.');}
  let target=path.resolve(PUBLIC_DIR,file);
  if(target!==PUBLIC_DIR&&!target.startsWith(PUBLIC_DIR+path.sep)){res.writeHead(403);return res.end('Forbidden');}
  if(!fs.existsSync(target)||fs.statSync(target).isDirectory()){
    if(path.extname(file)||file.startsWith('.')){res.writeHead(404);return res.end('Not found');}
    target=path.join(PUBLIC_DIR,'index.html');
  }
  const data = await fs.promises.readFile(target).catch(() => null);
  if (!data) { res.writeHead(404); return res.end('Not found'); }
  const hashedAsset=target.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream','Cache-Control':IS_PROD?(hashedAsset?'public, max-age=31536000, immutable':'public, max-age=300'):'no-store'});
  res.end(data);
}

function requestUrl(req) {
  const host = req.headers.host;
  if (!host || !/^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/i.test(host) ||
      !req.url.startsWith('/') || /^\/[\\/]/.test(req.url)) throw new Error('INVALID_ADDRESS');
  const authority = new URL('http://' + host);
  if (!authority.hostname) throw new Error('INVALID_ADDRESS');
  const url = new URL(req.url,origin(req));
  if (decodeURIComponent(url.pathname).includes('\0')) throw new Error('INVALID_ADDRESS');
  return url;
}

async function handleRequest(req,res) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if(IS_PROD)res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');
  const url = requestUrl(req);
  if(url.pathname.startsWith('/api/v1/'))res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/api/v1/mcp')return mcpEndpoint(req,res);
  if(url.pathname.startsWith('/api/v1/'))return api(req,res,url);
  return staticFile(req,res,url);
}

const server=http.createServer((req,res)=>{
  req.on('error', () => res.destroy());
  res.on('error', () => res.destroy());
  handleRequest(req,res).catch(error => {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    if (error.code === 'SAVE_FAILED') return fail(res,500,'저장하지 못했습니다.','SAVE_FAILED');
    const large = error?.message === 'PAYLOAD_TOO_LARGE';
    const message = large ? '요청 용량이 너무 큽니다. 파일은 100MB 이하여야 합니다.' :
      error?.message === 'INVALID_JSON' ? 'JSON 형식이 올바르지 않습니다.' : '요청을 확인해 주세요.';
    fail(res,large ? 413 : 400,message,'SERVER_ERROR');
  });
});
pruneExpiredSessions();
const sessionCleanup=setInterval(()=>{
  try { pruneExpiredSessions(); }
  catch (error) { console.error('Session cleanup failed',error); }
},60*60_000);sessionCleanup.unref();
server.listen(PORT,IS_PROD && process.env.FOLIO_TEST !== '1' ? undefined : '127.0.0.1',()=>{
  if(IS_PROD && !allowedEmails.size) console.warn('FOLIO_ALLOWED_EMAILS is unset. All verified Google accounts can sign in.');
  console.log(`Folio is running at http://localhost:${PORT}`);
  if(IS_PROD&&!APP_ORIGIN)console.warn('APP_ORIGIN is recommended in production.');
  if(IS_PROD&&(!GOOGLE_CLIENT_ID||!GOOGLE_CLIENT_SECRET))console.warn('Google OAuth is not configured.');
});
function shutdown(signal){console.log(`${signal} received, shutting down.`);clearInterval(sessionCleanup);server.close(()=>{writeDb(db);process.exit(0)});setTimeout(()=>process.exit(1),10_000).unref();}
process.on('SIGTERM',()=>shutdown('SIGTERM'));
process.on('SIGINT',()=>shutdown('SIGINT'));
