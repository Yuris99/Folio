const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');

function loadConfig(origin) {
  const env = { ...process.env };
  if (origin === undefined) delete env.FOLIO_VERCEL_API_ORIGIN;
  else env.FOLIO_VERCEL_API_ORIGIN = origin;
  const command = "import('./vercel.mjs').then(({config})=>console.log(JSON.stringify(config)))";
  return spawnSync(process.execPath,['-e',command],{cwd:__dirname,env,encoding:'utf8'});
}

test('Vercel 설정 사전 검사에 출발 경로만 있는 규칙을 노출하지 않는다',()=>{
  // 빌드 전에는 동적 목적지가 빠진 인라인 객체도 검사하므로 규칙 전체를 함께 계산한다.
  const source=fs.readFileSync('vercel.mjs','utf8');
  assert.doesNotMatch(source,/["']?rewrites["']?\s*:\s*\[\s*\{/);
});

test('Vercel은 지정한 HTTPS API만 사용',()=>{
  for(const origin of [undefined,'','  ','http://api.example.org','https://user@api.example.org','https://api.example.org/path','https://api.example.org?x','https://api.example.org#x']) {
    const result=loadConfig(origin);
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/FOLIO_VERCEL_API_ORIGIN must be an HTTPS origin/);
  }
  const result=loadConfig('https://api.example.org/');
  assert.equal(result.status,0);
  const config=JSON.parse(result.stdout);
  assert.deepEqual(config.rewrites,[{source:'/api/v1/:path*',destination:'https://api.example.org/api/v1/:path*'}]);
  assert.equal(config.outputDirectory,'dist');
  assert.equal(config.buildCommand,'npm run build');
  assert.equal(config.cleanUrls,true);
  const other=JSON.parse(loadConfig('https://second.example.org:8443').stdout);
  assert.deepEqual(other.rewrites,[{source:'/api/v1/:path*',destination:'https://second.example.org:8443/api/v1/:path*'}]);
  assert.deepEqual(other.headers,config.headers);
  assert.equal(fs.existsSync('vercel.json'),false);
});

test('Vercel 내장 글꼴 허용',()=>{
  const config=JSON.parse(loadConfig('https://api.example.org').stdout);
  const csp=config.headers[0].headers.find(h=>h.key==='Content-Security-Policy');
  assert.match(csp.value,/font-src 'self'/);
});

test('잠금 파일의 개발 도구 패치 범위',()=>{
  const lock=require('./package-lock.json');
  for(const [name,minors] of [['vite',[8,2,5]],['source-map-js',[1,2,2]]]) {
    for(const [path,entry] of Object.entries(lock.packages)) {
      if(!path.endsWith('node_modules/'+name))continue;
      const [major,minor,patch]=entry.version.split('.').map(Number);
      if (major!==minors[0])continue;
      const affected=name==='vite' ? minor===minors[1] && patch<minors[2] :
        minor<minors[1] || (minor===minors[1] && patch<minors[2]);
      assert.ok(!affected,name+' '+entry.version);
    }
  }
});

test('신규 Compose는 허용 계정을 요구하고 기존 NAS는 호환 유지',()=>{
  assert.match(fs.readFileSync('compose.yaml','utf8'),/FOLIO_ALLOWED_EMAILS:\s*"?\$\{FOLIO_ALLOWED_EMAILS:\?/);
  assert.match(fs.readFileSync('compose.nas.yaml','utf8'),/\$\{FOLIO_ALLOWED_EMAILS:-\}/);
});

test('보안 제보 안내에서 GitHub 비공개 경로 안내',()=>{
  const policy=fs.readFileSync('SECURITY.md','utf8');
  assert.match(policy,/Report a vulnerability/);
  assert.match(policy,/https:\/\/docs\.github\.com\//);
});
