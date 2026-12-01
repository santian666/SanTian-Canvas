'use strict';

const fs = require('fs');
const path = require('path');

const PLATFORM_PROFILES = {
  doubao: {
    defaultUrl: 'https://www.doubao.com/',
    host: 'www.doubao.com',
    domains: ['doubao.com', 'bytedance.com'],
    authKeys: ['sessionid', 'sid_tt', 'uid_tt', 'n_mvt', 'passport_auth_status', 'bd_sso']
  },
  dola: {
    defaultUrl: 'https://www.dola.com/',
    host: 'www.dola.com',
    domains: ['dola.com', 'ciciai.com', 'bytedance.com'],
    authKeys: ['sessionid', 'sid_tt', 'uid_tt', 'passport_auth_status', 'bd_sso', 'session']
  },
  gpt: {
    defaultUrl: 'https://chatgpt.com/',
    host: 'chatgpt.com',
    domains: ['chatgpt.com', 'openai.com'],
    authKeys: ['__secure-next-auth.session-token', 'next-auth.session-token', '__secure-authjs.session-token', '_puid']
  },
  muse: {
    defaultUrl: 'https://muse.ai/',
    host: 'muse.ai',
    domains: ['muse.ai', 'meta.com'],
    authKeys: ['c_user', 'xs', 'hatch_session', 'session', 'auth_token']
  }
};

const COOKIE_ATTR_NAMES = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly', 'priority', 'partitioned']);

function sanitizeAccountId(id) {
  return String(id || 'default').replace(/[^a-z0-9_-]/gi, '') || 'default';
}

function getPlatformProfile(provider) {
  const key = String(provider || '').toLowerCase();
  return PLATFORM_PROFILES[key] || null;
}

function domainMatches(cookieDomain, allowedDomains) {
  const d = String(cookieDomain || '').trim().replace(/^\.+/, '').toLowerCase();
  if (!d) return false;
  const list = Array.isArray(allowedDomains) ? allowedDomains : [allowedDomains];
  for (let i = 0; i < list.length; i++) {
    const dom = String(list[i] || '').trim().replace(/^\.+/, '').toLowerCase();
    if (!dom) continue;
    if (d === dom || d.endsWith('.' + dom)) return true;
  }
  return false;
}

function checkAuthCookies(cookies, provider) {
  const list = Array.isArray(cookies) ? cookies : [];
  const prov = String(provider || '').toLowerCase();
  const profile = getPlatformProfile(prov);
  const scoped = profile
    ? list.filter((c) => c && domainMatches(c.domain, profile.domains))
    : list;
  const authKeys = profile
    ? profile.authKeys
    : ['sessionid', 'sid_tt', 'uid_tt', 'session-token', 'hatch_session', 'auth_token'];
  const matched = [];
  for (let i = 0; i < scoped.length; i++) {
    const c = scoped[i];
    if (!c || !c.name || c.value == null || String(c.value) === '') continue;
    const lowerName = String(c.name).toLowerCase();
    if (authKeys.some((k) => lowerName === k || lowerName.indexOf(k) >= 0)) {
      if (matched.indexOf(c.name) < 0) matched.push(c.name);
    }
  }
  return {
    logged: matched.length > 0,
    count: scoped.length,
    matched,
    provider: prov
  };
}

function parseCookieHeader(rawText, defaultUrl) {
  const text = String(rawText || '').trim();
  if (!text) return [];
  let defaultHost = 'www.doubao.com';
  try { defaultHost = new URL(String(defaultUrl || 'https://www.doubao.com/')).hostname || defaultHost; } catch (e) { void e; }
  const out = [];
  const seen = new Set();
  const parts = text.replace(/^cookie\s*:\s*/i, '').split(/[;\r\n]+/);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].trim();
    if (!seg) continue;
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    const name = seg.slice(0, eq).trim();
    const value = seg.slice(eq + 1).trim();
    if (!name || COOKIE_ATTR_NAMES.has(name.toLowerCase())) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      value,
      domain: defaultHost,
      path: '/',
      secure: true,
      httpOnly: false,
      hostOnly: true
    });
  }
  return out;
}

function formatCookieHeader(cookies, targetHost) {
  const list = Array.isArray(cookies) ? cookies : [];
  const host = String(targetHost || '').trim().replace(/^\.+/, '').toLowerCase();
  const pairs = [];
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || !c.name) continue;
    if (host && c.domain && !domainMatches(c.domain, [host])) continue;
    if (seen.has(c.name)) continue;
    seen.add(c.name);
    pairs.push(c.name + '=' + String(c.value == null ? '' : c.value));
  }
  return pairs.join('; ');
}

