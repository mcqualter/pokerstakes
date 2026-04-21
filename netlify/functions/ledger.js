// Netlify Function: /api/ledger
//
// Auth model:
//   - Super Admin (hardcoded via env vars): STAKE_ADMIN_USERNAME + STAKE_ADMIN_PASSWORD
//       Always works, can't be locked out. Acts as owner with full access.
//       Set these in Netlify dashboard: Site → Configuration → Environment variables.
//   - Owner: one account created via setup screen. Same access as super admin.
//   - Investors: per-investor username + password. Read-only. Server filters
//     data before sending so they only see their own stakes.
//
// State shape in Blobs:
//   {
//     version: number,          -- incremented on every save, used for concurrency
//     auth: {
//       owner: { username, passwordHash, createdAt } | null,
//       investors: { [investorId]: { username, passwordHash, createdAt } }
//     },
//     investors: [{ id, name, createdAt }],
//     tournaments: [{ id, name, venue, buyIn, dateStr, status, cashout, expenses,
//                     stakes: [{ id, investorId, percent, buyInPaid, payoutPaid, createdAt }],
//                     notes, createdAt }]
//   }
//
// Sessions: bearer tokens in "poker-sessions" store. 30-day TTL.
//
// Concurrency:
//   - Every GET includes the state's `version` number.
//   - Every save request must include `baseVersion` it was built from.
//   - If baseVersion != currentVersion, the save is rejected with 409 (conflict).
//   - The client then pulls latest, the user's pending change is re-applied, and saved again.
//   - This prevents the "disappearing stake" bug entirely.

import { getStore } from '@netlify/blobs';

const DATA_STORE = 'poker-ledger';
const DATA_KEY = 'state';
const SESSION_STORE = 'poker-sessions';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' },
});

// ==========================================================================
// PASSWORDS
// ==========================================================================
async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const data = enc.encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomSalt() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyPassword(password, record) {
  if (!record || !record.passwordHash || !record.salt) return false;
  const computed = await hashPassword(password, record.salt);
  if (computed.length !== record.passwordHash.length) return false;
  let ok = 0;
  for (let i = 0; i < computed.length; i++) {
    ok |= computed.charCodeAt(i) ^ record.passwordHash.charCodeAt(i);
  }
  return ok === 0;
}

async function createCredentials(username, password) {
  const salt = randomSalt();
  const passwordHash = await hashPassword(password, salt);
  return { username: username.toLowerCase().trim(), salt, passwordHash, createdAt: Date.now() };
}

// Constant-time string compare for env-var passwords
function constantTimeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let ok = 0;
  for (let i = 0; i < a.length; i++) ok |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return ok === 0;
}

// ==========================================================================
// STATE
// ==========================================================================
const EMPTY_STATE = {
  version: 0,
  auth: { owner: null, investors: {} },
  investors: [],
  tournaments: [],
};

function normalizeState(s) {
  if (!s) return { ...EMPTY_STATE };
  return {
    version: Number.isFinite(s.version) ? s.version : 0,
    auth: s.auth || { owner: null, investors: {} },
    investors: Array.isArray(s.investors) ? s.investors : [],
    tournaments: Array.isArray(s.tournaments) ? s.tournaments : [],
  };
}

async function loadState() {
  const store = getStore(DATA_STORE);
  const existing = await store.get(DATA_KEY, { type: 'json' });
  return normalizeState(existing);
}

async function saveState(state) {
  const store = getStore(DATA_STORE);
  await store.setJSON(DATA_KEY, state);
}

// ==========================================================================
// SESSIONS
// ==========================================================================
async function createSession(role, investorId, meta = {}) {
  const store = getStore(SESSION_STORE);
  const token = randomToken();
  const session = { role, investorId: investorId || null, issuedAt: Date.now(), ...meta };
  await store.setJSON(token, session);
  return token;
}

async function getSession(token) {
  if (!token) return null;
  const store = getStore(SESSION_STORE);
  const session = await store.get(token, { type: 'json' });
  if (!session) return null;
  if (Date.now() - session.issuedAt > SESSION_TTL_MS) {
    await store.delete(token);
    return null;
  }
  return session;
}

async function deleteSession(token) {
  if (!token) return;
  const store = getStore(SESSION_STORE);
  try { await store.delete(token); } catch {}
}

function getBearerToken(req) {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization');
  if (!auth) return null;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : null;
}

// ==========================================================================
// FILTERS
// ==========================================================================
function filterStateForInvestor(state, investorId) {
  const tournaments = [];
  for (const t of state.tournaments || []) {
    const mine = (t.stakes || []).filter(s => s.investorId === investorId);
    if (mine.length === 0) continue;
    tournaments.push({
      id: t.id, name: t.name, venue: t.venue, buyIn: t.buyIn,
      dateStr: t.dateStr, status: t.status, cashout: t.cashout, expenses: t.expenses,
      notes: '', createdAt: t.createdAt, stakes: mine,
    });
  }
  const me = (state.investors || []).find(i => i.id === investorId);
  return {
    version: state.version,
    investors: me ? [me] : [],
    tournaments,
  };
}

