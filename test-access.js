const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const crypto = require('node:crypto');

async function fixture(t, source, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-access-'));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, source);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname, env: { ...process.env, PORT: '48193', FOLIO_DATA_DIR: dir, FOLIO_TEST: '1',
      NODE_ENV: 'production', APP_ORIGIN: 'http://127.0.0.1:48193', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
      FOLIO_ALLOWED_EMAILS: '', FOLIO_DEV_AUTH_BYPASS: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ...env }
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ready = await Promise.race([exited.then(() => false), once(child.stdout, 'data').then(([buf]) => String(buf).includes('Folio is running'))]);
  return { file, ready, child };
}
const key = 'folio_' + crypto.randomBytes(32).toString('base64url');
const workspace = {
  jobs: ['one','two'].map(id => ({id,company:'모의',role:'기획',pages:[{id}]})),
  applications:[{id:'a',jobId:'two',processSteps:[{id:'step',name:'면접',status:'예정',date:'2000-01-01'}]}],
  docs:[{id:'doc'}],tasks:[{id:'task'}],consultations:[{id:'c'}],vaultNotes:[{id:'m'}],
  careerSources:[], careerFacts:[], careerVaultVersion:1
};
function database(providerId = 'google-id') {
  return JSON.stringify({users:{u:{id:'u',providerId,email:'tester@example.org',workspace,
    aiKeys:[{id:'fake',hash:crypto.createHash('sha256').update(key).digest('hex')}]}},
    sessions:{sid:{userId:'u',expiresAt:'2099-01-01'}}});
}
const cookie = { Cookie: 'folio_session=sid' };
const bearer = { Authorization: 'Bearer ' + key };
const request = (route, headers = cookie, method = 'GET') =>
  fetch('http://127.0.0.1:48193/api/v1/' + route, {method, headers, redirect:'manual'});

for (const source of ['{', '{}', '{"users":[],"sessions":{}}']) {
  test('손상된 저장소로 시작하지 않음 ' + source.length, async t => {
    const {file,ready,child} = await fixture(t,source);
    assert.equal(ready,false);
    assert.notEqual(child.exitCode,0);
    assert.equal(fs.readFileSync(file,'utf8'),source);
  });
}

test('운영 허용 목록은 기존 세션과 MCP에도 적용', async t => {
  assert.ok((await fixture(t,database(),{FOLIO_ALLOWED_EMAILS:'other@example.org'})).ready);
  assert.equal((await request('bootstrap')).status,401);
  assert.ok([401,403].includes((await request('mcp',bearer,'POST')).status));
});
test('운영 데모 세션과 데모 키는 차단', async t => {
  assert.ok((await fixture(t,database('local-google-demo'))).ready);
  assert.equal((await request('bootstrap')).status,401);
  assert.ok([401,403].includes((await request('mcp',bearer,'POST')).status));
});
test('프록시 뒤의 개발 데모 로그인 차단', async t => {
  assert.ok((await fixture(t,database(),{NODE_ENV:'development'})).ready);
  assert.equal((await request('auth/google',{'X-Forwarded-For':'192.0.2.1'})).status,403);
});
test('일치하는 허용 계정과 보존된 기록', async t => {
  assert.ok((await fixture(t,database(),{FOLIO_ALLOWED_EMAILS:'other@example.org, TESTER@EXAMPLE.ORG'})).ready);
  assert.equal((await request('bootstrap')).status,200);
  const {data} = await (await request('account/export')).json();
  for (const k of Object.keys(workspace)) assert.deepEqual(data.workspace[k],workspace[k],k);
});
test('허용 목록 미설정 운영 호환과 키의 관리 권한 차단', async t => {
  assert.ok((await fixture(t,database())).ready);
  assert.equal((await request('bootstrap')).status,200);
  for(const [route,method] of [['account/export','GET'],['calendar/sync','POST'],['ai-keys','POST'],['profile','PUT'],['applications/a','DELETE'],['files/f','DELETE'],['discovery/postings/a','DELETE'],['watch-companies/b','DELETE'],['interviews/c','DELETE'],['career-facts/d','DELETE']]) {
    assert.equal((await request(route,bearer,method)).status,403,route);
  }
});
