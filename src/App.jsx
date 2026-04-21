import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Users, Plus, X, Trash2, AlertCircle, Check, TrendingUp, TrendingDown,
  ChevronDown, Edit3, Calendar, MapPin, Trophy, CheckCircle2, Circle,
  Wallet, ArrowUpRight, ArrowDownRight, Loader2, Key, LogOut, Lock, Eye, EyeOff,
  ShieldCheck,
} from 'lucide-react';

// ======================================================
// STAKE — Personal Poker Staking Ledger (with auth)
// ======================================================

const PALETTE = {
  bg:          '#0a0a0a',
  surface:     '#111111',
  surface2:    '#161616',
  surfaceDeep: '#060606',
  border:      '#242424',
  borderDim:   '#1a1a1a',
  text:        '#f5f5f4',
  textDim:     '#d6d3d1',
  textSubtle:  '#a8a29e',
  textMuted:   '#78716c',
  felt:        '#046307',
  feltLight:   '#0a8a3a',
  gold:        '#d4af37',
  goldLight:   '#f4cf5e',
  red:         '#b91c1c',
  redLight:    '#ef4444',
  win:         '#22c55e',
  loss:        '#ef4444',
  pending:     '#f59e0b',
};

const STATUSES = {
  open:   { label: 'OPEN',    color: '#60a5fa' },
  cashed: { label: 'CASHED',  color: PALETTE.win },
  busted: { label: 'BUSTED',  color: PALETTE.loss },
};

const TOKEN_KEY = 'stake:token';
const CACHE_KEY = 'stake:cache';

// ======================================================
// UTILS
// ======================================================
function uid(prefix = 'x') {
  return prefix + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function formatDateDMY(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y.slice(-2)}`;
}
function formatMoney(n, opts = {}) {
  const { sign = false, decimals = 0 } = opts;
  if (n == null || !isFinite(n)) return '—';
  const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const prefix = sign ? (n > 0 ? '+' : n < 0 ? '−' : '') : (n < 0 ? '−' : '');
  return `${prefix}$${abs}`;
}
function parseMoney(str) {
  if (str == null || str === '') return null;
  const cleaned = String(str).replace(/[^\d.-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const n = parseFloat(cleaned);
  return isFinite(n) ? n : null;
}
function parsePercent(str) {
  if (str == null || str === '') return null;
  const cleaned = String(str).replace(/[^\d.]/g, '');
  if (cleaned === '') return null;
  const n = parseFloat(cleaned);
  if (!isFinite(n) || n < 0 || n > 100) return null;
  return n;
}

// ======================================================
// API
// ======================================================
const API_URL = '/api/ledger';

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function apiCheckStatus() {
  const res = await fetch(`${API_URL}?action=status`);
  if (!res.ok) throw new Error('status failed');
  return await res.json();
}

async function apiSetupOwner(username, password) {
  const res = await fetch(`${API_URL}?action=setup-owner`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Setup failed');
  return data;
}

async function apiLogin(username, password) {
  const res = await fetch(`${API_URL}?action=login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Login failed');
  return data;
}

async function apiLogout(token) {
  try {
    await fetch(`${API_URL}?action=logout`, { method: 'POST', headers: authHeaders(token) });
  } catch {}
}

async function apiGetState(token) {
  const res = await fetch(`${API_URL}?action=state`, { headers: authHeaders(token) });
  if (res.status === 401) { throw new Error('unauthorized'); }
  if (!res.ok) throw new Error('state failed');
  return await res.json();
}

async function apiSave(token, state, baseVersion) {
  const res = await fetch(`${API_URL}?action=save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({
      investors: state.investors,
      tournaments: state.tournaments,
      baseVersion,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409) {
    const err = new Error('conflict');
    err.conflict = true;
    err.currentVersion = data.currentVersion;
    throw err;
  }
  if (!res.ok) throw new Error(data.error || 'Save failed');
  return data;
}

async function apiSetInvestorAuth(token, investorId, username, password) {
  const res = await fetch(`${API_URL}?action=set-investor-auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ investorId, username, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to set credentials');
  return data;
}

async function apiRemoveInvestorAuth(token, investorId) {
  const res = await fetch(`${API_URL}?action=remove-investor-auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ investorId }),
  });
  if (!res.ok) throw new Error('Failed');
  return await res.json();
}

async function apiChangeOwnerPassword(token, currentPassword, newPassword) {
  const res = await fetch(`${API_URL}?action=change-owner-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed');
  return data;
}

function cacheSave(s) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(s)); } catch {} }
function cacheLoad() { try { const v = localStorage.getItem(CACHE_KEY); return v ? JSON.parse(v) : null; } catch { return null; } }
function tokenSave(t) { try { localStorage.setItem(TOKEN_KEY, t); } catch {} }
function tokenLoad() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
function tokenClear() { try { localStorage.removeItem(TOKEN_KEY); } catch {} }

// ======================================================
// COMPUTED
// ======================================================
function computeTournament(t) {
  const buyIn = Number(t.buyIn) || 0;
  const expenses = Number(t.expenses) || 0;
  const cashout = t.status === 'cashed' ? (Number(t.cashout) || 0) : 0;
  const stakes = t.stakes || [];
  const percentSold = stakes.reduce((s, st) => s + (Number(st.percent) || 0), 0);
  const stakeLines = stakes.map(st => {
    const pct = Number(st.percent) || 0;
    const buyInShare = buyIn * pct / 100;
    const grossPayout = t.status === 'cashed' ? cashout * pct / 100 : 0;
    const netPayout = st.buyInPaid ? grossPayout : grossPayout - buyInShare;
    return { ...st, percent: pct, buyInShare, grossPayout, netPayout };
  });
  const mySharePercent = Math.max(0, 100 - percentSold);
  const myShareCashout = cashout * mySharePercent / 100;
  const myBuyInCost = buyIn * mySharePercent / 100;
  const myNetPL = myShareCashout - myBuyInCost - expenses;
  return {
    buyIn, cashout, expenses, percentSold,
    stakeLines, mySharePercent, myShareCashout, myBuyInCost, myNetPL,
  };
}

function computeInvestorSummary(investor, tournaments) {
  let owesMeBuyIn = 0, iOwePayout = 0, totalInvested = 0, totalReturned = 0, openTournaments = 0;
  for (const t of tournaments) {
    const c = computeTournament(t);
    for (const st of c.stakeLines) {
      if (st.investorId !== investor.id) continue;
      if (!st.buyInPaid) {
        if (t.status === 'cashed' && st.grossPayout >= st.buyInShare) {
          // netted out in payout
        } else if (t.status === 'cashed') {
          owesMeBuyIn += st.buyInShare - st.grossPayout;
        } else {
          owesMeBuyIn += st.buyInShare;
        }
      }
      if (t.status === 'cashed' && !st.payoutPaid && st.netPayout > 0) {
        iOwePayout += st.netPayout;
      }
      if (st.buyInPaid) totalInvested += st.buyInShare;
      if (t.status === 'cashed') totalReturned += st.grossPayout;
      if (t.status === 'open') openTournaments += 1;
    }
  }
  return { owesMeBuyIn, iOwePayout, totalInvested, totalReturned, openTournaments };
}