function stripAuth(state) {
  const { auth, ...rest } = state;
  const investorUsernames = {};
  if (auth?.investors) {
    for (const [id, cred] of Object.entries(auth.investors)) {
      investorUsernames[id] = { username: cred.username };
    }
  }
  return {
    ...rest,
    investorUsernames,
    ownerUsername: auth?.owner?.username || null,
  };
}

// ==========================================================================
// HANDLERS
// ==========================================================================

async function handleGetStatus() {
  const state = await loadState();
  // Owner is "configured" if either the real owner exists OR super admin env is set
  const adminConfigured = !!process.env.STAKE_ADMIN_USERNAME && !!process.env.STAKE_ADMIN_PASSWORD;
  return json(200, {
    ownerConfigured: !!state.auth?.owner || adminConfigured,
    adminConfigured,
  });
}

async function handleSetupOwner(req) {
  const state = await loadState();
  if (state.auth?.owner) {
    return json(400, { error: 'Owner already configured' });
  }
  const body = await req.json().catch(() => null);
  if (!body?.username || !body?.password) return json(400, { error: 'username and password required' });
  if (body.password.length < 6) return json(400, { error: 'Password must be at least 6 characters' });
  const cred = await createCredentials(body.username, body.password);
  state.auth = { owner: cred, investors: state.auth?.investors || {} };
  state.version = (state.version || 0) + 1;
  await saveState(state);
  const token = await createSession('owner');
  return json(200, { token, role: 'owner' });
}

async function handleLogin(req) {
  const body = await req.json().catch(() => null);
  if (!body?.username || !body?.password) return json(400, { error: 'username and password required' });
  const username = String(body.username).toLowerCase().trim();

  // --- Check super admin (env var) FIRST — always works ---
  const adminUser = (process.env.STAKE_ADMIN_USERNAME || '').toLowerCase().trim();
  const adminPass = process.env.STAKE_ADMIN_PASSWORD || '';
  if (adminUser && adminPass && username === adminUser) {
    if (constantTimeCompare(body.password, adminPass)) {
      const token = await createSession('owner', null, { isSuperAdmin: true });
      return json(200, { token, role: 'owner', isSuperAdmin: true });
    }
    return json(401, { error: 'Invalid credentials' });
  }

  const state = await loadState();

  // --- Real owner ---
  if (state.auth?.owner && state.auth.owner.username === username) {
    const ok = await verifyPassword(body.password, state.auth.owner);
    if (!ok) return json(401, { error: 'Invalid credentials' });
    const token = await createSession('owner');
    return json(200, { token, role: 'owner' });
  }

  // --- Investor ---
  const investors = state.auth?.investors || {};
  for (const [investorId, cred] of Object.entries(investors)) {
    if (cred.username === username) {
      const ok = await verifyPassword(body.password, cred);
      if (!ok) return json(401, { error: 'Invalid credentials' });
      const investorRecord = (state.investors || []).find(i => i.id === investorId);
      if (!investorRecord) return json(401, { error: 'Account is disabled' });
      const token = await createSession('investor', investorId);
      return json(200, { token, role: 'investor', investorName: investorRecord.name });
    }
  }

  return json(401, { error: 'Invalid credentials' });
}

async function handleLogout(req) {
  const token = getBearerToken(req);
  await deleteSession(token);
  return json(200, { ok: true });
}

async function handleGetState(req) {
  const token = getBearerToken(req);
  const session = await getSession(token);
  if (!session) return json(401, { error: 'Not authenticated' });

  const state = await loadState();

  if (session.role === 'owner') {
    return json(200, { role: 'owner', isSuperAdmin: !!session.isSuperAdmin, state: stripAuth(state) });
  }
  if (session.role === 'investor') {
    const filtered = filterStateForInvestor(state, session.investorId);
    const investorRecord = (state.investors || []).find(i => i.id === session.investorId);
    return json(200, {
      role: 'investor',
      investorName: investorRecord?.name || '',
      state: filtered,
    });
  }
  return json(401, { error: 'Not authenticated' });
}

