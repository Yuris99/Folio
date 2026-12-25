// Offline responses for the child process launched by test-access.js.
const ok = data => Response.json(data);
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const mode = process.env.TEST_CALENDAR;
const marker = name => path.join(process.env.FOLIO_DATA_DIR, name);
let paused = false, nextId = 0;
if (mode === 'timeout') {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = ms => timeout(Math.min(ms, 250));
}
globalThis.fetch = async (url, options = {}) => {
  const target = new URL(url);
  if (mode) {
    const operation = target.hostname === 'oauth2.googleapis.com' ? 'token' : options.method;
    fs.appendFileSync(marker('operations'), operation+'\n');
    if (!paused && operation === (mode === 'timeout' || mode === 'fail' ? 'token' : mode)) {
      paused = true;
      fs.writeFileSync(marker('paused'), '');
      if (mode === 'timeout') await wait(2000, null, {signal:options.signal});
      else for (let i=0; i<500 && !fs.existsSync(marker('resume')); i++) await wait(10);
      if (mode === 'fail') throw new Error('fixture');
    }
  }
  if (target.hostname === 'oauth2.googleapis.com') return ok({
    access_token:'fixture',refresh_token:'fixture-refresh',scope:'https://www.googleapis.com/auth/calendar.events'
  });
  if (target.pathname.endsWith('/userinfo')) return ok(JSON.parse(process.env.TEST_IDENTITY));
  if (target.hostname === 'www.googleapis.com' && target.pathname.startsWith('/calendar/')) {
    return options.method === 'DELETE' ? new Response(null,{status:204}) : ok({id:'event'+(++nextId)});
  }
  throw new Error('Unexpected external request in test');
};