// ======================================================
// APP ROOT — handles auth bootstrap
// ======================================================
export default function App() {
  const [booting, setBooting] = useState(true);
  const [ownerConfigured, setOwnerConfigured] = useState(null);
  const [session, setSession] = useState(null); // { token, role, investorName? }

  useEffect(() => {
    (async () => {
      try {
        const status = await apiCheckStatus();
        setOwnerConfigured(status.ownerConfigured);
        if (status.ownerConfigured) {
          const token = tokenLoad();
          if (token) {
            // Try to resume session
            try {
              const data = await apiGetState(token);
              setSession({ token, role: data.role, investorName: data.investorName });
            } catch (e) {
              tokenClear();
            }
          }
        }
      } catch (e) {
        console.error('boot failed', e);
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  if (booting) return <LoadingScreen />;

  return (
    <div style={{ color: PALETTE.text, fontFamily: "'Inter', system-ui, sans-serif" }}>
      <FontLoader />

      {!ownerConfigured ? (
        <SetupScreen
          onComplete={(auth) => {
            tokenSave(auth.token);
            setOwnerConfigured(true);
            setSession({ token: auth.token, role: auth.role });
          }}
        />
      ) : !session ? (
        <LoginScreen
          onLogin={(auth) => {
            tokenSave(auth.token);
            setSession({ token: auth.token, role: auth.role, investorName: auth.investorName });
          }}
        />
      ) : (
        <AuthenticatedApp
          session={session}
          onLogout={async () => {
            await apiLogout(session.token);
            tokenClear();
            try { localStorage.removeItem(CACHE_KEY); } catch {}
            setSession(null);
          }}
        />
      )}
    </div>
  );
}

function FontLoader() {
  useEffect(() => {
    const id = 'stake-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, []);
  return null;
}

// ======================================================
// BACKDROP (shared)
// ======================================================
function Backdrop() {
  return (
    <>
      <div className="fixed top-0 left-0 right-0 z-50" style={{ height: 2, background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)` }} />
      <div className="fixed pointer-events-none" style={{
        top: '10%', left: '-15%', width: 600, height: 600, borderRadius: '50%',
        background: `radial-gradient(circle, rgba(4,99,7,0.18) 0%, transparent 70%)`,
        filter: 'blur(60px)',
      }} />
      <div className="fixed pointer-events-none" style={{
        bottom: '-20%', right: '-15%', width: 600, height: 600, borderRadius: '50%',
        background: `radial-gradient(circle, rgba(212,175,55,0.08) 0%, transparent 70%)`,
        filter: 'blur(60px)',
      }} />
    </>
  );
}

// ======================================================
// LOADING
// ======================================================
function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: PALETTE.bg }}>
      <div className="flex flex-col items-center gap-3">
        <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 48, fontWeight: 900, color: PALETTE.gold, letterSpacing: '-0.02em' }}>STAKE</div>
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: PALETTE.textSubtle }} />
      </div>
    </div>
  );
}

// ======================================================
// SETUP SCREEN (first run — creates owner)
// ======================================================
function SetupScreen({ onComplete }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username.trim() || username.trim().length < 3) { setErr('Username must be at least 3 characters'); return; }
    if (password.length < 6) { setErr('Password must be at least 6 characters'); return; }
    if (password !== confirm) { setErr('Passwords don\'t match'); return; }
    setBusy(true);
    try {
      const result = await apiSetupOwner(username.trim(), password);
      onComplete(result);
    } catch (e) {
      setErr(e.message || 'Setup failed');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative" style={{
      background: `radial-gradient(ellipse 70% 50% at 50% -10%, rgba(4,99,7,0.18) 0%, transparent 60%), ${PALETTE.bg}`,
    }}>
      <Backdrop />
      <div
        className="w-full max-w-md relative anim-fade-in-up"
        style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}` }}
      >
        <div style={{ height: 2, background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)` }} />
        <div className="p-6 sm:p-8">
          <div className="text-center mb-6">
            <div className="text-4xl font-black mb-2" style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.gold, letterSpacing: '-0.03em' }}>STAKE</div>
            <div className="text-xs font-bold" style={{ color: PALETTE.textMuted, letterSpacing: '0.3em' }}>SET UP YOUR LEDGER</div>
          </div>
          <div className="text-sm mb-6" style={{ color: PALETTE.textDim }}>
            You're the first person here. Create your owner account. You'll use this to log tournaments, manage investors, and settle stakes.
          </div>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); submit(); }}>
            <FormField label="OWNER USERNAME">
              <Input value={username} onChange={setUsername} placeholder="e.g. mick" autoFocus autoComplete="username" />
            </FormField>
            <FormField label="PASSWORD">
              <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" />
            </FormField>
            <FormField label="CONFIRM PASSWORD">
              <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" />
            </FormField>
            {err && <ErrorBanner message={err} />}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 font-bold text-sm flex items-center justify-center gap-2"
              style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em', opacity: busy ? 0.6 : 1 }}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              {busy ? 'CREATING...' : 'CREATE OWNER ACCOUNT'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ======================================================
// LOGIN SCREEN
// ======================================================
function LoginScreen({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username.trim() || !password) { setErr('Enter username and password'); return; }
    setBusy(true);
    try {
      const result = await apiLogin(username.trim(), password);
      onLogin(result);
    } catch (e) {
      setErr(e.message || 'Login failed');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative" style={{
      background: `radial-gradient(ellipse 70% 50% at 50% -10%, rgba(4,99,7,0.18) 0%, transparent 60%), ${PALETTE.bg}`,
    }}>
      <Backdrop />
      <div
        className="w-full max-w-md relative anim-fade-in-up"
        style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}` }}
      >
        <div style={{ height: 2, background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)` }} />
        <div className="p-6 sm:p-8">
          <div className="text-center mb-8">
            <div className="text-4xl font-black mb-2" style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.gold, letterSpacing: '-0.03em' }}>STAKE</div>
            <div className="text-xs font-bold" style={{ color: PALETTE.textMuted, letterSpacing: '0.3em' }}>SIGN IN</div>
          </div>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); submit(); }}>
            <FormField label="USERNAME">
              <Input value={username} onChange={setUsername} placeholder="your username" autoFocus autoComplete="username" />
            </FormField>
            <FormField label="PASSWORD">
              <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" />
            </FormField>
            {err && <ErrorBanner message={err} />}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 font-bold text-sm flex items-center justify-center gap-2"
              style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em', opacity: busy ? 0.6 : 1 }}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              {busy ? 'SIGNING IN...' : 'SIGN IN'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

// ======================================================
// AUTHENTICATED APP — routes between owner & investor views
// ======================================================
function AuthenticatedApp({ session, onLogout }) {
  const [investors, setInvestors] = useState([]);
  const [tournaments, setTournaments] = useState([]);
  const [investorUsernames, setInvestorUsernames] = useState({}); // owner only
  const [ownerUsername, setOwnerUsername] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState('idle');
  const [modal, setModal] = useState(null);
  const [tab, setTab] = useState('tournaments');

  // stateRef always holds the latest applied state (used by save queue)
  const stateRef = useRef({ investors: [], tournaments: [], version: 0 });
  useEffect(() => {
    stateRef.current = { ...stateRef.current, investors, tournaments };
  }, [investors, tournaments]);

  // Serial save queue: pending mutations queue up and run one at a time.
  // Prevents any out-of-order writes or races with polling.
  const saveQueueRef = useRef(Promise.resolve());
  const savesInFlightRef = useRef(0);

  const applyState = (data) => {
    setInvestors(data.state.investors || []);
    setTournaments(data.state.tournaments || []);
    if (session.role === 'owner') {
      setInvestorUsernames(data.state.investorUsernames || {});
      setOwnerUsername(data.state.ownerUsername || null);
    }
    stateRef.current = {
      investors: data.state.investors || [],
      tournaments: data.state.tournaments || [],
      version: data.state.version || 0,
    };
  };

  // Initial load
  useEffect(() => {
    (async () => {
      const cached = cacheLoad();
      if (cached && cached.role === session.role) {
        setInvestors(cached.state.investors || []);
        setTournaments(cached.state.tournaments || []);
        if (session.role === 'owner') {
          setInvestorUsernames(cached.state.investorUsernames || {});
          setOwnerUsername(cached.state.ownerUsername || null);
        }
        stateRef.current = {
          investors: cached.state.investors || [],
          tournaments: cached.state.tournaments || [],
          version: cached.state.version || 0,
        };
      }
      try {
        const data = await apiGetState(session.token);
        applyState(data);
        cacheSave({ role: data.role, state: data.state });
        setSaveStatus('saved');
      } catch (e) {
        if (e.message === 'unauthorized') { onLogout(); return; }
        setSaveStatus(cached ? 'offline' : 'error');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-poll every 60s — SKIP if a save is in flight or queued
  useEffect(() => {
    const tick = async () => {
      if (document.hidden) return;
      if (savesInFlightRef.current > 0) return; // critical: don't clobber in-flight saves
      try {
        const data = await apiGetState(session.token);
        if (savesInFlightRef.current > 0) return; // re-check post-fetch
        // Only update if different
        const cur = stateRef.current;
        const same =
          (data.state.version || 0) === cur.version &&
          JSON.stringify(data.state.investors) === JSON.stringify(cur.investors) &&
          JSON.stringify(data.state.tournaments) === JSON.stringify(cur.tournaments);
        if (!same) {
          applyState(data);
          cacheSave({ role: data.role, state: data.state });
        }
      } catch {}
    };
    const t = setInterval(tick, 60000);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // persist(mutator): mutator is a function (currentState) => newState.
  // We use a function so each queued save works off the LATEST state, not a
  // stale closure from when the user clicked.
  //
  // The save queue guarantees serial execution. On 409 conflict we pull latest,
  // replay the mutator on top of it, and retry (up to 3 times) — this is what
  // fixes the disappearing-stakes bug.
  const persist = (mutator) => {
    if (session.role !== 'owner') return Promise.resolve(); // defensive

    const run = async () => {
      savesInFlightRef.current += 1;
      setSaveStatus('saving');
      try {
        let attempts = 0;
        while (attempts < 3) {
          attempts += 1;
          // Build the new state on top of the current
          const base = stateRef.current;
          const next = mutator({
            investors: base.investors,
            tournaments: base.tournaments,
          });
          const nextState = {
            investors: next.investors ?? base.investors,
            tournaments: next.tournaments ?? base.tournaments,
            version: base.version,
          };

          // Optimistic UI update
          setInvestors(nextState.investors);
          setTournaments(nextState.tournaments);
          stateRef.current = nextState;

          try {
            const result = await apiSave(session.token, nextState, base.version);
            // Bump version on success
            stateRef.current = { ...nextState, version: result.version };
            cacheSave({
              role: session.role,
              state: {
                ...nextState,
                version: result.version,
                investorUsernames,
                ownerUsername,
              },
            });
            setSaveStatus('saved');
            return;
          } catch (e) {
            if (e.conflict) {
              // Pull latest, retry
              const fresh = await apiGetState(session.token);
              applyState(fresh);
              cacheSave({ role: fresh.role, state: fresh.state });
              continue; // retry loop with new base
            }
            if (e.message === 'unauthorized') { onLogout(); return; }
            throw e;
          }
        }
        // Exhausted retries
        setSaveStatus('error');
      } catch (e) {
        console.error('persist failed', e);
        setSaveStatus('error');
      } finally {
        savesInFlightRef.current -= 1;
      }
    };

    // Chain onto the save queue — guarantees strict ordering
    const next = saveQueueRef.current.then(run, run);
    saveQueueRef.current = next;
    return next;
  };

  const refresh = async () => {
    if (savesInFlightRef.current > 0) return; // wait until saves settle
    setSaveStatus('saving');
    try {
      const data = await apiGetState(session.token);
      applyState(data);
      cacheSave({ role: data.role, state: data.state });
      setSaveStatus('saved');
    } catch (e) {
      if (e.message === 'unauthorized') onLogout();
      setSaveStatus('error');
    }
  };

  // ===== Owner handlers =====
  // IMPORTANT: Each handler passes a mutator function to persist(), not a
  // pre-built patch. The queue runs the mutator against the LATEST state at
  // execution time, so two quick clicks can't clobber each other.
  const addInvestor = async (name) => {
    await persist(cur => ({
      investors: [...cur.investors, { id: uid('inv'), name, createdAt: Date.now() }],
    }));
  };
  const deleteInvestor = async (id) => {
    await persist(cur => ({
      investors: cur.investors.filter(i => i.id !== id),
      tournaments: cur.tournaments.map(t => ({
        ...t,
        stakes: (t.stakes || []).filter(s => s.investorId !== id),
      })),
    }));
    try { await apiRemoveInvestorAuth(session.token, id); } catch {}
    setInvestorUsernames(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const renameInvestor = async (id, name) => {
    await persist(cur => ({
      investors: cur.investors.map(i => i.id === id ? { ...i, name } : i),
    }));
  };
  const addTournament = async (data) => {
    const tourney = {
      id: uid('t'),
      name: data.name,
      venue: data.venue || '',
      buyIn: Number(data.buyIn) || 0,
      dateStr: data.dateStr || todayISO(),
      status: 'open',
      cashout: 0,
      expenses: 0,
      stakes: data.stakes || [],
      notes: data.notes || '',
      createdAt: Date.now(),
    };
    await persist(cur => ({ tournaments: [...cur.tournaments, tourney] }));
  };
  const updateTournament = async (id, patch) => {
    await persist(cur => ({
      tournaments: cur.tournaments.map(t => t.id === id ? { ...t, ...patch } : t),
    }));
  };
  const deleteTournament = async (id) => {
    await persist(cur => ({ tournaments: cur.tournaments.filter(t => t.id !== id) }));
  };
  const addStakeToTournament = async (tournamentId, stake) => {
    const newStake = {
      id: uid('stk'),
      investorId: stake.investorId,
      percent: Number(stake.percent) || 0,
      buyInPaid: !!stake.buyInPaid,
      payoutPaid: false,
      notes: stake.notes || '',
      createdAt: Date.now(),
    };
    await persist(cur => ({
      tournaments: cur.tournaments.map(t => t.id === tournamentId
        ? { ...t, stakes: [...(t.stakes || []), newStake] }
        : t
      ),
    }));
  };
  const updateStake = async (tournamentId, stakeId, patch) => {
    await persist(cur => ({
      tournaments: cur.tournaments.map(t => t.id === tournamentId
        ? { ...t, stakes: (t.stakes || []).map(s => s.id === stakeId ? { ...s, ...patch } : s) }
        : t
      ),
    }));
  };
  const deleteStake = async (tournamentId, stakeId) => {
    await persist(cur => ({
      tournaments: cur.tournaments.map(t => t.id === tournamentId
        ? { ...t, stakes: (t.stakes || []).filter(s => s.id !== stakeId) }
        : t
      ),
    }));
  };
  const settleTournament = async (id, { cashout, status }) => {
    await persist(cur => ({
      tournaments: cur.tournaments.map(t => t.id === id
        ? { ...t, status, cashout: status === 'cashed' ? (Number(cashout) || 0) : 0 }
        : t
      ),
    }));
  };
  const setInvestorCredentials = async (investorId, username, password) => {
    await apiSetInvestorAuth(session.token, investorId, username, password);
    setInvestorUsernames(prev => ({ ...prev, [investorId]: { username: username.toLowerCase().trim() } }));
  };
  const removeInvestorCredentials = async (investorId) => {
    await apiRemoveInvestorAuth(session.token, investorId);
    setInvestorUsernames(prev => {
      const next = { ...prev };
      delete next[investorId];
      return next;
    });
  };

  if (loading) return <LoadingScreen />;

  const investorsById = Object.fromEntries(investors.map(i => [i.id, i]));

  return (
    <div
      className="min-h-screen relative"
      style={{
        background: `radial-gradient(ellipse 70% 50% at 50% -10%, rgba(4,99,7,0.15) 0%, transparent 60%), linear-gradient(180deg, ${PALETTE.bg} 0%, #070707 100%)`,
        color: PALETTE.text,
      }}
    >
      <Backdrop />

      {session.role === 'owner' ? (
        <OwnerApp
          tab={tab} setTab={setTab}
          investors={investors} tournaments={tournaments} investorsById={investorsById}
          investorUsernames={investorUsernames} ownerUsername={ownerUsername}
          saveStatus={saveStatus} onRefresh={refresh} onLogout={onLogout}
          modal={modal} setModal={setModal}
          onAddInvestor={addInvestor}
          onDeleteInvestor={deleteInvestor}
          onRenameInvestor={renameInvestor}
          onAddTournament={addTournament}
          onUpdateTournament={updateTournament}
          onDeleteTournament={deleteTournament}
          onAddStakeToTournament={addStakeToTournament}
          onUpdateStake={updateStake}
          onDeleteStake={deleteStake}
          onSettle={settleTournament}
          onSetInvestorCreds={setInvestorCredentials}
          onRemoveInvestorCreds={removeInvestorCredentials}
          onChangeOwnerPassword={async (cp, np) => await apiChangeOwnerPassword(session.token, cp, np)}
        />
      ) : (
        <InvestorApp
          investor={investors[0]}
          investorName={session.investorName}
          tournaments={tournaments}
          saveStatus={saveStatus} onRefresh={refresh} onLogout={onLogout}
        />
      )}
    </div>
  );
}

// ======================================================
// OWNER APP
// ======================================================
function OwnerApp({
  tab, setTab, investors, tournaments, investorsById,
  investorUsernames, ownerUsername,
  saveStatus, onRefresh, onLogout,
  modal, setModal,
  onAddInvestor, onDeleteInvestor, onRenameInvestor,
  onAddTournament, onUpdateTournament, onDeleteTournament,
  onAddStakeToTournament, onUpdateStake, onDeleteStake, onSettle,
  onSetInvestorCreds, onRemoveInvestorCreds, onChangeOwnerPassword,
}) {
  return (
    <>
      <Header
        tab={tab} setTab={setTab}
        saveStatus={saveStatus} onRefresh={onRefresh} onLogout={onLogout}
        role="owner" subtitle={ownerUsername ? `@${ownerUsername}` : 'OWNER'}
        onOpenSettings={() => setModal({ type: 'settings' })}
      />

      <main className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-2 pb-40">
        {tab === 'tournaments' && (
          <TournamentsView
            tournaments={tournaments} investors={investors} investorsById={investorsById}
            setModal={setModal}
            onAddStake={onAddStakeToTournament} onUpdateStake={onUpdateStake} onDeleteStake={onDeleteStake}
            onSettle={onSettle} onDeleteTournament={onDeleteTournament}
          />
        )}
        {tab === 'investors' && (
          <InvestorsView
            investors={investors} tournaments={tournaments}
            investorUsernames={investorUsernames}
            setModal={setModal}
            onDelete={onDeleteInvestor} onRename={onRenameInvestor}
          />
        )}
        {tab === 'ledger' && (
          <LedgerView
            tournaments={tournaments} investorsById={investorsById}
            onUpdateStake={onUpdateStake}
          />
        )}
      </main>

      <FAB tab={tab} setModal={setModal} />

      {modal?.type === 'addInvestor' && (
        <AddInvestorModal existing={investors} onClose={() => setModal(null)}
          onSubmit={async (d) => { await onAddInvestor(d.name); setModal(null); }} />
      )}
      {modal?.type === 'addTournament' && (
        <AddTournamentModal investors={investors} onClose={() => setModal(null)}
          onSubmit={async (d) => { await onAddTournament(d); setModal(null); }} />
      )}
      {modal?.type === 'settle' && (
        <SettleModal tournament={modal.tournament} onClose={() => setModal(null)}
          onSubmit={async (d) => { await onSettle(modal.tournament.id, d); setModal(null); }} />
      )}
      {modal?.type === 'addStake' && (
        <AddStakeModal
          investors={investors} existingStakes={modal.tournament.stakes || []}
          onClose={() => setModal(null)}
          onSubmit={async (d) => { await onAddStakeToTournament(modal.tournament.id, d); setModal(null); }}
        />
      )}
      {modal?.type === 'setCreds' && (
        <InvestorCredentialsModal
          investor={modal.investor}
          existingUsername={investorUsernames[modal.investor.id]?.username || null}
          onClose={() => setModal(null)}
          onSubmit={async (username, password) => {
            await onSetInvestorCreds(modal.investor.id, username, password);
            setModal(null);
          }}
          onRemove={async () => {
            await onRemoveInvestorCreds(modal.investor.id);
            setModal(null);
          }}
        />
      )}
      {modal?.type === 'settings' && (
        <OwnerSettingsModal
          username={ownerUsername}
          onChangePassword={onChangeOwnerPassword}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'confirm' && (
        <ConfirmModal message={modal.message} destructive={modal.destructive}
          onCancel={() => setModal(null)}
          onConfirm={async () => { await modal.onConfirm(); setModal(null); }}
        />
      )}
    </>
  );
}

// ======================================================
// INVESTOR APP — read-only, only their own data
// ======================================================
function InvestorApp({ investor, investorName, tournaments, saveStatus, onRefresh, onLogout }) {
  // investor is the single-entry array from the server (may not include their id if no stakes)
  const name = investorName || investor?.name || 'Investor';

  // Derive stakes info for this investor from filtered tournaments
  const myStakes = useMemo(() => {
    const rows = [];
    for (const t of tournaments) {
      const c = computeTournament(t);
      for (const s of c.stakeLines) {
        rows.push({ tournament: t, stake: s });
      }
    }
    return rows;
  }, [tournaments]);

  // Totals
  const summary = useMemo(() => {
    let owedToOwner = 0; // I owe owner (unpaid buy-in share, net of any payout)
    let owedByOwner = 0; // owner owes me
    let totalInvested = 0;
    let totalReturned = 0;
    let openCount = 0;
    for (const t of tournaments) {
      const c = computeTournament(t);
      for (const s of c.stakeLines) {
        if (!s.buyInPaid) {
          if (t.status === 'cashed' && s.grossPayout >= s.buyInShare) {
            // netted
          } else if (t.status === 'cashed') {
            owedToOwner += (s.buyInShare - s.grossPayout);
          } else {
            owedToOwner += s.buyInShare;
          }
        }
        if (t.status === 'cashed' && !s.payoutPaid && s.netPayout > 0) {
          owedByOwner += s.netPayout;
        }
        if (s.buyInPaid) totalInvested += s.buyInShare;
        if (t.status === 'cashed') totalReturned += s.grossPayout;
        if (t.status === 'open') openCount += 1;
      }
    }
    return { owedToOwner, owedByOwner, totalInvested, totalReturned, openCount, netROI: totalReturned - totalInvested };
  }, [tournaments]);

  const sortedTournaments = useMemo(() => {
    const order = { open: 0, cashed: 1, busted: 2 };
    return [...tournaments].sort((a, b) => {
      if (a.status !== b.status) return order[a.status] - order[b.status];
      return b.dateStr.localeCompare(a.dateStr);
    });
  }, [tournaments]);

  return (
    <>
      <Header
        role="investor" subtitle={`INVESTOR · ${name.toUpperCase()}`}
        saveStatus={saveStatus} onRefresh={onRefresh} onLogout={onLogout}
      />

      <main className="relative max-w-4xl mx-auto px-4 sm:px-6 pt-2 pb-20">
        <div className="pt-6 space-y-6">
          <SectionHeader kicker="Your Positions" title="My Stakes" />

          {tournaments.length === 0 ? (
            <EmptyState
              icon={Trophy}
              title="NO STAKES YET"
              subtitle="When the owner assigns you a stake in a tournament, it'll show up here."
            />
          ) : (
            <>
              {/* Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <BigStat label="You owe" value={formatMoney(summary.owedToOwner, { decimals: 2 })} color={summary.owedToOwner > 0 ? PALETTE.gold : PALETTE.textMuted} />
                <BigStat label="Owed to you" value={formatMoney(summary.owedByOwner, { decimals: 2 })} color={summary.owedByOwner > 0 ? PALETTE.pending : PALETTE.textMuted} />
                <BigStat label="Invested" value={formatMoney(summary.totalInvested, { decimals: 0 })} />
                <BigStat
                  label="Net P/L"
                  value={formatMoney(summary.netROI, { sign: true, decimals: 0 })}
                  color={summary.netROI >= 0 ? PALETTE.win : PALETTE.loss}
                />
              </div>

              {/* Tournaments list */}
              <div className="space-y-3">
                {sortedTournaments.map((t, idx) => (
                  <InvestorTournamentCard key={t.id} tournament={t} idx={idx} />
                ))}
              </div>

              <div className="text-xs text-center pt-6" style={{ color: PALETTE.textMuted }}>
                Read-only view. Reach out to the owner to settle payments.
              </div>
            </>
          )}
        </div>
      </main>
    </>
  );
}

function BigStat({ label, value, color }) {
  return (
    <div className="p-3 sm:p-4 anim-fade-in-up" style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.borderDim}` }}>
      <div className="text-xs font-bold mb-1" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>
        {label.toUpperCase()}
      </div>
      <div
        className="font-black tabular-nums leading-none"
        style={{
          fontFamily: "'JetBrains Mono', monospace",
          color: color || PALETTE.text,
          fontSize: 'clamp(18px, 4.5vw, 26px)',
        }}
      >
        {value}
      </div>
    </div>
  );
}

function InvestorTournamentCard({ tournament, idx }) {
  const c = computeTournament(tournament);
  const status = STATUSES[tournament.status] || STATUSES.open;
  // Since filtered, there's exactly one stake line
  const myStake = c.stakeLines[0];
  if (!myStake) return null;

  const netLabel = tournament.status === 'cashed'
    ? (myStake.netPayout > 0
        ? `OWNER OWES YOU ${formatMoney(myStake.netPayout, { decimals: 2 })}${myStake.payoutPaid ? ' (PAID)' : ''}`
        : myStake.netPayout < 0
          ? `YOU OWE ${formatMoney(-myStake.netPayout, { decimals: 2 })}`
          : 'SETTLED')
    : tournament.status === 'busted'
      ? (myStake.buyInPaid ? 'BUY-IN LOST' : `YOU OWE ${formatMoney(myStake.buyInShare, { decimals: 2 })}`)
      : (myStake.buyInPaid ? 'BUY-IN PAID' : `YOU OWE ${formatMoney(myStake.buyInShare, { decimals: 2 })}`);

  const netColor = tournament.status === 'cashed'
    ? (myStake.netPayout > 0 ? PALETTE.pending : myStake.netPayout < 0 ? PALETTE.gold : PALETTE.textMuted)
    : tournament.status === 'busted'
      ? (myStake.buyInPaid ? PALETTE.loss : PALETTE.gold)
      : (myStake.buyInPaid ? PALETTE.win : PALETTE.gold);

  return (
    <div
      className="p-4 anim-fade-in-up"
      style={{
        background: PALETTE.surface,
        border: `1px solid ${PALETTE.borderDim}`,
        borderLeft: `3px solid ${status.color}`,
        animationDelay: `${Math.min(idx, 8) * 50}ms`,
      }}
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="text-xs font-bold px-2 py-0.5"
              style={{ background: `${status.color}22`, color: status.color, letterSpacing: '0.2em' }}>
              {status.label}
            </span>
            <span className="text-xs tabular-nums font-bold" style={{ color: PALETTE.gold, fontFamily: "'JetBrains Mono', monospace" }}>
              {myStake.percent}% STAKE
            </span>
          </div>
          <div className="text-lg font-black truncate" style={{ fontFamily: "'Playfair Display', serif", letterSpacing: '-0.01em' }}>
            {tournament.name}
          </div>
          <div className="text-xs flex flex-wrap gap-x-3 gap-y-0.5 mt-1" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
            <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{formatDateDMY(tournament.dateStr)}</span>
            {tournament.venue && <span className="flex items-center gap-1 truncate"><MapPin className="w-3 h-3" />{tournament.venue}</span>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
        <MiniStat label="Buy-in"     value={formatMoney(tournament.buyIn)} />
        <MiniStat label="Your cost"  value={formatMoney(myStake.buyInShare, { decimals: 2 })} highlight />
        <MiniStat label="Cashout"    value={tournament.status === 'cashed' ? formatMoney(tournament.cashout) : '—'} />
        <MiniStat label="Your share" value={tournament.status === 'cashed' ? formatMoney(myStake.grossPayout, { decimals: 2 }) : '—'} color={tournament.status === 'cashed' ? PALETTE.gold : undefined} />
      </div>

      <div
        className="p-2.5 text-xs font-bold tabular-nums"
        style={{
          background: PALETTE.surfaceDeep,
          border: `1px solid ${netColor}33`,
          color: netColor,
          letterSpacing: '0.1em',
          fontFamily: "'JetBrains Mono', monospace",
        }}
      >
        {netLabel}
      </div>
    </div>
  );
}

// ======================================================
// HEADER (shared between owner and investor)
// ======================================================
function Header({ tab, setTab, role, subtitle, saveStatus, onRefresh, onLogout, onOpenSettings }) {
  const tabs = role === 'owner' ? [
    { id: 'tournaments', label: 'Tournaments', short: 'Events', icon: Trophy },
    { id: 'investors',   label: 'Investors',   short: 'People', icon: Users },
    { id: 'ledger',      label: 'Open Ledger', short: 'Ledger', icon: Wallet },
  ] : [];

  return (
    <header
      className="relative z-10 border-b"
      style={{ borderColor: PALETTE.borderDim, background: 'rgba(10,10,10,0.88)', backdropFilter: 'blur(12px)' }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between gap-3 py-4 sm:py-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative flex-shrink-0" style={{ width: 44, height: 44 }}>
              <div className="absolute inset-0 flex items-center justify-center" style={{
                background: PALETTE.felt, borderRadius: 6,
                boxShadow: `0 0 20px rgba(4,99,7,0.5), inset 0 1px 0 rgba(255,255,255,0.1)`,
              }}>
                <span style={{ color: PALETTE.goldLight, fontSize: 22, fontWeight: 900, fontFamily: "'Playfair Display', serif" }}>♠</span>
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate" style={{ color: PALETTE.textMuted, letterSpacing: '0.3em' }}>
                {subtitle}
              </div>
              <h1
                className="text-2xl sm:text-3xl font-black leading-none truncate"
                style={{ fontFamily: "'Playfair Display', serif", letterSpacing: '-0.03em', color: PALETTE.gold }}
              >
                STAKE
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <SyncIndicator status={saveStatus} onRefresh={onRefresh} />
            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                title="Settings"
                className="flex items-center px-2.5 py-1.5 sm:py-2 transition-colors hover:bg-white/5"
                style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, color: PALETTE.textDim }}
              >
                <Key className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onLogout}
              title="Sign out"
              className="flex items-center px-2.5 py-1.5 sm:py-2 transition-colors hover:bg-white/5"
              style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, color: PALETTE.textDim }}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {tabs.length > 0 && (
          <div className="flex gap-1 pb-3 no-scrollbar">
            {tabs.map(t => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className="relative flex flex-1 sm:flex-initial items-center justify-center gap-2 px-3 sm:px-5 py-2.5 text-xs sm:text-sm font-semibold transition-colors"
                  style={{
                    color: active ? PALETTE.bg : PALETTE.textDim,
                    background: active ? PALETTE.gold : 'transparent',
                    border: active ? `1px solid ${PALETTE.gold}` : `1px solid ${PALETTE.border}`,
                    letterSpacing: '0.05em',
                  }}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={2.25} />
                  <span className="hidden sm:inline">{t.label}</span>
                  <span className="sm:hidden">{t.short}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </header>
  );
}

function SyncIndicator({ status, onRefresh }) {
  const cfg = {
    idle:    { dot: PALETTE.textMuted, label: '' },
    saving:  { dot: PALETTE.pending,   label: 'SAVING',  pulse: true },
    saved:   { dot: PALETTE.win,       label: 'SAVED' },
    error:   { dot: PALETTE.red,       label: 'ERROR' },
    offline: { dot: PALETTE.textMuted, label: 'OFFLINE' },
  }[status] || { dot: PALETTE.textMuted, label: '' };
  return (
    <button
      onClick={onRefresh}
      title="Refresh"
      className="flex items-center gap-2 px-2.5 sm:px-3 py-1.5 sm:py-2 transition-colors hover:bg-white/5"
      style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}` }}
    >
      <span style={{
        width: 8, height: 8, borderRadius: '50%', background: cfg.dot,
        animation: cfg.pulse ? 'stakepulse 1s ease-in-out infinite' : 'none',
      }} />
      {cfg.label && (
        <span className="text-xs font-bold hidden sm:inline" style={{ color: PALETTE.textSubtle, letterSpacing: '0.15em' }}>
          {cfg.label}
        </span>
      )}
    </button>
  );
}

// ======================================================
// TOURNAMENTS VIEW (owner)
// ======================================================
function TournamentsView({
  tournaments, investors, investorsById,
  setModal, onAddStake, onUpdateStake, onDeleteStake, onSettle, onDeleteTournament,
}) {
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState({});

  const sorted = useMemo(() => {
    const order = { open: 0, cashed: 1, busted: 2 };
    return [...tournaments].sort((a, b) => {
      if (a.status !== b.status) return order[a.status] - order[b.status];
      return b.dateStr.localeCompare(a.dateStr);
    });
  }, [tournaments]);

  const filtered = useMemo(() => filter === 'all' ? sorted : sorted.filter(t => t.status === filter), [sorted, filter]);

  const summary = useMemo(() => {
    let openCount = 0, totalOwedToMe = 0, totalOwedByMe = 0, myNetPL = 0;
    for (const t of tournaments) {
      const c = computeTournament(t);
      if (t.status === 'open') openCount += 1;
      myNetPL += t.status === 'cashed' ? c.myNetPL : (t.status === 'busted' ? -c.myBuyInCost - c.expenses : 0);
      for (const s of c.stakeLines) {
        if (!s.buyInPaid && t.status !== 'cashed') totalOwedToMe += s.buyInShare;
        if (!s.buyInPaid && t.status === 'cashed' && s.grossPayout < s.buyInShare) {
          totalOwedToMe += (s.buyInShare - s.grossPayout);
        }
        if (t.status === 'cashed' && !s.payoutPaid) totalOwedByMe += Math.max(0, s.netPayout);
      }
    }
    return { openCount, totalOwedToMe, totalOwedByMe, myNetPL };
  }, [tournaments]);

  return (
    <div className="space-y-6 pt-6">
      <SectionHeader kicker="Personal Ledger" title="Tournaments" />

      {tournaments.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <BigStat label="Total P/L"       value={formatMoney(summary.myNetPL, { sign: true })} color={summary.myNetPL >= 0 ? PALETTE.win : PALETTE.loss} />
          <BigStat label="Owed to me"      value={formatMoney(summary.totalOwedToMe)} color={summary.totalOwedToMe > 0 ? PALETTE.gold : PALETTE.textMuted} />
          <BigStat label="I owe investors" value={formatMoney(summary.totalOwedByMe)} color={summary.totalOwedByMe > 0 ? PALETTE.pending : PALETTE.textMuted} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <FilterPill label={`All (${tournaments.length})`} active={filter === 'all'} onClick={() => setFilter('all')} />
        <FilterPill label={`Open (${summary.openCount})`} active={filter === 'open'} onClick={() => setFilter('open')} dot={STATUSES.open.color} />
        <FilterPill label="Cashed" active={filter === 'cashed'} onClick={() => setFilter('cashed')} dot={STATUSES.cashed.color} />
        <FilterPill label="Busted" active={filter === 'busted'} onClick={() => setFilter('busted')} dot={STATUSES.busted.color} />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title="NO TOURNAMENTS YET"
          subtitle="Register a tournament buy-in and start selling stakes."
          action={{ label: 'Add Tournament', onClick: () => setModal({ type: 'addTournament' }) }}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((t, idx) => (
            <TournamentCard
              key={t.id} tournament={t} investorsById={investorsById} investors={investors}
              expanded={!!expanded[t.id]}
              onToggle={() => setExpanded(e => ({ ...e, [t.id]: !e[t.id] }))}
              onAddStake={() => setModal({ type: 'addStake', tournament: t })}
              onUpdateStake={onUpdateStake}
              onDeleteStake={onDeleteStake}
              onSettle={() => setModal({ type: 'settle', tournament: t })}
              onDelete={() => setModal({
                type: 'confirm', destructive: true,
                message: `Delete "${t.name}"? All stakes and payout records will be removed.`,
                onConfirm: () => onDeleteTournament(t.id),
              })}
              setModal={setModal}
              idx={idx}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function FilterPill({ label, active, onClick, dot }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold transition-colors"
      style={{
        background: active ? PALETTE.gold : 'transparent',
        color: active ? PALETTE.bg : PALETTE.textDim,
        border: `1px solid ${active ? PALETTE.gold : PALETTE.border}`,
        letterSpacing: '0.1em',
      }}
    >
      {dot && <span style={{ width: 6, height: 6, borderRadius: '50%', background: active ? PALETTE.bg : dot }} />}
      {label}
    </button>
  );
}

function TournamentCard({
  tournament, investorsById, investors, expanded, onToggle,
  onAddStake, onUpdateStake, onDeleteStake, onSettle, onDelete, setModal, idx,
}) {
  const c = computeTournament(tournament);
  const status = STATUSES[tournament.status] || STATUSES.open;
  const hasStakes = (tournament.stakes || []).length > 0;

  return (
    <div className="anim-fade-in-up" style={{
      background: PALETTE.surface, border: `1px solid ${PALETTE.borderDim}`,
      borderLeft: `3px solid ${status.color}`,
      animationDelay: `${Math.min(idx, 8) * 50}ms`,
    }}>
      <button onClick={onToggle} className="w-full flex items-center gap-3 p-4 text-left">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold px-2 py-0.5"
              style={{ background: `${status.color}22`, color: status.color, letterSpacing: '0.2em' }}>
              {status.label}
            </span>
            {tournament.status === 'cashed' && (
              <span className="text-xs font-bold tabular-nums"
                style={{ color: c.myNetPL >= 0 ? PALETTE.win : PALETTE.loss, fontFamily: "'JetBrains Mono', monospace" }}>
                {formatMoney(c.myNetPL, { sign: true })}
              </span>
            )}
          </div>
          <div className="text-lg sm:text-xl font-black truncate mt-1"
            style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}>
            {tournament.name}
          </div>
          <div className="text-xs mt-1 flex flex-wrap gap-x-3 gap-y-0.5"
            style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
            <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{formatDateDMY(tournament.dateStr)}</span>
            {tournament.venue && <span className="flex items-center gap-1 truncate"><MapPin className="w-3 h-3" />{tournament.venue}</span>}
            <span><span style={{ color: PALETTE.textMuted }}>Buy-in:</span>{' '}
              <span style={{ color: PALETTE.text, fontWeight: 600 }}>{formatMoney(c.buyIn)}</span></span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {tournament.status === 'cashed' && (
            <div className="text-right hidden sm:block">
              <div className="text-xs font-bold" style={{ color: PALETTE.textSubtle, letterSpacing: '0.15em' }}>CASH</div>
              <div className="text-lg font-black tabular-nums"
                style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.gold }}>{formatMoney(c.cashout)}</div>
            </div>
          )}
          <div className="transition-transform flex-shrink-0"
            style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)', color: PALETTE.textSubtle }}>
            <ChevronDown className="w-5 h-5" />
          </div>
        </div>
      </button>

      {!expanded && hasStakes && (
        <div className="px-4 pb-3 flex items-center gap-2 flex-wrap text-xs">
          <span style={{ color: PALETTE.textMuted, letterSpacing: '0.15em', fontWeight: 700 }}>STAKES</span>
          {c.stakeLines.slice(0, 4).map(s => {
            const inv = investorsById[s.investorId];
            return (
              <span key={s.id} className="px-2 py-0.5 tabular-nums"
                style={{ background: PALETTE.surface2, color: PALETTE.textDim, fontFamily: "'JetBrains Mono', monospace" }}>
                {inv?.name || '—'} · {s.percent}%
              </span>
            );
          })}
          {c.stakeLines.length > 4 && (<span style={{ color: PALETTE.textMuted }}>+{c.stakeLines.length - 4} more</span>)}
          <span style={{ color: PALETTE.textMuted }}>· {c.percentSold}% sold</span>
        </div>
      )}

      {expanded && (
        <div className="border-t anim-fade-in" style={{ borderColor: PALETTE.borderDim }}>
          <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3" style={{ background: PALETTE.surfaceDeep }}>
            <MiniStat label="Buy-in" value={formatMoney(c.buyIn)} />
            <MiniStat label="Sold" value={`${c.percentSold}%`} sub={`you keep ${c.mySharePercent}%`} />
            <MiniStat label="Cash" value={tournament.status === 'cashed' ? formatMoney(c.cashout) : '—'} highlight={tournament.status === 'cashed'} />
            <MiniStat
              label="Your P/L"
              value={tournament.status === 'open' ? '—' : formatMoney(tournament.status === 'cashed' ? c.myNetPL : -c.myBuyInCost - c.expenses, { sign: true })}
              color={tournament.status === 'open' ? PALETTE.textMuted :
                     (tournament.status === 'cashed' ? c.myNetPL : -c.myBuyInCost - c.expenses) >= 0 ? PALETTE.win : PALETTE.loss}
            />
          </div>
          <div className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>
                STAKES {hasStakes && `(${c.stakeLines.length})`}
              </div>
              <button onClick={onAddStake} className="flex items-center gap-1 px-2.5 py-1 text-xs font-bold"
                style={{ background: PALETTE.surface2, color: PALETTE.gold, border: `1px solid ${PALETTE.border}` }}>
                <Plus className="w-3 h-3" strokeWidth={3} /> Stake
              </button>
            </div>
            {!hasStakes ? (
              <div className="text-sm py-3 text-center" style={{ color: PALETTE.textMuted }}>
                No stakes sold — you're on your own dime.
              </div>
            ) : (
              c.stakeLines.map(s => (
                <StakeRow
                  key={s.id}
                  stake={s}
                  investor={investorsById[s.investorId]}
                  tournament={tournament}
                  onTogglePaid={(field) => onUpdateStake(tournament.id, s.id, { [field]: !s[field] })}
                  onDelete={() => setModal({
                    type: 'confirm', destructive: true,
                    message: `Remove this stake from ${tournament.name}?`,
                    onConfirm: () => onDeleteStake(tournament.id, s.id),
                  })}
                />
              ))
            )}
          </div>
          <div className="p-4 flex flex-wrap gap-2 border-t" style={{ borderColor: PALETTE.borderDim }}>
            {tournament.status === 'open' ? (
              <button onClick={onSettle}
                className="flex items-center gap-2 px-4 py-2 text-sm font-bold"
                style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}>
                <CheckCircle2 className="w-4 h-4" /> Settle Tournament
              </button>
            ) : (
              <button onClick={onSettle}
                className="flex items-center gap-2 px-4 py-2 text-sm font-bold"
                style={{ background: 'transparent', color: PALETTE.textDim, border: `1px solid ${PALETTE.border}` }}>
                <Edit3 className="w-4 h-4" /> Edit Result
              </button>
            )}
            <button onClick={onDelete}
              className="flex items-center gap-2 px-4 py-2 text-sm font-bold ml-auto"
              style={{ background: 'transparent', color: PALETTE.redLight, border: `1px solid ${PALETTE.border}` }}>
              <Trash2 className="w-4 h-4" /> Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function MiniStat({ label, value, sub, highlight, color }) {
  return (
    <div>
      <div className="text-xs font-bold mb-1" style={{ color: PALETTE.textMuted, letterSpacing: '0.15em' }}>
        {label.toUpperCase()}
      </div>
      <div className="text-lg sm:text-xl font-black tabular-nums leading-none"
        style={{ fontFamily: "'JetBrains Mono', monospace", color: color || (highlight ? PALETTE.gold : PALETTE.text) }}>
        {value}
      </div>
      {sub && <div className="text-xs mt-1" style={{ color: PALETTE.textMuted }}>{sub}</div>}
    </div>
  );
}

function StakeRow({ stake, investor, tournament, onTogglePaid, onDelete }) {
  const isCashed = tournament.status === 'cashed';
  const netLabel = stake.netPayout === 0 ? 'SETTLED' :
    stake.netPayout > 0 ? `I OWE ${formatMoney(stake.netPayout)}` :
    `THEY OWE ${formatMoney(-stake.netPayout)}`;
  const netColor = stake.netPayout === 0 ? PALETTE.textMuted :
    stake.netPayout > 0 ? PALETTE.pending : PALETTE.gold;

  return (
    <div className="p-3" style={{ background: PALETTE.surface2, border: `1px solid ${PALETTE.borderDim}` }}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <div className="font-bold truncate" style={{ color: PALETTE.text }}>
              {investor?.name || <span className="italic" style={{ color: PALETTE.textMuted }}>(deleted)</span>}
            </div>
            <div className="text-sm tabular-nums" style={{ color: PALETTE.gold, fontFamily: "'JetBrains Mono', monospace" }}>
              {stake.percent}%
            </div>
          </div>
          <div className="text-xs mt-1" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
            <span>Owes: <span style={{ color: PALETTE.text, fontWeight: 600 }}>{formatMoney(stake.buyInShare, { decimals: 2 })}</span></span>
            {isCashed && (<>
              <span style={{ color: PALETTE.textMuted }}> · </span>
              <span>Share: <span style={{ color: PALETTE.gold, fontWeight: 600 }}>{formatMoney(stake.grossPayout, { decimals: 2 })}</span></span>
            </>)}
          </div>
        </div>
        <button onClick={onDelete} className="p-1 flex-shrink-0" style={{ color: PALETTE.redLight, opacity: 0.5 }} title="Remove">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <PaymentToggle label="Buy-in paid" checked={stake.buyInPaid}
          amount={formatMoney(stake.buyInShare, { decimals: 2 })}
          onClick={() => onTogglePaid('buyInPaid')} />
        {isCashed && stake.netPayout > 0 && (
          <PaymentToggle label="Payout sent" checked={stake.payoutPaid}
            amount={formatMoney(stake.netPayout, { decimals: 2 })}
            onClick={() => onTogglePaid('payoutPaid')} gold />
        )}
      </div>
      {isCashed && (
        <div className="mt-3 pt-3 text-xs font-bold tabular-nums"
          style={{ borderTop: `1px solid ${PALETTE.borderDim}`, color: netColor, fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}>
          NET: {netLabel}
          {!stake.buyInPaid && (<span className="ml-2" style={{ color: PALETTE.textMuted, fontWeight: 400 }}>(buy-in netted)</span>)}
        </div>
      )}
    </div>
  );
}

function PaymentToggle({ label, checked, amount, onClick, gold }) {
  const activeColor = gold ? PALETTE.gold : PALETTE.win;
  return (
    <button onClick={onClick}
      className="flex items-center gap-2 px-3 py-2 text-xs font-semibold transition-colors flex-1 min-w-[140px]"
      style={{
        background: checked ? `${activeColor}15` : PALETTE.surfaceDeep,
        color: checked ? activeColor : PALETTE.textDim,
        border: `1px solid ${checked ? activeColor : PALETTE.border}`,
      }}>
      {checked ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <Circle className="w-4 h-4 flex-shrink-0" />}
      <span className="flex-1 text-left">{label}</span>
      <span className="tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace" }}>{amount}</span>
    </button>
  );
}

// ======================================================
// INVESTORS VIEW (owner)
// ======================================================
function InvestorsView({ investors, tournaments, investorUsernames, setModal, onDelete, onRename }) {
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');

  const summaries = useMemo(() =>
    investors.map(i => ({ investor: i, ...computeInvestorSummary(i, tournaments) }))
      .sort((a, b) => (b.owesMeBuyIn + b.iOwePayout) - (a.owesMeBuyIn + a.iOwePayout)),
    [investors, tournaments]
  );

  return (
    <div className="space-y-6 pt-6">
      <SectionHeader kicker="People" title="Investors" />
      <div className="text-sm" style={{ color: PALETTE.textSubtle }}>
        Give each investor a username and password so they can sign in and see their own stakes.
      </div>
      {investors.length === 0 ? (
        <EmptyState
          icon={Users} title="NO INVESTORS YET"
          subtitle="Add your first investor to start selling stakes."
          action={{ label: 'Add Investor', onClick: () => setModal({ type: 'addInvestor' }) }}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {summaries.map(({ investor, ...s }, idx) => {
            const cred = investorUsernames[investor.id];
            const isEditing = editingId === investor.id;
            return (
              <div key={investor.id} className="p-4 sm:p-5 anim-fade-in-up"
                style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.borderDim}`, animationDelay: `${Math.min(idx, 10) * 40}ms` }}>
                <div className="flex items-start justify-between gap-2 mb-3">
                  {isEditing ? (
                    <input value={editName} onChange={e => setEditName(e.target.value)}
                      className="flex-1 px-2 py-1 font-bold text-lg"
                      style={{ background: PALETTE.surface2, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}
                      autoFocus />
                  ) : (
                    <div className="text-xl font-black truncate"
                      style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}>
                      {investor.name}
                    </div>
                  )}
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {isEditing ? (
                      <>
                        <button onClick={async () => { if (editName.trim()) { await onRename(investor.id, editName.trim()); setEditingId(null); } }}
                          className="px-2 py-1 text-xs font-bold" style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}>SAVE</button>
                        <button onClick={() => setEditingId(null)} style={{ color: PALETTE.textMuted, padding: 4 }}><X className="w-4 h-4" /></button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => { setEditingId(investor.id); setEditName(investor.name); }}
                          style={{ color: PALETTE.textMuted, padding: 4 }} title="Rename"><Edit3 className="w-4 h-4" /></button>
                        <button onClick={() => setModal({
                          type: 'confirm', destructive: true,
                          message: `Delete ${investor.name}? All their stakes and login will also be removed.`,
                          onConfirm: () => onDelete(investor.id),
                        })} style={{ color: PALETTE.redLight, padding: 4, opacity: 0.7 }} title="Delete"><Trash2 className="w-4 h-4" /></button>
                      </>
                    )}
                  </div>
                </div>

                {/* Credentials section */}
                <button
                  onClick={() => setModal({ type: 'setCreds', investor })}
                  className="w-full flex items-center justify-between gap-2 p-2.5 mb-3 text-xs font-semibold transition-colors hover:bg-white/5"
                  style={{
                    background: PALETTE.surfaceDeep,
                    border: `1px solid ${cred ? PALETTE.felt : PALETTE.border}`,
                    color: cred ? PALETTE.feltLight : PALETTE.textDim,
                    letterSpacing: '0.05em',
                  }}
                >
                  <div className="flex items-center gap-2">
                    {cred ? <Lock className="w-3.5 h-3.5" /> : <Key className="w-3.5 h-3.5" />}
                    <span>{cred ? `LOGIN: @${cred.username}` : 'NO LOGIN SET'}</span>
                  </div>
                  <span style={{ color: PALETTE.textMuted }}>{cred ? 'Manage' : 'Set up'} →</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <InvestorStat label="Owes me" value={formatMoney(s.owesMeBuyIn, { decimals: 2 })}
                    color={s.owesMeBuyIn > 0 ? PALETTE.gold : PALETTE.textMuted} />
                  <InvestorStat label="I owe" value={formatMoney(s.iOwePayout, { decimals: 2 })}
                    color={s.iOwePayout > 0 ? PALETTE.pending : PALETTE.textMuted} />
                </div>

                {(s.totalInvested > 0 || s.openTournaments > 0) && (
                  <div className="mt-3 pt-3 flex items-center justify-between text-xs" style={{ borderTop: `1px solid ${PALETTE.borderDim}` }}>
                    <span style={{ color: PALETTE.textMuted, fontFamily: "'JetBrains Mono', monospace" }}>
                      {s.totalInvested > 0 && `Invested ${formatMoney(s.totalInvested)}`}
                      {s.totalInvested > 0 && s.totalReturned > 0 && ' · '}
                      {s.totalReturned > 0 && `Returned ${formatMoney(s.totalReturned)}`}
                    </span>
                    {s.openTournaments > 0 && (
                      <span className="px-2 py-0.5" style={{ background: `${STATUSES.open.color}22`, color: STATUSES.open.color, fontWeight: 700, letterSpacing: '0.1em' }}>
                        {s.openTournaments} OPEN
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <button onClick={() => setModal({ type: 'addInvestor' })}
            className="p-5 flex flex-col items-center justify-center transition-colors hover:bg-white/5"
            style={{ background: 'transparent', border: `1px dashed ${PALETTE.border}`, minHeight: 140 }}>
            <Plus className="w-6 h-6 mb-2" style={{ color: PALETTE.textSubtle }} />
            <div className="text-xs font-bold" style={{ color: PALETTE.textDim, letterSpacing: '0.2em' }}>ADD INVESTOR</div>
          </button>
        </div>
      )}
    </div>
  );
}

function InvestorStat({ label, value, color }) {
  return (
    <div className="p-2.5" style={{ background: PALETTE.surfaceDeep }}>
      <div className="text-xs font-bold mb-0.5" style={{ color: PALETTE.textMuted, letterSpacing: '0.15em' }}>
        {label.toUpperCase()}
      </div>
      <div className="text-base font-black tabular-nums leading-none" style={{ color, fontFamily: "'JetBrains Mono', monospace" }}>
        {value}
      </div>
    </div>
  );
}

// ======================================================
// LEDGER VIEW (owner)
// ======================================================
function LedgerView({ tournaments, investorsById, onUpdateStake }) {
  const rows = useMemo(() => {
    const theyOwe = [], iOwe = [];
    for (const t of tournaments) {
      const c = computeTournament(t);
      for (const s of c.stakeLines) {
        const inv = investorsById[s.investorId];
        if (!s.buyInPaid) {
          if (t.status !== 'cashed') {
            theyOwe.push({ id: `${t.id}:${s.id}`, tournament: t, stake: s, investor: inv, amount: s.buyInShare, type: 'buyIn' });
          } else if (s.grossPayout < s.buyInShare) {
            theyOwe.push({ id: `${t.id}:${s.id}`, tournament: t, stake: s, investor: inv, amount: s.buyInShare - s.grossPayout, type: 'buyInShortfall' });
          }
        }
        if (t.status === 'cashed' && !s.payoutPaid && s.netPayout > 0) {
          iOwe.push({ id: `${t.id}:${s.id}`, tournament: t, stake: s, investor: inv, amount: s.netPayout, type: 'payout' });
        }
      }
    }
    return { theyOwe, iOwe };
  }, [tournaments, investorsById]);

  const totalTheyOwe = rows.theyOwe.reduce((s, r) => s + r.amount, 0);
  const totalIOwe = rows.iOwe.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="space-y-6 pt-6">
      <SectionHeader kicker="Outstanding" title="Open Ledger" />
      {rows.theyOwe.length === 0 && rows.iOwe.length === 0 ? (
        <EmptyState icon={Wallet} title="ALL SETTLED" subtitle="No open balances." />
      ) : (
        <>
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <div className="text-sm font-black" style={{ color: PALETTE.gold, letterSpacing: '0.15em' }}>OWED TO ME</div>
              <div className="text-lg font-black tabular-nums"
                style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.gold }}>
                {formatMoney(totalTheyOwe, { decimals: 2 })}
              </div>
            </div>
            {rows.theyOwe.length === 0 ? (
              <div className="text-sm p-4 text-center" style={{ color: PALETTE.textMuted, background: PALETTE.surface, border: `1px dashed ${PALETTE.borderDim}` }}>
                Nothing outstanding.
              </div>
            ) : (
              <div className="space-y-2">
                {rows.theyOwe.map((r, i) => (
                  <LedgerRow key={r.id} row={r} direction="in" idx={i}
                    onMarkPaid={() => onUpdateStake(r.tournament.id, r.stake.id, { buyInPaid: true })} />
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <div className="text-sm font-black" style={{ color: PALETTE.pending, letterSpacing: '0.15em' }}>I OWE INVESTORS</div>
              <div className="text-lg font-black tabular-nums"
                style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.pending }}>
                {formatMoney(totalIOwe, { decimals: 2 })}
              </div>
            </div>
            {rows.iOwe.length === 0 ? (
              <div className="text-sm p-4 text-center" style={{ color: PALETTE.textMuted, background: PALETTE.surface, border: `1px dashed ${PALETTE.borderDim}` }}>
                Nothing outstanding.
              </div>
            ) : (
              <div className="space-y-2">
                {rows.iOwe.map((r, i) => (
                  <LedgerRow key={r.id} row={r} direction="out" idx={i}
                    onMarkPaid={() => onUpdateStake(r.tournament.id, r.stake.id, { payoutPaid: true })} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function LedgerRow({ row, direction, onMarkPaid, idx }) {
  const isIn = direction === 'in';
  const color = isIn ? PALETTE.gold : PALETTE.pending;
  const typeLabel = row.type === 'buyIn' ? 'Unpaid buy-in' : row.type === 'buyInShortfall' ? 'Shortfall' : 'Payout owed';
  return (
    <div className="flex items-center gap-3 p-3 anim-fade-in-up"
      style={{
        background: PALETTE.surface, border: `1px solid ${PALETTE.borderDim}`,
        borderLeft: `3px solid ${color}`, animationDelay: `${Math.min(idx, 10) * 30}ms`,
      }}>
      <div className="flex-1 min-w-0">
        <div className="font-bold truncate" style={{ color: PALETTE.text }}>
          {row.investor?.name || <span className="italic" style={{ color: PALETTE.textMuted }}>(deleted)</span>}
          <span style={{ color: PALETTE.textMuted, fontWeight: 400, marginLeft: 6 }}>· {row.stake.percent}%</span>
        </div>
        <div className="text-xs mt-0.5 truncate" style={{ color: PALETTE.textSubtle }}>
          <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{row.tournament.name}</span>
          <span style={{ color: PALETTE.textMuted }}> · {typeLabel}</span>
        </div>
      </div>
      <div className="text-right flex-shrink-0">
        <div className="font-black tabular-nums"
          style={{ fontFamily: "'JetBrains Mono', monospace", color, fontSize: 16 }}>
          {formatMoney(row.amount, { decimals: 2 })}
        </div>
      </div>
      <button onClick={onMarkPaid} className="flex-shrink-0 px-3 py-2 text-xs font-bold"
        style={{ background: color, color: PALETTE.bg, letterSpacing: '0.1em' }}>
        PAID
      </button>
    </div>
  );
}

// ======================================================
// SHARED
// ======================================================
function SectionHeader({ kicker, title }) {
  return (
    <div className="anim-fade-in">
      {kicker && (
        <div className="text-xs font-bold mb-1" style={{ color: PALETTE.textMuted, letterSpacing: '0.3em' }}>
          {kicker.toUpperCase()}
        </div>
      )}
      <h2 className="font-black leading-none"
        style={{ fontFamily: "'Playfair Display', serif", fontSize: 'clamp(32px, 7vw, 48px)', letterSpacing: '-0.03em', color: PALETTE.text }}>
        {title}
      </h2>
    </div>
  );
}

function EmptyState({ icon: Icon, title, subtitle, action }) {
  return (
    <div className="text-center py-12 sm:py-16 px-4 anim-fade-in"
      style={{ background: PALETTE.surface, border: `1px dashed ${PALETTE.border}` }}>
      <Icon className="w-12 h-12 mx-auto mb-4" style={{ color: PALETTE.textMuted }} strokeWidth={1.25} />
      <div className="font-black text-lg"
        style={{ color: PALETTE.textDim, fontFamily: "'Playfair Display', serif", letterSpacing: '-0.01em' }}>
        {title}
      </div>
      <div className="text-sm mt-1 px-4" style={{ color: PALETTE.textSubtle }}>{subtitle}</div>
      {action && (
        <button onClick={action.onClick} className="mt-5 px-5 py-2.5 font-bold text-sm"
          style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}>
          {action.label}
        </button>
      )}
    </div>
  );
}

// ======================================================
// FAB
// ======================================================
function FAB({ setModal, tab }) {
  const primary = tab === 'investors'
    ? { label: 'Add Investor', action: () => setModal({ type: 'addInvestor' }) }
    : { label: 'Add Tournament', action: () => setModal({ type: 'addTournament' }) };
  return (
    <div className="fixed z-30" style={{ bottom: 'max(16px, var(--safe-bottom))', right: 16 }}>
      <button onClick={primary.action}
        className="flex items-center gap-2 px-5 py-3 font-bold text-sm anim-slide-right"
        style={{
          background: PALETTE.gold, color: PALETTE.bg,
          boxShadow: '0 8px 32px rgba(212,175,55,0.35), 0 0 0 1px rgba(212,175,55,0.5)',
          letterSpacing: '0.1em',
        }}>
        <Plus className="w-5 h-5" strokeWidth={3} />
        {primary.label}
      </button>
    </div>
  );
}

// ======================================================
// MODAL SHELL + FORM ATOMS
// ======================================================
function ModalShell({ title, onClose, children, maxWidth = 'max-w-lg' }) {
  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onEsc);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onEsc);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}>
      <div className={`${maxWidth} w-full anim-fade-in-up`} onClick={e => e.stopPropagation()}
        style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ height: 2, background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)` }} />
        <div className="flex items-center justify-between px-5 py-4 border-b sticky top-0 z-10"
          style={{ borderColor: PALETTE.borderDim, background: PALETTE.surface }}>
          <h3 className="text-xl font-black"
            style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}>
            {title}
          </h3>
          <button onClick={onClose} style={{ color: PALETTE.textSubtle, padding: 4 }}><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function FormField({ label, children }) {
  return (
    <div>
      <div className="text-xs font-bold mb-1.5" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>{label}</div>
      {children}
    </div>
  );
}

function Input({ value, onChange, placeholder, type = 'text', autoFocus, prefix, autoComplete }) {
  return (
    <div className="flex items-center" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
      {prefix && <div className="pl-3 pr-1" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>{prefix}</div>}
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete={autoComplete}
        className="w-full px-3 py-2.5 text-base"
        style={{ background: 'transparent', color: PALETTE.text, outline: 'none', border: 'none' }}
      />
    </div>
  );
}

function PasswordInput({ value, onChange, autoComplete, autoFocus }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex items-center" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
      <input
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={e => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        className="w-full px-3 py-2.5 text-base"
        style={{ background: 'transparent', color: PALETTE.text, outline: 'none', border: 'none' }}
      />
      <button type="button" onClick={() => setVisible(v => !v)} className="px-3" style={{ color: PALETTE.textSubtle }}>
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

function PrimaryButton({ children, onClick, disabled, type = 'button' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className="px-5 py-2.5 font-bold text-sm"
      style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em', opacity: disabled ? 0.4 : 1 }}>
      {children}
    </button>
  );
}

function SecondaryButton({ children, onClick, type = 'button' }) {
  return (
    <button type={type} onClick={onClick} className="px-5 py-2.5 font-bold text-sm"
      style={{ background: 'transparent', color: PALETTE.textDim, border: `1px solid ${PALETTE.border}`, letterSpacing: '0.1em' }}>
      {children}
    </button>
  );
}

function ErrorBanner({ message }) {
  if (!message) return null;
  return (
    <div className="flex items-start gap-2 p-3 text-sm"
      style={{ background: `${PALETTE.red}15`, border: `1px solid ${PALETTE.red}`, color: PALETTE.redLight }}>
      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <div>{message}</div>
    </div>
  );
}

// ======================================================
// ADD INVESTOR
// ======================================================
function AddInvestorModal({ existing, onClose, onSubmit }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const submit = () => {
    if (!name.trim()) { setErr('Name required'); return; }
    if (existing.some(i => i.name.toLowerCase() === name.trim().toLowerCase())) { setErr('Already exists'); return; }
    onSubmit({ name: name.trim() });
  };
  return (
    <ModalShell title="New Investor" onClose={onClose}>
      <div className="space-y-4">
        <FormField label="NAME">
          <Input value={name} onChange={(v) => { setName(v); setErr(''); }} placeholder="e.g. Mick" autoFocus />
        </FormField>
        <div className="text-xs" style={{ color: PALETTE.textMuted }}>
          You can set up their login credentials after creating the investor.
        </div>
        <ErrorBanner message={err} />
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onClose}>CANCEL</SecondaryButton>
          <PrimaryButton onClick={submit}>ADD</PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// ADD TOURNAMENT
// ======================================================
function AddTournamentModal({ investors, onClose, onSubmit }) {
  const [name, setName] = useState('');
  const [venue, setVenue] = useState('');
  const [buyIn, setBuyIn] = useState('');
  const [dateStr, setDateStr] = useState(todayISO());
  const [stakes, setStakes] = useState([]);
  const [err, setErr] = useState('');

  const buyInNum = parseMoney(buyIn);
  const totalPercent = stakes.reduce((s, x) => s + (parsePercent(x.percent) || 0), 0);

  const addStakeRow = () => {
    if (investors.length === 0) return;
    const usedIds = new Set(stakes.map(s => s.investorId));
    const next = investors.find(i => !usedIds.has(i.id)) || investors[0];
    setStakes([...stakes, { investorId: next.id, percent: '', buyInPaid: false }]);
  };
  const updateStakeRow = (idx, patch) => {
    setStakes(stakes.map((s, i) => i === idx ? { ...s, ...patch } : s));
  };
  const removeStakeRow = (idx) => {
    setStakes(stakes.filter((_, i) => i !== idx));
  };

  const submit = () => {
    if (!name.trim()) { setErr('Tournament name required'); return; }
    if (buyInNum == null || buyInNum <= 0) { setErr('Buy-in must be positive'); return; }
    if (totalPercent > 100) { setErr(`Stakes add up to ${totalPercent}%. Max is 100%.`); return; }
    const validStakes = [];
    for (const s of stakes) {
      const pct = parsePercent(s.percent);
      if (pct == null || pct <= 0) continue;
      if (!s.investorId) continue;
      validStakes.push({ id: uid('stk'), investorId: s.investorId, percent: pct, buyInPaid: !!s.buyInPaid, payoutPaid: false, notes: '' });
    }
    onSubmit({ name: name.trim(), venue: venue.trim(), buyIn: buyInNum, dateStr, stakes: validStakes });
  };

  return (
    <ModalShell title="New Tournament" onClose={onClose} maxWidth="max-w-xl">
      <div className="space-y-4">
        <FormField label="TOURNAMENT NAME">
          <Input value={name} onChange={(v) => { setName(v); setErr(''); }} placeholder="e.g. Sunday Million" autoFocus />
        </FormField>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="BUY-IN"><Input value={buyIn} onChange={(v) => { setBuyIn(v); setErr(''); }} placeholder="1000" prefix="$" /></FormField>
          <FormField label="DATE"><Input type="date" value={dateStr} onChange={setDateStr} /></FormField>
        </div>
        <FormField label="VENUE (OPTIONAL)"><Input value={venue} onChange={setVenue} placeholder="Crown Melbourne" /></FormField>

        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-bold" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>STAKES (OPTIONAL)</div>
            <div className="text-xs tabular-nums"
              style={{ color: totalPercent > 100 ? PALETTE.red : PALETTE.textMuted, fontFamily: "'JetBrains Mono', monospace" }}>
              {totalPercent}% / 100%
            </div>
          </div>
          {investors.length === 0 ? (
            <div className="text-sm p-3" style={{ background: PALETTE.surfaceDeep, color: PALETTE.textMuted, border: `1px dashed ${PALETTE.border}` }}>
              Add investors first. You can also add stakes later from the tournament view.
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {stakes.map((s, idx) => {
                  const pct = parsePercent(s.percent) || 0;
                  const dollar = buyInNum != null && pct ? buyInNum * pct / 100 : 0;
                  return (
                    <div key={idx} className="p-3" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
                      <div className="flex items-center gap-2">
                        <select value={s.investorId} onChange={e => updateStakeRow(idx, { investorId: e.target.value })}
                          className="flex-1 px-2 py-2 text-sm"
                          style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}>
                          {investors.map(inv => (<option key={inv.id} value={inv.id}>{inv.name}</option>))}
                        </select>
                        <div className="flex items-center" style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}` }}>
                          <input type="number" min="0" max="100" step="0.1"
                            value={s.percent} onChange={e => updateStakeRow(idx, { percent: e.target.value })}
                            placeholder="10" className="text-center tabular-nums"
                            style={{ width: 60, padding: '8px 6px', background: 'transparent', color: PALETTE.text, outline: 'none', border: 'none', fontFamily: "'JetBrains Mono', monospace" }} />
                          <div className="pr-2" style={{ color: PALETTE.textSubtle }}>%</div>
                        </div>
                        <button onClick={() => removeStakeRow(idx)} style={{ color: PALETTE.redLight, padding: 6, opacity: 0.7 }}><X className="w-4 h-4" /></button>
                      </div>
                      <div className="flex items-center justify-between mt-2">
                        <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: PALETTE.textDim }}>
                          <input type="checkbox" checked={s.buyInPaid} onChange={e => updateStakeRow(idx, { buyInPaid: e.target.checked })} style={{ accentColor: PALETTE.gold }} />
                          Buy-in already paid
                        </label>
                        <div className="text-xs tabular-nums" style={{ color: PALETTE.gold, fontFamily: "'JetBrains Mono', monospace" }}>
                          = {formatMoney(dollar, { decimals: 2 })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <button onClick={addStakeRow} className="mt-2 w-full py-2 text-xs font-bold flex items-center justify-center gap-1"
                style={{ background: 'transparent', border: `1px dashed ${PALETTE.border}`, color: PALETTE.textDim, letterSpacing: '0.15em' }}>
                <Plus className="w-3 h-3" strokeWidth={3} /> ADD STAKE
              </button>
            </>
          )}
        </div>

        <ErrorBanner message={err} />
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onClose}>CANCEL</SecondaryButton>
          <PrimaryButton onClick={submit}>CREATE</PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// ADD STAKE
// ======================================================
function AddStakeModal({ investors, existingStakes, onClose, onSubmit }) {
  const usedIds = new Set(existingStakes.map(s => s.investorId));
  const [investorId, setInvestorId] = useState(investors.find(i => !usedIds.has(i.id))?.id || investors[0]?.id || '');
  const [percent, setPercent] = useState('');
  const [buyInPaid, setBuyInPaid] = useState(false);
  const [err, setErr] = useState('');

  const existingPercent = existingStakes.reduce((s, x) => s + (Number(x.percent) || 0), 0);

  const submit = () => {
    const pct = parsePercent(percent);
    if (!investorId) { setErr('Pick an investor'); return; }
    if (pct == null || pct <= 0) { setErr('Enter a percent > 0'); return; }
    if (existingPercent + pct > 100) { setErr(`That takes stakes over 100%.`); return; }
    onSubmit({ investorId, percent: pct, buyInPaid });
  };

  if (investors.length === 0) {
    return (
      <ModalShell title="Add Stake" onClose={onClose}>
        <div className="text-sm mb-4" style={{ color: PALETTE.textDim }}>You need to add an investor first.</div>
        <div className="flex justify-end"><SecondaryButton onClick={onClose}>CLOSE</SecondaryButton></div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title="Add Stake" onClose={onClose}>
      <div className="space-y-4">
        <FormField label="INVESTOR">
          <select value={investorId} onChange={e => setInvestorId(e.target.value)}
            className="w-full px-3 py-2.5"
            style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}>
            {investors.map(i => (
              <option key={i.id} value={i.id} disabled={usedIds.has(i.id)}>
                {i.name}{usedIds.has(i.id) ? ' (already has stake)' : ''}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label={`PERCENT (${existingPercent}% sold · ${100 - existingPercent}% available)`}>
          <div className="flex items-center" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
            <input type="number" min="0" max="100" step="0.1" value={percent}
              onChange={e => { setPercent(e.target.value); setErr(''); }} placeholder="10"
              className="w-full text-center tabular-nums" autoFocus
              style={{ padding: '10px 12px', background: 'transparent', color: PALETTE.text, outline: 'none', border: 'none', fontFamily: "'JetBrains Mono', monospace" }} />
            <div className="pr-3" style={{ color: PALETTE.textSubtle }}>%</div>
          </div>
        </FormField>
        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: PALETTE.textDim }}>
          <input type="checkbox" checked={buyInPaid} onChange={e => setBuyInPaid(e.target.checked)}
            style={{ accentColor: PALETTE.gold, width: 16, height: 16 }} />
          Investor has already paid their buy-in share
        </label>
        <ErrorBanner message={err} />
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onClose}>CANCEL</SecondaryButton>
          <PrimaryButton onClick={submit}>ADD STAKE</PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// SETTLE MODAL
// ======================================================
function SettleModal({ tournament, onClose, onSubmit }) {
  const [mode, setMode] = useState(tournament.status === 'busted' ? 'busted' : 'cashed');
  const [cashout, setCashout] = useState(tournament.cashout ? String(tournament.cashout) : '');
  const [err, setErr] = useState('');

  const cashNum = parseMoney(cashout);
  const c = computeTournament({ ...tournament, status: mode, cashout: cashNum || 0 });

  const submit = () => {
    if (mode === 'cashed') {
      if (cashNum == null || cashNum < 0) { setErr('Enter a cash amount'); return; }
      onSubmit({ status: 'cashed', cashout: cashNum });
    } else {
      onSubmit({ status: 'busted', cashout: 0 });
    }
  };

  return (
    <ModalShell title="Settle Tournament" onClose={onClose}>
      <div className="space-y-4">
        <div className="text-sm" style={{ color: PALETTE.textDim }}>
          <span style={{ fontFamily: "'Playfair Display', serif", fontSize: 18, fontWeight: 900 }}>{tournament.name}</span>
          <span style={{ color: PALETTE.textMuted }}> · buy-in {formatMoney(tournament.buyIn)}</span>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setMode('cashed')} className="flex-1 p-3 font-bold text-sm"
            style={{
              background: mode === 'cashed' ? PALETTE.win : 'transparent',
              color: mode === 'cashed' ? PALETTE.bg : PALETTE.textDim,
              border: `1px solid ${mode === 'cashed' ? PALETTE.win : PALETTE.border}`, letterSpacing: '0.1em',
            }}>CASHED</button>
          <button onClick={() => setMode('busted')} className="flex-1 p-3 font-bold text-sm"
            style={{
              background: mode === 'busted' ? PALETTE.loss : 'transparent',
              color: mode === 'busted' ? PALETTE.text : PALETTE.textDim,
              border: `1px solid ${mode === 'busted' ? PALETTE.loss : PALETTE.border}`, letterSpacing: '0.1em',
            }}>BUSTED</button>
        </div>
        {mode === 'cashed' ? (
          <FormField label="TOTAL CASHOUT">
            <Input value={cashout} onChange={(v) => { setCashout(v); setErr(''); }} placeholder="5000" prefix="$" autoFocus />
          </FormField>
        ) : (
          <div className="text-sm p-3" style={{ background: PALETTE.surfaceDeep, color: PALETTE.textSubtle, border: `1px solid ${PALETTE.borderDim}` }}>
            <strong style={{ color: PALETTE.loss }}>Tough luck.</strong> Investors who paid their buy-in lose it. Those who hadn't still owe you.
          </div>
        )}
        {(mode === 'busted' || (mode === 'cashed' && cashNum != null && cashNum >= 0)) && (
          <div className="p-3 space-y-2" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.borderDim}` }}>
            <div className="text-xs font-bold" style={{ color: PALETTE.textMuted, letterSpacing: '0.2em' }}>PAYOUT PREVIEW</div>
            <div className="flex items-center justify-between text-sm">
              <span style={{ color: PALETTE.textSubtle }}>Your share ({c.mySharePercent}%)</span>
              <span className="tabular-nums font-bold"
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  color: (mode === 'cashed' ? c.myNetPL : -c.myBuyInCost) >= 0 ? PALETTE.win : PALETTE.loss,
                }}>
                {formatMoney(mode === 'cashed' ? c.myNetPL : -c.myBuyInCost, { sign: true, decimals: 2 })}
              </span>
            </div>
            {c.stakeLines.map(s => (
              <div key={s.id} className="flex items-center justify-between text-sm">
                <span style={{ color: PALETTE.textSubtle }}>
                  {s.percent}% stake{s.buyInPaid ? '' : ' (unpaid)'}
                </span>
                <span className="tabular-nums font-bold" style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  color: s.netPayout > 0 ? PALETTE.pending : s.netPayout < 0 ? PALETTE.gold : PALETTE.textMuted,
                }}>
                  {s.netPayout > 0 ? `I owe ${formatMoney(s.netPayout, { decimals: 2 })}` :
                   s.netPayout < 0 ? `They owe ${formatMoney(-s.netPayout, { decimals: 2 })}` :
                   'Settled'}
                </span>
              </div>
            ))}
          </div>
        )}
        <ErrorBanner message={err} />
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onClose}>CANCEL</SecondaryButton>
          <PrimaryButton onClick={submit}>SAVE</PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// CONFIRM
// ======================================================
function ConfirmModal({ message, destructive, onCancel, onConfirm }) {
  return (
    <ModalShell title="Confirm" onClose={onCancel} maxWidth="max-w-sm">
      <div className="space-y-4">
        <div className="flex gap-3 items-start">
          <AlertCircle className="flex-shrink-0 mt-0.5"
            style={{ width: 20, height: 20, color: destructive ? PALETTE.red : PALETTE.pending }} />
          <div className="text-sm" style={{ color: PALETTE.textDim }}>{message}</div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onCancel}>CANCEL</SecondaryButton>
          <button onClick={onConfirm} className="px-5 py-2.5 font-bold text-sm"
            style={{
              background: destructive ? PALETTE.red : PALETTE.gold,
              color: destructive ? PALETTE.text : PALETTE.bg, letterSpacing: '0.1em',
            }}>
            {destructive ? 'DELETE' : 'CONFIRM'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// INVESTOR CREDENTIALS MODAL (owner sets investor login)
// ======================================================
function InvestorCredentialsModal({ investor, existingUsername, onClose, onSubmit, onRemove }) {
  const [username, setUsername] = useState(existingUsername || '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username.trim() || username.trim().length < 3) { setErr('Username must be at least 3 characters'); return; }
    if (password.length < 6) { setErr('Password must be at least 6 characters'); return; }
    if (password !== confirm) { setErr('Passwords don\'t match'); return; }
    setBusy(true);
    try {
      await onSubmit(username.trim(), password);
    } catch (e) {
      setErr(e.message || 'Failed to save');
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try { await onRemove(); } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <ModalShell title={`${investor.name} · Login`} onClose={onClose}>
      <div className="space-y-4">
        <div className="text-sm" style={{ color: PALETTE.textDim }}>
          Create sign-in credentials for <strong style={{ color: PALETTE.text }}>{investor.name}</strong>.
          They'll be able to log in and see only their own stakes — never yours or anyone else's.
        </div>
        {existingUsername && (
          <div className="p-3 text-xs" style={{ background: `${PALETTE.felt}22`, border: `1px solid ${PALETTE.felt}`, color: PALETTE.feltLight }}>
            Current username: <strong>@{existingUsername}</strong>. Setting new credentials will replace the old ones.
          </div>
        )}
        <FormField label="USERNAME">
          <Input value={username} onChange={(v) => { setUsername(v); setErr(''); }} placeholder="e.g. mick_investor" autoComplete="off" />
        </FormField>
        <FormField label={existingUsername ? "NEW PASSWORD" : "PASSWORD"}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" />
        </FormField>
        <FormField label="CONFIRM PASSWORD">
          <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </FormField>
        <div className="p-3 text-xs" style={{ background: PALETTE.surfaceDeep, color: PALETTE.textMuted, border: `1px solid ${PALETTE.borderDim}` }}>
          Write these down somewhere safe — you won't be able to see the password again. Share them with {investor.name} directly.
        </div>
        <ErrorBanner message={err} />
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {existingUsername && (
            <button onClick={remove} disabled={busy}
              className="px-5 py-2.5 font-bold text-sm mr-auto"
              style={{ background: 'transparent', color: PALETTE.redLight, border: `1px solid ${PALETTE.border}`, letterSpacing: '0.1em', opacity: busy ? 0.5 : 1 }}>
              REVOKE ACCESS
            </button>
          )}
          <SecondaryButton onClick={onClose}>CANCEL</SecondaryButton>
          <PrimaryButton onClick={submit} disabled={busy}>{busy ? 'SAVING...' : (existingUsername ? 'UPDATE' : 'SET LOGIN')}</PrimaryButton>
        </div>
      </div>
    </ModalShell>
  );
}

// ======================================================
// OWNER SETTINGS
// ======================================================
function OwnerSettingsModal({ username, onChangePassword, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setErr(''); setSuccess('');
    if (!current || !next) { setErr('Enter current and new password'); return; }
    if (next.length < 6) { setErr('New password must be at least 6 characters'); return; }
    if (next !== confirm) { setErr('Passwords don\'t match'); return; }
    setBusy(true);
    try {
      await onChangePassword(current, next);
      setSuccess('Password updated');
      setCurrent(''); setNext(''); setConfirm('');
      setBusy(false);
    } catch (e) {
      setErr(e.message || 'Failed');
      setBusy(false);
    }
  };

  return (
    <ModalShell title="Account Settings" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="text-xs font-bold mb-1" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>LOGGED IN AS</div>
          <div className="text-lg font-bold" style={{ color: PALETTE.text, fontFamily: "'JetBrains Mono', monospace" }}>
            @{username || '—'}
          </div>
        </div>
        <div className="pt-3 border-t space-y-4" style={{ borderColor: PALETTE.borderDim }}>
          <div className="text-sm font-bold" style={{ color: PALETTE.textDim, letterSpacing: '0.1em' }}>CHANGE PASSWORD</div>
          <FormField label="CURRENT PASSWORD">
            <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" />
          </FormField>
          <FormField label="NEW PASSWORD">
            <PasswordInput value={next} onChange={setNext} autoComplete="new-password" />
          </FormField>
          <FormField label="CONFIRM NEW PASSWORD">
            <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" />
          </FormField>
          {success && (
            <div className="flex items-center gap-2 p-3 text-sm"
              style={{ background: `${PALETTE.win}15`, border: `1px solid ${PALETTE.win}`, color: PALETTE.win }}>
              <Check className="w-4 h-4" /> {success}
            </div>
          )}
          <ErrorBanner message={err} />
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton onClick={onClose}>CLOSE</SecondaryButton>
            <PrimaryButton onClick={submit} disabled={busy}>{busy ? 'SAVING...' : 'UPDATE PASSWORD'}</PrimaryButton>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