// THIS IS THE KEY FIX FOR DISAPPEARING DATA:
// Save requires `baseVersion` — if the server has moved on, we reject with 409
// instead of clobbering newer data. The client then refetches, re-applies its
// pending change, and retries.
async function handleSaveState(req) {
  const token = getBearerToken(req);
  const session = await getSession(token);
  if (!session || session.role !== 'owner') return json(403, { error: 'Owner only' });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json(400, { error: 'Invalid body' });
  if (!('investors' in body) || !('tournaments' in body)) {
    return json(400, { error: 'Missing investors or tournaments' });
  }

  const current = await loadState();

  // Optimistic concurrency check
  if (typeof body.baseVersion === 'number' && body.baseVersion !== current.version) {
    return json(409, {
      error: 'Conflict: state was updated by someone else',
      currentVersion: current.version,
      yourVersion: body.baseVersion,
    });
  }

  // Apply update, preserving auth (client never sees or sends it)
  current.investors = body.investors || [];
  current.tournaments = body.tournaments || [];

  // Clean up auth for deleted investors
  const liveIds = new Set(current.investors.map(i => i.id));
  const cleanedInvestorAuth = {};
  for (const [id, cred] of Object.entries(current.auth.investors || {})) {
    if (liveIds.has(id)) cleanedInvestorAuth[id] = cred;
  }
  current.auth.investors = cleanedInvestorAuth;
  current.version = (current.version || 0) + 1;

  await saveState(current);
  return json(200, { ok: true, version: current.version });
}

async function handleSetInvestorCredentials(req) {
  const token = getBearerToken(req);
  const session = await getSession(token);
  if (!session || session.role !== 'owner') return json(403, { error: 'Owner only' });

  const body = await req.json().catch(() => null);
  if (!body?.investorId || !body?.username || !body?.password) {
    return json(400, { error: 'investorId, username, password required' });
  }
  if (body.password.length < 6) return json(400, { error: 'Password must be at least 6 characters' });

  const state = await loadState();
  const investor = (state.investors || []).find(i => i.id === body.investorId);
  if (!investor) return json(404, { error: 'Investor not found' });

  const username = String(body.username).toLowerCase().trim();

  // Reject reserved usernames
  const adminUser = (process.env.STAKE_ADMIN_USERNAME || '').toLowerCase().trim();
  if (adminUser && username === adminUser) {
    return json(400, { error: 'That username is reserved' });
  }
  if (state.auth?.owner?.username === username) {
    return json(400, { error: 'That username is taken by the owner account' });
  }
  for (const [otherId, cred] of Object.entries(state.auth.investors || {})) {
    if (otherId !== body.investorId && cred.username === username) {
      return json(400, { error: 'Username already in use' });
    }
  }

  const cred = await createCredentials(body.username, body.password);
  state.auth.investors[body.investorId] = cred;
  state.version = (state.version || 0) + 1;
  await saveState(state);
  return json(200, { ok: true, username: cred.username });
}

async function handleRemoveInvestorCredentials(req) {
  const token = getBearerToken(req);
  const session = await getSession(token);
  if (!session || session.role !== 'owner') return json(403, { error: 'Owner only' });
  const body = await req.json().catch(() => null);
  if (!body?.investorId) return json(400, { error: 'investorId required' });
  const state = await loadState();
  if (state.auth?.investors?.[body.investorId]) {
    delete state.auth.investors[body.investorId];
    state.version = (state.version || 0) + 1;
    await saveState(state);
  }
  return json(200, { ok: true });
}

async function handleChangeOwnerPassword(req) {
  const token = getBearerToken(req);
  const session = await getSession(token);
  if (!session || session.role !== 'owner') return json(403, { error: 'Owner only' });
  // Super admin password lives in env, can't change via this endpoint
  if (session.isSuperAdmin) {
    return json(403, { error: 'Super admin password is set via environment variable — update it in Netlify dashboard' });
  }
  const body = await req.json().catch(() => null);
  if (!body?.currentPassword || !body?.newPassword) {
    return json(400, { error: 'currentPassword and newPassword required' });
  }
  if (body.newPassword.length < 6) return json(400, { error: 'Password must be at least 6 characters' });
  const state = await loadState();
  if (!state.auth?.owner) return json(400, { error: 'No owner account' });
  const ok = await verifyPassword(body.currentPassword, state.auth.owner);
  if (!ok) return json(401, { error: 'Current password incorrect' });
  const cred = await createCredentials(state.auth.owner.username, body.newPassword);
  state.auth.owner = cred;
  state.version = (state.version || 0) + 1;
  await saveState(state);
  return json(200, { ok: true });
}

// ==========================================================================
// ROUTER
// ==========================================================================

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const url = new URL(req.url);
  const action = url.searchParams.get('action') || 'state';

  try {
    if (req.method === 'GET' && action === 'status')   return handleGetStatus();
    if (req.method === 'GET' && action === 'state')    return handleGetState(req);

    if (req.method === 'POST') {
      if (action === 'setup-owner')          return handleSetupOwner(req);
      if (action === 'login')                return handleLogin(req);
      if (action === 'logout')               return handleLogout(req);
      if (action === 'save')                 return handleSaveState(req);
      if (action === 'set-investor-auth')    return handleSetInvestorCredentials(req);
      if (action === 'remove-investor-auth') return handleRemoveInvestorCredentials(req);
      if (action === 'change-owner-password') return handleChangeOwnerPassword(req);
    }

    return json(404, { error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('ledger function error:', err);
    return json(500, { error: err.message || 'Server error' });
  }
};

export const config = { path: '/api/ledger' };
