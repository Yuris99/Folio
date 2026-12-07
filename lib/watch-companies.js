// Watched companies: companies the user wants to hear about. Folio does not collect postings itself;
// a connected AI checks each company's careers page and adds new postings as recommendations, which are then
// matched back to the company here and flagged as new until the user opens the watch list.
const crypto = require('crypto');
const iso = () => new Date().toISOString();
const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const MAX_WATCH = 100;

// Company names compare without spaces, case, or legal-form marks: "(주)카카오", "카카오 주식회사" and "카카오" are the same.
const companyKey = value => clean(value, 300).toLocaleLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|co\.,?\s*ltd\.?|inc\.?|corp\.?/g, '').replace(/[\s.,·()\[\]-]+/g, '');
const textKey = value => clean(value, 1000).toLocaleLowerCase().replace(/\s+/g, '');
const list = (value, max = 10) => Array.isArray(value) ? [...new Set(value.map(item => clean(item, 60)).filter(Boolean))].slice(0, max) : [];

function safeLink(value) {
  if (!clean(value)) return '';
  try { const url = new URL(clean(value, 2000)); if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href; } catch {}
  throw new Error('INVALID_WATCH');
}

function ensureWatch(workspace) {
  workspace.watchCompanies = Array.isArray(workspace.watchCompanies) ? workspace.watchCompanies : [];
  if (typeof workspace.watchSeenAt !== 'string') workspace.watchSeenAt = '';
  return workspace.watchCompanies;
}

// Fields the user (or an AI asked by the user) may set. Partial for updates.
function watchFields(payload, partial) {
  const out = {};
  if (!partial || payload.name !== undefined) { out.name = clean(payload.name, 100); if (!out.name) throw new Error('INVALID_WATCH'); }
  if (!partial || payload.aliases !== undefined) out.aliases = list(payload.aliases);
  if (!partial || payload.roles !== undefined) out.roles = list(payload.roles, 20);
  if (!partial || payload.careersUrl !== undefined) out.careersUrl = safeLink(payload.careersUrl);
  if (!partial || payload.note !== undefined) out.note = clean(payload.note, 1000);
  return out;
}

function addWatch(items, payload) {
  const fields = watchFields(payload || {}, false);
  const existing = items.find(item => companyKey(item.name) === companyKey(fields.name));
  if (existing) return { item: existing, added: false };
  if (items.length >= MAX_WATCH) throw new Error('TOO_MANY_WATCH');
  const item = { id: crypto.randomUUID(), ...fields, createdAt: iso(), lastCheckedAt: '', lastCheckedBy: '', lastCheckNote: '' };
  items.unshift(item); return { item, added: true };
}

function updateWatch(items, item, payload) {
  const fields = watchFields(payload || {}, true);
  if (fields.name && items.some(other => other !== item && companyKey(other.name) === companyKey(fields.name))) throw new Error('DUPLICATE_WATCH');
  Object.assign(item, fields, { updatedAt: iso() }); return item;
}

// An AI reports that it looked at the company, even when nothing new was found.
function markChecked(item, payload) {
  Object.assign(item, { lastCheckedAt: iso(), lastCheckedBy: clean(payload?.by, 60), lastCheckNote: clean(payload?.note, 500) });
  return item;
}

function watchFor(workspace, posting) {
  const key = companyKey(posting.company);
  if (!key) return null;
  return (workspace.watchCompanies || []).find(item => [item.name, ...(item.aliases || [])].some(name => companyKey(name) === key)) || null;
}
// A posting alerts when the company is watched and, if role keywords are set, its title has one of them.
function watchMatch(workspace, posting) {
  const watch = watchFor(workspace, posting);
  if (!watch) return {};
  const roles = watch.roles || [];
  return { watchId: watch.id, watchAlert: !roles.length || roles.some(role => textKey(posting.title).includes(textKey(role))) };
}
const isPending = posting => !posting.decision && !posting.hidden;
function isNewWatchPosting(workspace, posting, seenAt = workspace.watchSeenAt) {
  return isPending(posting) && !posting.closed && watchMatch(workspace, posting).watchAlert === true && (!seenAt || String(posting.discoveredAt || '') > seenAt);
}

module.exports = { ensureWatch, addWatch, updateWatch, markChecked, watchMatch, isNewWatchPosting, companyKey, MAX_WATCH };