function normalizeCookieForSet(raw, fallbackUrl) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim();
  if (!name) return null;
  const value = String(raw.value == null ? '' : raw.value);

  let fbHost = '';
  try { fbHost = new URL(String(fallbackUrl || 'https://www.doubao.com/')).hostname; } catch (e) { fbHost = ''; }
  const rawDomain = String(raw.domain || '').trim();
  const host = (rawDomain.replace(/^\.+/, '') || fbHost).toLowerCase();
  if (!host) return null;

  const isHostPrefix = /^__Host-/i.test(name);
  const isSecurePrefix = /^__Secure-/i.test(name);
  let sameSite = String(raw.sameSite || raw.samesite || 'unspecified').toLowerCase();
  if (sameSite === 'none' || sameSite === 'no_restriction') sameSite = 'no_restriction';
  else if (sameSite !== 'lax' && sameSite !== 'strict') sameSite = 'unspecified';

  const secure = Boolean(raw.secure) || isHostPrefix || isSecurePrefix || sameSite === 'no_restriction';
  const cookiePath = isHostPrefix ? '/' : (String(raw.path || '/').startsWith('/') ? String(raw.path || '/') : '/' + String(raw.path || ''));
  const url = (secure ? 'https://' : 'http://') + host + cookiePath;

  try { new URL(url); } catch (e) { return null; }

  const details = {
    url,
    name,
    value,
    path: cookiePath,
    secure,
    httpOnly: Boolean(raw.httpOnly),
    sameSite
  };

  if (!isHostPrefix && raw.hostOnly !== true && rawDomain) {
    details.domain = rawDomain;
  }

  const exp = Number(raw.expirationDate);
  const nowSec = Math.floor(Date.now() / 1000);
  if (Number.isFinite(exp) && exp > nowSec) {
    details.expirationDate = exp;
  }

  return details;
}

function serializeCookies(cookies) {
  if (!Array.isArray(cookies)) return [];
  const out = [];
  for (let i = 0; i < cookies.length; i++) {
    const c = cookies[i];
    if (!c || !c.name) continue;
    const item = {
      name: String(c.name),
      value: String(c.value == null ? '' : c.value),
      domain: String(c.domain || ''),
      path: String(c.path || '/'),
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      hostOnly: Boolean(c.hostOnly),
      sameSite: String(c.sameSite || 'unspecified'),
      session: Boolean(c.session)
    };
    if (Number.isFinite(Number(c.expirationDate)) && Number(c.expirationDate) > 0) {
      item.expirationDate = Number(c.expirationDate);
    }
    out.push(item);
  }
  return out;
}

function parseCookieInput(rawCookiesOrHeader, fallbackUrl) {
  if (Array.isArray(rawCookiesOrHeader)) return rawCookiesOrHeader;
  const text = String(rawCookiesOrHeader || '').trim();
  if (!text) return [];
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.cookies)) return parsed.cookies;
    } catch (e) { void e; }
  }
  return parseCookieHeader(text, fallbackUrl);
}

