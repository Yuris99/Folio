const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');

function loadConfig(origin) {
  const env = { ...process.env, FOLIO_VERCEL_API_ORIGIN:origin };
  const command = fs.existsSync('vercel.json') ? "console.log(JSON.stringify(require('./vercel.json')))" :
    "import('./vercel.mjs').then(({config})=>console.log(JSON.stringify(config)))";
  return spawnSync(process.execPath,['-e',command],{cwd:__dirname,env,encoding:'utf8'});
}

test('Vercel은 지정한 HTTPS API만 사용',()=>{
  for(const origin of [undefined,'','http://api.example.org','https://user@api.example.org','https://api.example.org/path','https://api.example.org?x']) {
    const result=loadConfig(origin);
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/FOLIO_VERCEL_API_ORIGIN/);
  }
  const result=loadConfig('https://api.example.org/');
  assert.equal(result.status,0);
  const config=JSON.parse(result.stdout);
  assert.deepEqual(config.rewrites,[{source:'/api/v1/:path*',destination:'https://api.example.org/api/v1/:path*'}]);
  assert.equal(config.outputDirectory,'dist');
  assert.equal(config.buildCommand,'npm run build');
  assert.equal(fs.existsSync('vercel.json'),false);
});

test('Vercel 내장 글꼴 허용',()=>{
  const config=JSON.parse(loadConfig('https://api.example.org').stdout);
  const csp=config.headers[0].headers.find(h=>h.key==='Content-Security-Policy');
  assert.match(csp.value,/font-src 'self'/);
});
