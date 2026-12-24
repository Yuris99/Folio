// Offline responses for the child process launched by test-access.js.
const ok = data => Response.json(data);
globalThis.fetch = async (url, options = {}) => {
  const target = new URL(url);
  if (target.hostname === 'oauth2.googleapis.com') return ok({access_token:'fixture'});
  if (target.pathname.endsWith('/userinfo')) return ok(JSON.parse(process.env.TEST_IDENTITY));
  throw new Error('Unexpected external request in test');
};