function createCookieVault(userDataDir, safeStorage, logFn) {
  const vaultDir = path.join(String(userDataDir || ''), 'cookie-vault');

  function log(msg) {
    if (typeof logFn === 'function') logFn(msg);
  }

  function fileFor(accountId) {
    return path.join(vaultDir, sanitizeAccountId(accountId) + '.json');
  }

  function encryptText(text) {
    try {
      if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
        return {
          encrypted: true,
          payload: 'enc:' + safeStorage.encryptString(String(text || '')).toString('base64')
        };
      }
    } catch (e) {
      log('COOKIE-VAULT-ENC-FAIL ' + String((e && e.message) || e));
    }
    return { encrypted: false, payload: String(text || '') };
  }

  function decryptText(payload) {
    const s = String(payload || '');
    if (!s.startsWith('enc:')) return s;
    try {
      if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'));
      }
    } catch (e) {
      log('COOKIE-VAULT-DEC-FAIL ' + String((e && e.message) || e));
    }
    return '';
  }

  function saveSnapshot(accountId, provider, cookies) {
    const clean = serializeCookies(cookies);
    fs.mkdirSync(vaultDir, { recursive: true });
    const enc = encryptText(JSON.stringify(clean));
    const record = {
      version: 1,
      accountId: sanitizeAccountId(accountId),
      provider: String(provider || ''),
      updatedAt: Date.now(),
      encrypted: enc.encrypted,
      payload: enc.payload
    };
    const dest = fileFor(accountId);
    const tmp = dest + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
    fs.renameSync(tmp, dest);
    return { ok: true, count: clean.length, encrypted: enc.encrypted };
  }

  function loadSnapshot(accountId) {
    const dest = fileFor(accountId);
    if (!fs.existsSync(dest)) return null;
    try {
      const rec = JSON.parse(fs.readFileSync(dest, 'utf8'));
      if (!rec || rec.payload == null) return null;
      const jsonText = typeof rec.payload === 'string' ? decryptText(rec.payload) : JSON.stringify(rec.payload);
      if (!jsonText) return null;
      const cookies = JSON.parse(jsonText);
      if (!Array.isArray(cookies)) return null;
      return {
        accountId: rec.accountId || sanitizeAccountId(accountId),
        provider: String(rec.provider || ''),
        updatedAt: Number(rec.updatedAt || 0),
        cookies: serializeCookies(cookies)
      };
    } catch (e) {
      log('COOKIE-VAULT-READ-FAIL ' + String((e && e.message) || e));
      return null;
    }
  }

  function deleteSnapshot(accountId) {
    const dest = fileFor(accountId);
    try {
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function exportAccountCookies(ses, provider) {
    if (!ses || !ses.cookies) return { cookies: [], cookieHeader: '', count: 0 };
    const raw = await ses.cookies.get({});
    const cookies = serializeCookies(raw);
    const profile = getPlatformProfile(provider);
    const cookieHeader = formatCookieHeader(cookies, profile ? profile.host : '');
    return {
      cookies,
      cookieHeader,
      count: cookies.length
    };
  }

  async function importAccountCookies(ses, rawCookiesOrHeader, defaultUrl, provider, accountId) {
    if (!ses || !ses.cookies) return { ok: false, applied: 0, skipped: 0, total: 0 };
    const profile = getPlatformProfile(provider);
    const fbUrl = String(defaultUrl || (profile && profile.defaultUrl) || 'https://www.doubao.com/');
    const list = parseCookieInput(rawCookiesOrHeader, fbUrl);
    let applied = 0;
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const details = normalizeCookieForSet(list[i], fbUrl);
      if (!details) { skipped++; continue; }
      try {
        await ses.cookies.set(details);
        applied++;
      } catch (e) {
        skipped++;
      }
    }
    try {
      if (typeof ses.cookies.flushStore === 'function') await ses.cookies.flushStore();
    } catch (e) { void e; }
    if (accountId && applied > 0) {
      try {
        const current = await ses.cookies.get({});
        saveSnapshot(accountId, provider, current);
      } catch (e) { void e; }
    }
    return { ok: true, applied, skipped, total: list.length };
  }

  async function flushAndSnapshot(ses, accountId, provider) {
    if (!ses || !ses.cookies) return { ok: false, count: 0 };
    try {
      if (typeof ses.cookies.flushStore === 'function') await ses.cookies.flushStore();
    } catch (e) { void e; }
    const current = await ses.cookies.get({});
    if (current.length > 0 && accountId) {
      saveSnapshot(accountId, provider, current);
    }
    return { ok: true, count: current.length };
  }

  async function restoreSnapshotIfEmpty(ses, accountId, provider) {
    if (!ses || !ses.cookies || !accountId) return { restored: false, reason: 'unavailable', count: 0 };
    const current = await ses.cookies.get({});
    const auth = checkAuthCookies(current, provider);
    if (auth.logged) return { restored: false, reason: 'already_logged', count: current.length };
    const snap = loadSnapshot(accountId);
    if (!snap || !snap.cookies || !snap.cookies.length) {
      return { restored: false, reason: 'empty', count: current.length };
    }
    const prov = String(provider || snap.provider || '');
    const res = await importAccountCookies(ses, snap.cookies, '', prov, '');
    return { restored: res.applied > 0, applied: res.applied, count: snap.cookies.length };
  }

  return {
    saveSnapshot,
    loadSnapshot,
    deleteSnapshot,
    exportAccountCookies,
    importAccountCookies,
    flushAndSnapshot,
    restoreSnapshotIfEmpty
  };
}

module.exports = {
  PLATFORM_PROFILES,
  sanitizeAccountId,
  getPlatformProfile,
  domainMatches,
  checkAuthCookies,
  parseCookieHeader,
  formatCookieHeader,
  normalizeCookieForSet,
  serializeCookies,
  parseCookieInput,
  createCookieVault
};
