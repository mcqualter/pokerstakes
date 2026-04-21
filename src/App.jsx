import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Users, Plus, X, Trash2, AlertCircle, Check, DollarSign, TrendingUp, TrendingDown,
  ChevronDown, ChevronRight, Edit3, Calendar, MapPin, Trophy, CheckCircle2, Circle,
  Clock, Activity, Wallet, ArrowUpRight, ArrowDownRight, Loader2,
} from 'lucide-react';

// ======================================================
// STAKE — Personal Poker Staking Ledger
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
  // Accents
  felt:        '#046307',  // classic poker felt green
  feltLight:   '#0a8a3a',
  gold:        '#d4af37',  // money
  goldLight:   '#f4cf5e',
  red:         '#b91c1c',
  redLight:    '#ef4444',
  win:         '#22c55e',
  loss:        '#ef4444',
  pending:     '#f59e0b',
};

const STATUSES = {
  open:   { label: 'OPEN',       color: '#60a5fa', desc: 'Tournament in progress or upcoming' },
  cashed: { label: 'CASHED',     color: PALETTE.win,  desc: 'Tournament finished with a cash' },
  busted: { label: 'BUSTED',     color: PALETTE.loss, desc: 'Tournament finished, no cash' },
};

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
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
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
// STORAGE
// ======================================================

const API_URL = '/api/ledger';
const CACHE_KEY = 'stake:cache';

async function apiLoad() {
  const res = await fetch(API_URL);
  if (!res.ok) throw new Error(`Load failed: ${res.status}`);
  return await res.json();
}
async function apiSave(state) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (!res.ok) throw new Error(`Save failed: ${res.status}`);
  return await res.json();
}
function cacheSave(s) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(s)); } catch {} }
function cacheLoad() {
  try { const v = localStorage.getItem(CACHE_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}

// ======================================================
// COMPUTED HELPERS
// ======================================================

// For a given tournament, compute financial summary
function computeTournament(t) {
  const buyIn = Number(t.buyIn) || 0;
  const expenses = Number(t.expenses) || 0;
  const cashout = t.status === 'cashed' ? (Number(t.cashout) || 0) : 0;
  const stakes = t.stakes || [];

  // Total % sold to investors
  const percentSold = stakes.reduce((s, st) => s + (Number(st.percent) || 0), 0);

  // Total investor buy-in contributions (face value)
  const totalBuyInOwed = stakes.reduce((s, st) => s + (buyIn * (Number(st.percent) || 0) / 100), 0);
  const totalBuyInPaid = stakes.filter(st => st.buyInPaid)
    .reduce((s, st) => s + (buyIn * (Number(st.percent) || 0) / 100), 0);
  const totalBuyInUnpaid = totalBuyInOwed - totalBuyInPaid;

  // Payout: only if cashed. Investor gets % of cashout.
  const stakeLines = stakes.map(st => {
    const pct = Number(st.percent) || 0;
    const buyInShare = buyIn * pct / 100;
    const grossPayout = t.status === 'cashed' ? cashout * pct / 100 : 0;
    // Net settlement logic:
    // If investor paid buy-in: we owe them grossPayout
    // If investor hasn't paid: we owe them (grossPayout - buyInShare)
    //   If this is negative (e.g. busted), they owe us their unpaid buy-in
    const netPayout = st.buyInPaid ? grossPayout : grossPayout - buyInShare;
    return {
      ...st,
      percent: pct,
      buyInShare,
      grossPayout,
      netPayout, // positive = we owe them; negative = they owe us
    };
  });

  // Your own take: what's left for you
  const mySharePercent = Math.max(0, 100 - percentSold);
  const myShareCashout = cashout * mySharePercent / 100;
  // Your buy-in cost = buyIn × (your share %) + full expenses
  const myBuyInCost = buyIn * mySharePercent / 100;
  const myNetPL = myShareCashout - myBuyInCost - expenses;

  return {
    buyIn, cashout, expenses, percentSold,
    totalBuyInOwed, totalBuyInPaid, totalBuyInUnpaid,
    stakeLines,
    mySharePercent, myShareCashout, myBuyInCost, myNetPL,
  };
}

// Per-investor summary across all tournaments
function computeInvestorSummary(investor, tournaments) {
  let owesMeBuyIn = 0;   // money investor hasn't paid me (open + busted)
  let iOwePayout = 0;    // money I owe investor from cashes
  let totalInvested = 0; // lifetime buy-in contributions
  let totalReturned = 0; // lifetime gross payouts to them
  let openTournaments = 0;

  for (const t of tournaments) {
    const c = computeTournament(t);
    for (const st of c.stakeLines) {
      if (st.investorId !== investor.id) continue;

      // Buy-in
      if (!st.buyInPaid) {
        // If cashed and grossPayout > buyInShare, the payout will net it out — don't double-count
        if (t.status === 'cashed' && st.grossPayout >= st.buyInShare) {
          // netPayout already accounts for this
        } else {
          owesMeBuyIn += st.buyInShare;
        }
      }

      // Payout
      if (t.status === 'cashed' && !st.payoutPaid) {
        iOwePayout += Math.max(0, st.netPayout);
      }

      if (t.status === 'cashed' && st.buyInPaid) {
        totalInvested += st.buyInShare;
      } else if (t.status !== 'open' && st.buyInPaid) {
        totalInvested += st.buyInShare;
      } else if (t.status === 'open' && st.buyInPaid) {
        totalInvested += st.buyInShare;
      }

      if (t.status === 'cashed') {
        totalReturned += st.grossPayout;
      }

      if (t.status === 'open') openTournaments += 1;
    }
  }

  return {
    owesMeBuyIn, iOwePayout, totalInvested, totalReturned,
    netROI: totalInvested > 0 ? (totalReturned - totalInvested) / totalInvested : 0,
    openTournaments,
  };
}

// ======================================================
// MAIN
// ======================================================

export default function StakeApp() {
  const [investors, setInvestors] = useState([]);
  const [tournaments, setTournaments] = useState([]);
  const [tab, setTab] = useState('tournaments');
  const [modal, setModal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState('idle');

  const stateRef = useRef({ investors: [], tournaments: [] });
  useEffect(() => { stateRef.current = { investors, tournaments }; }, [investors, tournaments]);

  const applyState = (s) => {
    setInvestors(s.investors || []);
    setTournaments(s.tournaments || []);
    stateRef.current = { investors: s.investors || [], tournaments: s.tournaments || [] };
  };

  // Initial load
  useEffect(() => {
    (async () => {
      const cached = cacheLoad();
      if (cached) applyState(cached);
      try {
        const fresh = await apiLoad();
        applyState(fresh);
        cacheSave(fresh);
        setSaveStatus('saved');
      } catch (e) {
        console.error('Load failed', e);
        setSaveStatus(cached ? 'offline' : 'error');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Auto-poll every 60s
  useEffect(() => {
    const tick = async () => {
      if (document.hidden) return;
      try {
        const fresh = await apiLoad();
        const current = JSON.stringify(stateRef.current);
        const incoming = JSON.stringify(fresh);
        if (current !== incoming) { applyState(fresh); cacheSave(fresh); }
      } catch {}
    };
    const t = setInterval(tick, 60000);
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  const persist = async (patch) => {
    const next = { ...stateRef.current, ...patch };
    if ('investors' in patch)   setInvestors(next.investors);
    if ('tournaments' in patch) setTournaments(next.tournaments);
    stateRef.current = next;
    cacheSave(next);
    setSaveStatus('saving');
    try { await apiSave(next); setSaveStatus('saved'); }
    catch (e) { console.error('Save failed', e); setSaveStatus('error'); }
  };

  const refresh = async () => {
    setSaveStatus('saving');
    try {
      const fresh = await apiLoad();
      applyState(fresh); cacheSave(fresh);
      setSaveStatus('saved');
    } catch { setSaveStatus('error'); }
  };

  // ===== Handlers =====
  const addInvestor = async (name) => {
    await persist({ investors: [...investors, { id: uid('inv'), name, createdAt: Date.now() }] });
  };
  const deleteInvestor = async (id) => {
    // Remove from all stakes too, keeping just the name-deleted tag
    const newTournaments = tournaments.map(t => ({
      ...t,
      stakes: (t.stakes || []).filter(s => s.investorId !== id),
    }));
    await persist({
      investors: investors.filter(i => i.id !== id),
      tournaments: newTournaments,
    });
  };
  const renameInvestor = async (id, name) => {
    await persist({ investors: investors.map(i => i.id === id ? { ...i, name } : i) });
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
    await persist({ tournaments: [...tournaments, tourney] });
  };
  const updateTournament = async (id, patch) => {
    await persist({
      tournaments: tournaments.map(t => t.id === id ? { ...t, ...patch } : t),
    });
  };
  const deleteTournament = async (id) => {
    await persist({ tournaments: tournaments.filter(t => t.id !== id) });
  };
  const addStakeToTournament = async (tournamentId, stake) => {
    const tournament = tournaments.find(t => t.id === tournamentId);
    if (!tournament) return;
    const newStake = {
      id: uid('stk'),
      investorId: stake.investorId,
      percent: Number(stake.percent) || 0,
      buyInPaid: !!stake.buyInPaid,
      payoutPaid: false,
      notes: stake.notes || '',
      createdAt: Date.now(),
    };
    await updateTournament(tournamentId, { stakes: [...(tournament.stakes || []), newStake] });
  };
  const updateStake = async (tournamentId, stakeId, patch) => {
    const tournament = tournaments.find(t => t.id === tournamentId);
    if (!tournament) return;
    const newStakes = (tournament.stakes || []).map(s => s.id === stakeId ? { ...s, ...patch } : s);
    await updateTournament(tournamentId, { stakes: newStakes });
  };
  const deleteStake = async (tournamentId, stakeId) => {
    const tournament = tournaments.find(t => t.id === tournamentId);
    if (!tournament) return;
    const newStakes = (tournament.stakes || []).filter(s => s.id !== stakeId);
    await updateTournament(tournamentId, { stakes: newStakes });
  };

  const settleTournament = async (id, { cashout, status }) => {
    await updateTournament(id, {
      status,
      cashout: status === 'cashed' ? (Number(cashout) || 0) : 0,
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
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
    >
      <FontLoader />
      <Backdrop />
      <Header tab={tab} setTab={setTab} saveStatus={saveStatus} onRefresh={refresh} />

      <main className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-2 pb-40">
        {tab === 'tournaments' && (
          <TournamentsView
            tournaments={tournaments}
            investorsById={investorsById}
            investors={investors}
            setModal={setModal}
            onAddStake={addStakeToTournament}
            onUpdateStake={updateStake}
            onDeleteStake={deleteStake}
            onSettle={settleTournament}
            onDeleteTournament={deleteTournament}
            onUpdateTournament={updateTournament}
          />
        )}
        {tab === 'investors' && (
          <InvestorsView
            investors={investors}
            tournaments={tournaments}
            setModal={setModal}
            onDelete={deleteInvestor}
            onRename={renameInvestor}
          />
        )}
        {tab === 'ledger' && (
          <LedgerView
            tournaments={tournaments}
            investorsById={investorsById}
            investors={investors}
            onUpdateStake={updateStake}
          />
        )}
      </main>

      <FAB tab={tab} setModal={setModal} />

      {modal?.type === 'addInvestor' && (
        <AddInvestorModal
          existing={investors}
          onClose={() => setModal(null)}
          onSubmit={async (d) => { await addInvestor(d.name); setModal(null); }}
        />
      )}
      {modal?.type === 'addTournament' && (
        <AddTournamentModal
          investors={investors}
          onAddInvestor={async (name) => { await addInvestor(name); }}
          onClose={() => setModal(null)}
          onSubmit={async (d) => { await addTournament(d); setModal(null); }}
        />
      )}
      {modal?.type === 'settle' && (
        <SettleModal
          tournament={modal.tournament}
          onClose={() => setModal(null)}
          onSubmit={async (d) => { await settleTournament(modal.tournament.id, d); setModal(null); }}
        />
      )}
      {modal?.type === 'addStake' && (
        <AddStakeModal
          investors={investors}
          existingStakes={modal.tournament.stakes || []}
          onAddInvestor={async (name) => { await addInvestor(name); }}
          onClose={() => setModal(null)}
          onSubmit={async (d) => { await addStakeToTournament(modal.tournament.id, d); setModal(null); }}
        />
      )}
      {modal?.type === 'confirm' && (
        <ConfirmModal
          message={modal.message}
          destructive={modal.destructive}
          onCancel={() => setModal(null)}
          onConfirm={async () => { await modal.onConfirm(); setModal(null); }}
        />
      )}
    </div>
  );
}

// ======================================================
// FONT LOADER
// ======================================================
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
// BACKDROP
// ======================================================
function Backdrop() {
  return (
    <>
      <div className="fixed top-0 left-0 right-0 z-50" style={{
        height: 2,
        background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)`,
      }} />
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
        <div style={{
          fontFamily: "'Playfair Display', serif",
          fontSize: 48, fontWeight: 900, color: PALETTE.gold, letterSpacing: '-0.02em',
        }}>STAKE</div>
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: PALETTE.textSubtle }} />
      </div>
    </div>
  );
}

// ======================================================
// HEADER
// ======================================================
function Header({ tab, setTab, saveStatus, onRefresh }) {
  const tabs = [
    { id: 'tournaments', label: 'Tournaments', short: 'Events',   icon: Trophy },
    { id: 'investors',   label: 'Investors',   short: 'People',   icon: Users },
    { id: 'ledger',      label: 'Open Ledger', short: 'Ledger',   icon: Wallet },
  ];

  return (
    <header
      className="relative z-10 border-b"
      style={{ borderColor: PALETTE.borderDim, background: 'rgba(10,10,10,0.88)', backdropFilter: 'blur(12px)' }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between gap-3 py-4 sm:py-5">
          <div className="flex items-center gap-3 min-w-0">
            {/* Card suit mark */}
            <div className="relative flex-shrink-0" style={{ width: 44, height: 44 }}>
              <div className="absolute inset-0 flex items-center justify-center" style={{
                background: PALETTE.felt,
                borderRadius: 6,
                boxShadow: `0 0 20px rgba(4,99,7,0.5), inset 0 1px 0 rgba(255,255,255,0.1)`,
              }}>
                <span style={{ color: PALETTE.goldLight, fontSize: 22, fontWeight: 900, fontFamily: "'Playfair Display', serif" }}>♠</span>
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate" style={{ color: PALETTE.textMuted, letterSpacing: '0.3em' }}>
                PERSONAL LEDGER
              </div>
              <h1
                className="text-2xl sm:text-3xl font-black leading-none truncate"
                style={{
                  fontFamily: "'Playfair Display', serif",
                  letterSpacing: '-0.03em',
                  color: PALETTE.gold,
                }}
              >
                STAKE
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <SyncIndicator status={saveStatus} onRefresh={onRefresh} />
          </div>
        </div>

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
      </div>
    </header>
  );
}

function SyncIndicator({ status, onRefresh }) {
  const cfg = {
    idle:    { dot: PALETTE.textMuted, label: '' },
    saving:  { dot: PALETTE.pending,   label: 'SAVING',  pulse: true },
    saved:   { dot: PALETTE.win,       label: 'SAVED'  },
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
// TOURNAMENTS VIEW
// ======================================================
function TournamentsView({
  tournaments, investors, investorsById,
  setModal, onAddStake, onUpdateStake, onDeleteStake,
  onSettle, onDeleteTournament, onUpdateTournament,
}) {
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState({});

  const sorted = useMemo(() => {
    const statusOrder = { open: 0, cashed: 1, busted: 2 };
    return [...tournaments].sort((a, b) => {
      if (a.status !== b.status) return statusOrder[a.status] - statusOrder[b.status];
      return b.dateStr.localeCompare(a.dateStr);
    });
  }, [tournaments]);

  const filtered = useMemo(() => {
    if (filter === 'all') return sorted;
    return sorted.filter(t => t.status === filter);
  }, [sorted, filter]);

  // Summary totals
  const summary = useMemo(() => {
    let totalBuyIns = 0, totalCashouts = 0, openCount = 0;
    let totalOwedToMe = 0, totalOwedByMe = 0, myNetPL = 0;
    for (const t of tournaments) {
      const c = computeTournament(t);
      totalBuyIns += c.buyIn;
      totalCashouts += c.cashout;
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
    return { totalBuyIns, totalCashouts, openCount, totalOwedToMe, totalOwedByMe, myNetPL };
  }, [tournaments]);

  return (
    <div className="space-y-6 pt-6">
      <SectionHeader kicker="Personal Ledger" title="Tournaments" />

      {tournaments.length > 0 && (
        <SummaryGrid summary={summary} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <FilterPill label={`All (${tournaments.length})`}       active={filter === 'all'}    onClick={() => setFilter('all')} />
        <FilterPill label={`Open (${summary.openCount})`}        active={filter === 'open'}   onClick={() => setFilter('open')}    dot={STATUSES.open.color} />
        <FilterPill label="Cashed"  active={filter === 'cashed'} onClick={() => setFilter('cashed')} dot={STATUSES.cashed.color} />
        <FilterPill label="Busted"  active={filter === 'busted'} onClick={() => setFilter('busted')} dot={STATUSES.busted.color} />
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
              key={t.id}
              tournament={t}
              investorsById={investorsById}
              investors={investors}
              expanded={!!expanded[t.id]}
              onToggle={() => setExpanded(e => ({ ...e, [t.id]: !e[t.id] }))}
              onAddStake={() => setModal({ type: 'addStake', tournament: t })}
              onUpdateStake={onUpdateStake}
              onDeleteStake={onDeleteStake}
              onSettle={() => setModal({ type: 'settle', tournament: t })}
              onReopenSettle={() => setModal({ type: 'settle', tournament: t })}
              onDelete={() => setModal({
                type: 'confirm',
                destructive: true,
                message: `Delete "${t.name}"? All stakes and payout records for this tournament will be removed.`,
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

function SummaryGrid({ summary }) {
  const pillars = [
    {
      label: 'Total P/L',
      value: formatMoney(summary.myNetPL, { sign: true }),
      color: summary.myNetPL >= 0 ? PALETTE.win : PALETTE.loss,
      icon: summary.myNetPL >= 0 ? TrendingUp : TrendingDown,
    },
    {
      label: 'Owed to me',
      value: formatMoney(summary.totalOwedToMe),
      color: summary.totalOwedToMe > 0 ? PALETTE.gold : PALETTE.textMuted,
      sub: 'investor buy-ins unpaid',
      icon: ArrowDownRight,
    },
    {
      label: 'I owe investors',
      value: formatMoney(summary.totalOwedByMe),
      color: summary.totalOwedByMe > 0 ? PALETTE.pending : PALETTE.textMuted,
      sub: 'unpaid payouts',
      icon: ArrowUpRight,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {pillars.map((p, i) => {
        const Icon = p.icon;
        return (
          <div
            key={p.label}
            className="p-4 sm:p-5 anim-fade-in-up relative overflow-hidden"
            style={{
              background: PALETTE.surface,
              border: `1px solid ${PALETTE.borderDim}`,
              borderTop: `2px solid ${p.color}`,
              animationDelay: `${i * 60}ms`,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold mb-1" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>
                  {p.label.toUpperCase()}
                </div>
                <div
                  className="font-black tabular-nums leading-none"
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 'clamp(24px, 5vw, 32px)',
                    color: p.color,
                  }}
                >
                  {p.value}
                </div>
                {p.sub && (
                  <div className="text-xs mt-2" style={{ color: PALETTE.textMuted, letterSpacing: '0.05em' }}>
                    {p.sub}
                  </div>
                )}
              </div>
              <Icon className="w-5 h-5 flex-shrink-0" style={{ color: p.color, opacity: 0.7 }} />
            </div>
          </div>
        );
      })}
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

// ======================================================
// TOURNAMENT CARD
// ======================================================
function TournamentCard({
  tournament, investorsById, investors, expanded, onToggle,
  onAddStake, onUpdateStake, onDeleteStake,
  onSettle, onDelete, setModal, idx,
}) {
  const c = computeTournament(tournament);
  const status = STATUSES[tournament.status] || STATUSES.open;
  const hasStakes = (tournament.stakes || []).length > 0;

  return (
    <div
      className="anim-fade-in-up"
      style={{
        background: PALETTE.surface,
        border: `1px solid ${PALETTE.borderDim}`,
        borderLeft: `3px solid ${status.color}`,
        animationDelay: `${Math.min(idx, 8) * 50}ms`,
      }}
    >
      {/* Header row */}
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 p-4 text-left"
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="text-xs font-bold px-2 py-0.5"
              style={{
                background: `${status.color}22`,
                color: status.color,
                letterSpacing: '0.2em',
              }}
            >
              {status.label}
            </span>
            {tournament.status === 'cashed' && (
              <span
                className="text-xs font-bold tabular-nums"
                style={{
                  color: c.myNetPL >= 0 ? PALETTE.win : PALETTE.loss,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {formatMoney(c.myNetPL, { sign: true })}
              </span>
            )}
          </div>
          <div
            className="text-lg sm:text-xl font-black truncate mt-1"
            style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}
          >
            {tournament.name}
          </div>
          <div className="text-xs mt-1 flex flex-wrap gap-x-3 gap-y-0.5" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
            <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{formatDateDMY(tournament.dateStr)}</span>
            {tournament.venue && <span className="flex items-center gap-1 truncate"><MapPin className="w-3 h-3" />{tournament.venue}</span>}
            <span>
              <span style={{ color: PALETTE.textMuted }}>Buy-in:</span>{' '}
              <span style={{ color: PALETTE.text, fontWeight: 600 }}>{formatMoney(c.buyIn)}</span>
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {tournament.status === 'cashed' && (
            <div className="text-right hidden sm:block">
              <div className="text-xs font-bold" style={{ color: PALETTE.textSubtle, letterSpacing: '0.15em' }}>CASH</div>
              <div className="text-lg font-black tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.gold }}>
                {formatMoney(c.cashout)}
              </div>
            </div>
          )}
          <div
            className="transition-transform flex-shrink-0"
            style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)', color: PALETTE.textSubtle }}
          >
            <ChevronDown className="w-5 h-5" />
          </div>
        </div>
      </button>

      {/* Stakes preview when collapsed */}
      {!expanded && hasStakes && (
        <div className="px-4 pb-3 flex items-center gap-2 flex-wrap text-xs">
          <span style={{ color: PALETTE.textMuted, letterSpacing: '0.15em', fontWeight: 700 }}>STAKES</span>
          {c.stakeLines.slice(0, 4).map(s => {
            const inv = investorsById[s.investorId];
            return (
              <span
                key={s.id}
                className="px-2 py-0.5 tabular-nums"
                style={{
                  background: PALETTE.surface2,
                  color: PALETTE.textDim,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {inv?.name || '—'} · {s.percent}%
              </span>
            );
          })}
          {c.stakeLines.length > 4 && (
            <span style={{ color: PALETTE.textMuted }}>+{c.stakeLines.length - 4} more</span>
          )}
          <span style={{ color: PALETTE.textMuted }}>· {c.percentSold}% sold</span>
        </div>
      )}

      {/* Expanded body */}
      {expanded && (
        <div className="border-t anim-fade-in" style={{ borderColor: PALETTE.borderDim }}>
          {/* Financial summary */}
          <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3" style={{ background: PALETTE.surfaceDeep }}>
            <MiniStat label="Buy-in"       value={formatMoney(c.buyIn)} />
            <MiniStat label="Sold"         value={`${c.percentSold}%`} sub={`you keep ${c.mySharePercent}%`} />
            <MiniStat label="Cash"         value={tournament.status === 'cashed' ? formatMoney(c.cashout) : '—'} highlight={tournament.status === 'cashed'} />
            <MiniStat
              label="Your P/L"
              value={tournament.status === 'open' ? '—' : formatMoney(tournament.status === 'cashed' ? c.myNetPL : -c.myBuyInCost - c.expenses, { sign: true })}
              color={
                tournament.status === 'open' ? PALETTE.textMuted :
                (tournament.status === 'cashed' ? c.myNetPL : -c.myBuyInCost - c.expenses) >= 0 ? PALETTE.win : PALETTE.loss
              }
            />
          </div>

          {/* Stakes list */}
          <div className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>
                STAKES {hasStakes && `(${c.stakeLines.length})`}
              </div>
              <button
                onClick={onAddStake}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-bold"
                style={{ background: PALETTE.surface2, color: PALETTE.gold, border: `1px solid ${PALETTE.border}` }}
              >
                <Plus className="w-3 h-3" strokeWidth={3} /> Stake
              </button>
            </div>
            {!hasStakes ? (
              <div className="text-sm py-3 text-center" style={{ color: PALETTE.textMuted }}>
                No stakes sold — you're on your own dime. Add one above.
              </div>
            ) : (
              c.stakeLines.map((s, i) => (
                <StakeRow
                  key={s.id}
                  stake={s}
                  investor={investorsById[s.investorId]}
                  tournament={tournament}
                  onTogglePaid={(field) => onUpdateStake(tournament.id, s.id, { [field]: !s[field] })}
                  onDelete={() => setModal({
                    type: 'confirm',
                    destructive: true,
                    message: `Remove this stake from ${tournament.name}?`,
                    onConfirm: () => onDeleteStake(tournament.id, s.id),
                  })}
                />
              ))
            )}
          </div>

          {/* Actions */}
          <div className="p-4 flex flex-wrap gap-2 border-t" style={{ borderColor: PALETTE.borderDim }}>
            {tournament.status === 'open' ? (
              <button
                onClick={onSettle}
                className="flex items-center gap-2 px-4 py-2 text-sm font-bold"
                style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}
              >
                <CheckCircle2 className="w-4 h-4" /> Settle Tournament
              </button>
            ) : (
              <button
                onClick={onSettle}
                className="flex items-center gap-2 px-4 py-2 text-sm font-bold"
                style={{ background: 'transparent', color: PALETTE.textDim, border: `1px solid ${PALETTE.border}` }}
              >
                <Edit3 className="w-4 h-4" /> Edit Result
              </button>
            )}
            <button
              onClick={onDelete}
              className="flex items-center gap-2 px-4 py-2 text-sm font-bold ml-auto"
              style={{ background: 'transparent', color: PALETTE.redLight, border: `1px solid ${PALETTE.border}` }}
            >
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
      <div
        className="text-lg sm:text-xl font-black tabular-nums leading-none"
        style={{
          fontFamily: "'JetBrains Mono', monospace",
          color: color || (highlight ? PALETTE.gold : PALETTE.text),
        }}
      >
        {value}
      </div>
      {sub && (
        <div className="text-xs mt-1" style={{ color: PALETTE.textMuted }}>
          {sub}
        </div>
      )}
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
    <div
      className="p-3"
      style={{
        background: PALETTE.surface2,
        border: `1px solid ${PALETTE.borderDim}`,
      }}
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <div className="font-bold truncate" style={{ color: PALETTE.text }}>
              {investor?.name || <span className="italic" style={{ color: PALETTE.textMuted }}>(deleted investor)</span>}
            </div>
            <div className="text-sm tabular-nums" style={{ color: PALETTE.gold, fontFamily: "'JetBrains Mono', monospace" }}>
              {stake.percent}%
            </div>
          </div>
          <div className="text-xs mt-1" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
            <span>Owes for buy-in: <span style={{ color: PALETTE.text, fontWeight: 600 }}>{formatMoney(stake.buyInShare, { decimals: 2 })}</span></span>
            {isCashed && (
              <>
                <span style={{ color: PALETTE.textMuted }}> · </span>
                <span>Payout share: <span style={{ color: PALETTE.gold, fontWeight: 600 }}>{formatMoney(stake.grossPayout, { decimals: 2 })}</span></span>
              </>
            )}
          </div>
        </div>
        <button
          onClick={onDelete}
          className="p-1 flex-shrink-0"
          style={{ color: PALETTE.redLight, opacity: 0.5 }}
          title="Remove stake"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Payment toggles */}
      <div className="flex flex-wrap gap-2">
        <PaymentToggle
          label="Buy-in paid"
          checked={stake.buyInPaid}
          amount={formatMoney(stake.buyInShare, { decimals: 2 })}
          onClick={() => onTogglePaid('buyInPaid')}
        />
        {isCashed && stake.netPayout > 0 && (
          <PaymentToggle
            label="Payout sent"
            checked={stake.payoutPaid}
            amount={formatMoney(stake.netPayout, { decimals: 2 })}
            onClick={() => onTogglePaid('payoutPaid')}
            gold
          />
        )}
      </div>

      {isCashed && (
        <div
          className="mt-3 pt-3 text-xs font-bold tabular-nums"
          style={{ borderTop: `1px solid ${PALETTE.borderDim}`, color: netColor, fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.1em' }}
        >
          NET: {netLabel}
          {!stake.buyInPaid && (
            <span className="ml-2" style={{ color: PALETTE.textMuted, fontWeight: 400 }}>
              (buy-in netted from payout)
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function PaymentToggle({ label, checked, amount, onClick, gold }) {
  const activeColor = gold ? PALETTE.gold : PALETTE.win;
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-2 px-3 py-2 text-xs font-semibold transition-colors flex-1 min-w-[140px]"
      style={{
        background: checked ? `${activeColor}15` : PALETTE.surfaceDeep,
        color: checked ? activeColor : PALETTE.textDim,
        border: `1px solid ${checked ? activeColor : PALETTE.border}`,
      }}
    >
      {checked ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <Circle className="w-4 h-4 flex-shrink-0" />}
      <span className="flex-1 text-left">{label}</span>
      <span className="tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace" }}>{amount}</span>
    </button>
  );
}

// ======================================================
// INVESTORS VIEW
// ======================================================
function InvestorsView({ investors, tournaments, setModal, onDelete, onRename }) {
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
      {investors.length === 0 ? (
        <EmptyState
          icon={Users}
          title="NO INVESTORS YET"
          subtitle="Add your first investor to start selling stakes."
          action={{ label: 'Add Investor', onClick: () => setModal({ type: 'addInvestor' }) }}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {summaries.map(({ investor, ...s }, idx) => {
            const isEditing = editingId === investor.id;
            return (
              <div
                key={investor.id}
                className="p-4 sm:p-5 anim-fade-in-up"
                style={{
                  background: PALETTE.surface,
                  border: `1px solid ${PALETTE.borderDim}`,
                  animationDelay: `${Math.min(idx, 10) * 40}ms`,
                }}
              >
                <div className="flex items-start justify-between gap-2 mb-3">
                  {isEditing ? (
                    <input
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      className="flex-1 px-2 py-1 font-bold text-lg"
                      style={{ background: PALETTE.surface2, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}
                      autoFocus
                    />
                  ) : (
                    <div
                      className="text-xl font-black truncate"
                      style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}
                    >
                      {investor.name}
                    </div>
                  )}
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {isEditing ? (
                      <>
                        <button
                          onClick={async () => { if (editName.trim()) { await onRename(investor.id, editName.trim()); setEditingId(null); } }}
                          className="px-2 py-1 text-xs font-bold"
                          style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}
                        >SAVE</button>
                        <button
                          onClick={() => setEditingId(null)}
                          style={{ color: PALETTE.textMuted, padding: 4 }}
                        ><X className="w-4 h-4" /></button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => { setEditingId(investor.id); setEditName(investor.name); }}
                          style={{ color: PALETTE.textMuted, padding: 4 }}
                          title="Rename"
                        ><Edit3 className="w-4 h-4" /></button>
                        <button
                          onClick={() => setModal({
                            type: 'confirm',
                            destructive: true,
                            message: `Delete ${investor.name}? All their stakes across all tournaments will also be removed.`,
                            onConfirm: () => onDelete(investor.id),
                          })}
                          style={{ color: PALETTE.redLight, padding: 4, opacity: 0.7 }}
                          title="Delete"
                        ><Trash2 className="w-4 h-4" /></button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <InvestorStat
                    label="Owes me"
                    value={formatMoney(s.owesMeBuyIn, { decimals: 2 })}
                    color={s.owesMeBuyIn > 0 ? PALETTE.gold : PALETTE.textMuted}
                  />
                  <InvestorStat
                    label="I owe"
                    value={formatMoney(s.iOwePayout, { decimals: 2 })}
                    color={s.iOwePayout > 0 ? PALETTE.pending : PALETTE.textMuted}
                  />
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
          <button
            onClick={() => setModal({ type: 'addInvestor' })}
            className="p-5 flex flex-col items-center justify-center transition-colors hover:bg-white/5"
            style={{ background: 'transparent', border: `1px dashed ${PALETTE.border}`, minHeight: 140 }}
          >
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
// LEDGER VIEW (open balances)
// ======================================================
function LedgerView({ tournaments, investorsById, investors, onUpdateStake }) {
  // Build two lists: outstanding owed-to-me, and outstanding I-owe
  const rows = useMemo(() => {
    const theyOwe = []; // buy-in unpaid
    const iOwe = [];    // payout unpaid
    for (const t of tournaments) {
      const c = computeTournament(t);
      for (const s of c.stakeLines) {
        const inv = investorsById[s.investorId];
        // they owe me: unpaid buy-in AND (not cashed, OR cashed but payout doesn't cover it)
        if (!s.buyInPaid) {
          if (t.status !== 'cashed') {
            theyOwe.push({
              id: `${t.id}:${s.id}`,
              tournament: t, stake: s, investor: inv,
              amount: s.buyInShare,
              type: 'buyIn',
            });
          } else if (s.grossPayout < s.buyInShare) {
            // They still owe the difference
            theyOwe.push({
              id: `${t.id}:${s.id}`,
              tournament: t, stake: s, investor: inv,
              amount: s.buyInShare - s.grossPayout,
              type: 'buyInShortfall',
            });
          }
        }
        if (t.status === 'cashed' && !s.payoutPaid && s.netPayout > 0) {
          iOwe.push({
            id: `${t.id}:${s.id}`,
            tournament: t, stake: s, investor: inv,
            amount: s.netPayout,
            type: 'payout',
          });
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
        <EmptyState
          icon={Wallet}
          title="ALL SETTLED"
          subtitle="No open balances. Everything paid, everything collected."
        />
      ) : (
        <>
          {/* Owed to me */}
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <div className="text-sm font-black" style={{ color: PALETTE.gold, letterSpacing: '0.15em' }}>
                OWED TO ME
              </div>
              <div className="text-lg font-black tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.gold }}>
                {formatMoney(totalTheyOwe, { decimals: 2 })}
              </div>
            </div>
            {rows.theyOwe.length === 0 ? (
              <div className="text-sm p-4 text-center" style={{ color: PALETTE.textMuted, background: PALETTE.surface, border: `1px dashed ${PALETTE.borderDim}` }}>
                Nothing outstanding in this direction.
              </div>
            ) : (
              <div className="space-y-2">
                {rows.theyOwe.map((r, i) => (
                  <LedgerRow
                    key={r.id} row={r} direction="in"
                    idx={i}
                    onMarkPaid={() => onUpdateStake(r.tournament.id, r.stake.id, { buyInPaid: true })}
                  />
                ))}
              </div>
            )}
          </div>

          {/* I owe them */}
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <div className="text-sm font-black" style={{ color: PALETTE.pending, letterSpacing: '0.15em' }}>
                I OWE INVESTORS
              </div>
              <div className="text-lg font-black tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace", color: PALETTE.pending }}>
                {formatMoney(totalIOwe, { decimals: 2 })}
              </div>
            </div>
            {rows.iOwe.length === 0 ? (
              <div className="text-sm p-4 text-center" style={{ color: PALETTE.textMuted, background: PALETTE.surface, border: `1px dashed ${PALETTE.borderDim}` }}>
                Nothing outstanding in this direction.
              </div>
            ) : (
              <div className="space-y-2">
                {rows.iOwe.map((r, i) => (
                  <LedgerRow
                    key={r.id} row={r} direction="out"
                    idx={i}
                    onMarkPaid={() => onUpdateStake(r.tournament.id, r.stake.id, { payoutPaid: true })}
                  />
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
  const typeLabel =
    row.type === 'buyIn' ? 'Unpaid buy-in' :
    row.type === 'buyInShortfall' ? 'Shortfall after cash' :
    'Payout owed';

  return (
    <div
      className="flex items-center gap-3 p-3 anim-fade-in-up"
      style={{
        background: PALETTE.surface,
        border: `1px solid ${PALETTE.borderDim}`,
        borderLeft: `3px solid ${color}`,
        animationDelay: `${Math.min(idx, 10) * 30}ms`,
      }}
    >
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
        <div className="font-black tabular-nums" style={{ fontFamily: "'JetBrains Mono', monospace", color, fontSize: 16 }}>
          {formatMoney(row.amount, { decimals: 2 })}
        </div>
      </div>
      <button
        onClick={onMarkPaid}
        className="flex-shrink-0 px-3 py-2 text-xs font-bold"
        style={{
          background: color, color: PALETTE.bg,
          letterSpacing: '0.1em',
        }}
      >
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
      <h2
        className="font-black leading-none"
        style={{
          fontFamily: "'Playfair Display', serif",
          fontSize: 'clamp(32px, 7vw, 48px)',
          letterSpacing: '-0.03em',
          color: PALETTE.text,
        }}
      >
        {title}
      </h2>
    </div>
  );
}

function EmptyState({ icon: Icon, title, subtitle, action }) {
  return (
    <div
      className="text-center py-12 sm:py-16 px-4 anim-fade-in"
      style={{ background: PALETTE.surface, border: `1px dashed ${PALETTE.border}` }}
    >
      <Icon className="w-12 h-12 mx-auto mb-4" style={{ color: PALETTE.textMuted }} strokeWidth={1.25} />
      <div className="font-black text-lg" style={{ color: PALETTE.textDim, fontFamily: "'Playfair Display', serif", letterSpacing: '-0.01em' }}>
        {title}
      </div>
      <div className="text-sm mt-1 px-4" style={{ color: PALETTE.textSubtle }}>{subtitle}</div>
      {action && (
        <button
          onClick={action.onClick}
          className="mt-5 px-5 py-2.5 font-bold text-sm"
          style={{ background: PALETTE.gold, color: PALETTE.bg, letterSpacing: '0.1em' }}
        >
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
  const primary =
    tab === 'investors'
      ? { label: 'Add Investor', action: () => setModal({ type: 'addInvestor' }) }
      : { label: 'Add Tournament', action: () => setModal({ type: 'addTournament' }) };

  return (
    <div className="fixed z-30" style={{ bottom: 'max(16px, var(--safe-bottom))', right: 16 }}>
      <button
        onClick={primary.action}
        className="flex items-center gap-2 px-5 py-3 font-bold text-sm anim-slide-right"
        style={{
          background: PALETTE.gold, color: PALETTE.bg,
          boxShadow: '0 8px 32px rgba(212,175,55,0.35), 0 0 0 1px rgba(212,175,55,0.5)',
          letterSpacing: '0.1em',
        }}
      >
        <Plus className="w-5 h-5" strokeWidth={3} />
        {primary.label}
      </button>
    </div>
  );
}

// ======================================================
// MODALS — shared shell
// ======================================================
function ModalShell({ title, onClose, children, maxWidth = 'max-w-lg' }) {
  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onEsc);
    // Lock body scroll
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onEsc);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className={`${maxWidth} w-full anim-fade-in-up`}
        onClick={e => e.stopPropagation()}
        style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, maxHeight: '90vh', overflowY: 'auto' }}
      >
        <div style={{ height: 2, background: `linear-gradient(90deg, ${PALETTE.felt} 0%, ${PALETTE.gold} 100%)` }} />
        <div
          className="flex items-center justify-between px-5 py-4 border-b sticky top-0 z-10"
          style={{ borderColor: PALETTE.borderDim, background: PALETTE.surface }}
        >
          <h3
            className="text-xl font-black"
            style={{ fontFamily: "'Playfair Display', serif", color: PALETTE.text, letterSpacing: '-0.01em' }}
          >
            {title}
          </h3>
          <button onClick={onClose} style={{ color: PALETTE.textSubtle, padding: 4 }}><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function Label({ children }) {
  return (
    <div className="text-xs font-bold mb-1.5" style={{ color: PALETTE.textSubtle, letterSpacing: '0.2em' }}>
      {children}
    </div>
  );
}

function Input({ value, onChange, placeholder, type = 'text', autoFocus, prefix }) {
  return (
    <div className="flex items-center" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
      {prefix && (
        <div className="pl-3 pr-1" style={{ color: PALETTE.textSubtle, fontFamily: "'JetBrains Mono', monospace" }}>
          {prefix}
        </div>
      )}
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="w-full px-3 py-2.5 text-base"
        style={{ background: 'transparent', color: PALETTE.text, outline: 'none', border: 'none' }}
      />
    </div>
  );
}

function PrimaryButton({ children, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="px-5 py-2.5 font-bold text-sm"
      style={{
        background: PALETTE.gold, color: PALETTE.bg,
        letterSpacing: '0.1em',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      {children}
    </button>
  );
}

function SecondaryButton({ children, onClick }) {
  return (
    <button
      onClick={onClick}
      className="px-5 py-2.5 font-bold text-sm"
      style={{ background: 'transparent', color: PALETTE.textDim, border: `1px solid ${PALETTE.border}`, letterSpacing: '0.1em' }}
    >
      {children}
    </button>
  );
}

function ErrorBanner({ message }) {
  if (!message) return null;
  return (
    <div
      className="flex items-start gap-2 p-3 text-sm"
      style={{ background: `${PALETTE.red}15`, border: `1px solid ${PALETTE.red}`, color: PALETTE.redLight }}
    >
      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <div>{message}</div>
    </div>
  );
}

// ======================================================
// ADD INVESTOR MODAL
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
        <div>
          <Label>NAME</Label>
          <Input value={name} onChange={(v) => { setName(v); setErr(''); }} placeholder="e.g. Mick" autoFocus />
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
// ADD TOURNAMENT MODAL
// ======================================================
function AddTournamentModal({ investors, onAddInvestor, onClose, onSubmit }) {
  const [name, setName] = useState('');
  const [venue, setVenue] = useState('');
  const [buyIn, setBuyIn] = useState('');
  const [dateStr, setDateStr] = useState(todayISO());
  const [stakes, setStakes] = useState([]); // [{investorId, percent, buyInPaid}]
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
    if (buyInNum == null || buyInNum <= 0) { setErr('Buy-in must be a positive amount'); return; }
    if (totalPercent > 100) { setErr(`Stakes add up to ${totalPercent}%. Max is 100%.`); return; }
    const validStakes = [];
    for (const s of stakes) {
      const pct = parsePercent(s.percent);
      if (pct == null || pct <= 0) continue;
      if (!s.investorId) continue;
      validStakes.push({ id: uid('stk'), investorId: s.investorId, percent: pct, buyInPaid: !!s.buyInPaid, payoutPaid: false, notes: '' });
    }
    onSubmit({
      name: name.trim(),
      venue: venue.trim(),
      buyIn: buyInNum,
      dateStr,
      stakes: validStakes,
    });
  };

  return (
    <ModalShell title="New Tournament" onClose={onClose} maxWidth="max-w-xl">
      <div className="space-y-4">
        <div>
          <Label>TOURNAMENT NAME</Label>
          <Input value={name} onChange={(v) => { setName(v); setErr(''); }} placeholder="e.g. Sunday Million" autoFocus />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label>BUY-IN</Label>
            <Input value={buyIn} onChange={(v) => { setBuyIn(v); setErr(''); }} placeholder="1000" prefix="$" />
          </div>
          <div>
            <Label>DATE</Label>
            <Input type="date" value={dateStr} onChange={setDateStr} />
          </div>
        </div>
        <div>
          <Label>VENUE (OPTIONAL)</Label>
          <Input value={venue} onChange={setVenue} placeholder="Crown Melbourne" />
        </div>

        {/* Stakes setup */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <Label>STAKES (OPTIONAL)</Label>
            <div className="text-xs tabular-nums" style={{ color: totalPercent > 100 ? PALETTE.red : PALETTE.textMuted, fontFamily: "'JetBrains Mono', monospace" }}>
              {totalPercent}% / 100%
            </div>
          </div>
          {investors.length === 0 ? (
            <div className="text-sm p-3" style={{ background: PALETTE.surfaceDeep, color: PALETTE.textMuted, border: `1px dashed ${PALETTE.border}` }}>
              Add investors first before assigning stakes. You can also skip this and add stakes later from the tournament view.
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
                        <select
                          value={s.investorId}
                          onChange={e => updateStakeRow(idx, { investorId: e.target.value })}
                          className="flex-1 px-2 py-2 text-sm"
                          style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}
                        >
                          {investors.map(inv => (
                            <option key={inv.id} value={inv.id}>{inv.name}</option>
                          ))}
                        </select>
                        <div className="flex items-center" style={{ background: PALETTE.surface, border: `1px solid ${PALETTE.border}` }}>
                          <input
                            type="number"
                            min="0" max="100" step="0.1"
                            value={s.percent}
                            onChange={e => updateStakeRow(idx, { percent: e.target.value })}
                            placeholder="10"
                            className="text-center tabular-nums"
                            style={{
                              width: 60, padding: '8px 6px',
                              background: 'transparent', color: PALETTE.text,
                              outline: 'none', border: 'none',
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          />
                          <div className="pr-2" style={{ color: PALETTE.textSubtle }}>%</div>
                        </div>
                        <button
                          onClick={() => removeStakeRow(idx)}
                          style={{ color: PALETTE.redLight, padding: 6, opacity: 0.7 }}
                        ><X className="w-4 h-4" /></button>
                      </div>
                      <div className="flex items-center justify-between mt-2">
                        <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: PALETTE.textDim }}>
                          <input
                            type="checkbox"
                            checked={s.buyInPaid}
                            onChange={e => updateStakeRow(idx, { buyInPaid: e.target.checked })}
                            style={{ accentColor: PALETTE.gold }}
                          />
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
              <button
                onClick={addStakeRow}
                className="mt-2 w-full py-2 text-xs font-bold flex items-center justify-center gap-1"
                style={{ background: 'transparent', border: `1px dashed ${PALETTE.border}`, color: PALETTE.textDim, letterSpacing: '0.15em' }}
              >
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
// ADD STAKE MODAL (post-facto, from a specific tournament)
// ======================================================
function AddStakeModal({ investors, existingStakes, onClose, onSubmit }) {
  const usedIds = new Set(existingStakes.map(s => s.investorId));
  const available = investors.filter(i => !usedIds.has(i.id));
  const [investorId, setInvestorId] = useState(available[0]?.id || investors[0]?.id || '');
  const [percent, setPercent] = useState('');
  const [buyInPaid, setBuyInPaid] = useState(false);
  const [err, setErr] = useState('');

  const existingPercent = existingStakes.reduce((s, x) => s + (Number(x.percent) || 0), 0);

  const submit = () => {
    const pct = parsePercent(percent);
    if (!investorId) { setErr('Pick an investor'); return; }
    if (pct == null || pct <= 0) { setErr('Enter a percent > 0'); return; }
    if (existingPercent + pct > 100) { setErr(`That takes stakes over 100%. You've already sold ${existingPercent}%.`); return; }
    onSubmit({ investorId, percent: pct, buyInPaid });
  };

  if (investors.length === 0) {
    return (
      <ModalShell title="Add Stake" onClose={onClose}>
        <div className="text-sm mb-4" style={{ color: PALETTE.textDim }}>
          You need to add an investor first. Head to the Investors tab.
        </div>
        <div className="flex justify-end">
          <SecondaryButton onClick={onClose}>CLOSE</SecondaryButton>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title="Add Stake" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <Label>INVESTOR</Label>
          <select
            value={investorId}
            onChange={e => setInvestorId(e.target.value)}
            className="w-full px-3 py-2.5"
            style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}`, color: PALETTE.text, outline: 'none' }}
          >
            {investors.map(i => (
              <option key={i.id} value={i.id} disabled={usedIds.has(i.id)}>
                {i.name}{usedIds.has(i.id) ? ' (already has stake)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>PERCENT ({existingPercent}% already sold · {100 - existingPercent}% available)</Label>
          <div className="flex items-center" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.border}` }}>
            <input
              type="number"
              min="0" max="100" step="0.1"
              value={percent}
              onChange={e => { setPercent(e.target.value); setErr(''); }}
              placeholder="10"
              className="w-full text-center tabular-nums"
              autoFocus
              style={{
                padding: '10px 12px', background: 'transparent', color: PALETTE.text,
                outline: 'none', border: 'none', fontFamily: "'JetBrains Mono', monospace",
              }}
            />
            <div className="pr-3" style={{ color: PALETTE.textSubtle }}>%</div>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: PALETTE.textDim }}>
          <input
            type="checkbox"
            checked={buyInPaid}
            onChange={e => setBuyInPaid(e.target.checked)}
            style={{ accentColor: PALETTE.gold, width: 16, height: 16 }}
          />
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
      if (cashNum == null || cashNum < 0) { setErr('Enter a cash amount (or pick Busted)'); return; }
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
          <button
            onClick={() => setMode('cashed')}
            className="flex-1 p-3 font-bold text-sm"
            style={{
              background: mode === 'cashed' ? PALETTE.win : 'transparent',
              color: mode === 'cashed' ? PALETTE.bg : PALETTE.textDim,
              border: `1px solid ${mode === 'cashed' ? PALETTE.win : PALETTE.border}`,
              letterSpacing: '0.1em',
            }}
          >CASHED</button>
          <button
            onClick={() => setMode('busted')}
            className="flex-1 p-3 font-bold text-sm"
            style={{
              background: mode === 'busted' ? PALETTE.loss : 'transparent',
              color: mode === 'busted' ? PALETTE.text : PALETTE.textDim,
              border: `1px solid ${mode === 'busted' ? PALETTE.loss : PALETTE.border}`,
              letterSpacing: '0.1em',
            }}
          >BUSTED</button>
        </div>

        {mode === 'cashed' ? (
          <div>
            <Label>TOTAL CASHOUT</Label>
            <Input value={cashout} onChange={(v) => { setCashout(v); setErr(''); }} placeholder="5000" prefix="$" autoFocus />
          </div>
        ) : (
          <div className="text-sm p-3" style={{ background: PALETTE.surfaceDeep, color: PALETTE.textSubtle, border: `1px solid ${PALETTE.borderDim}` }}>
            <strong style={{ color: PALETTE.loss }}>Tough luck.</strong> Investors who paid their buy-in lose it. Investors who haven't paid still owe you their share.
          </div>
        )}

        {/* Live preview */}
        {(mode === 'busted' || (mode === 'cashed' && cashNum != null && cashNum >= 0)) && (
          <div className="p-3 space-y-2" style={{ background: PALETTE.surfaceDeep, border: `1px solid ${PALETTE.borderDim}` }}>
            <div className="text-xs font-bold" style={{ color: PALETTE.textMuted, letterSpacing: '0.2em' }}>PAYOUT PREVIEW</div>
            <div className="flex items-center justify-between text-sm">
              <span style={{ color: PALETTE.textSubtle }}>Your share ({c.mySharePercent}%)</span>
              <span
                className="tabular-nums font-bold"
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  color: (mode === 'cashed' ? c.myNetPL : -c.myBuyInCost) >= 0 ? PALETTE.win : PALETTE.loss,
                }}
              >
                {formatMoney(mode === 'cashed' ? c.myNetPL : -c.myBuyInCost, { sign: true, decimals: 2 })}
              </span>
            </div>
            {c.stakeLines.map(s => (
              <div key={s.id} className="flex items-center justify-between text-sm">
                <span style={{ color: PALETTE.textSubtle }}>
                  {s.percent}% stake{s.buyInPaid ? '' : ' (buy-in unpaid)'}
                </span>
                <span className="tabular-nums font-bold" style={{ fontFamily: "'JetBrains Mono', monospace", color: s.netPayout > 0 ? PALETTE.pending : s.netPayout < 0 ? PALETTE.gold : PALETTE.textMuted }}>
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
// CONFIRM MODAL
// ======================================================
function ConfirmModal({ message, destructive, onCancel, onConfirm }) {
  return (
    <ModalShell title="Confirm" onClose={onCancel} maxWidth="max-w-sm">
      <div className="space-y-4">
        <div className="flex gap-3 items-start">
          <AlertCircle className="flex-shrink-0 mt-0.5" style={{ width: 20, height: 20, color: destructive ? PALETTE.red : PALETTE.pending }} />
          <div className="text-sm" style={{ color: PALETTE.textDim }}>{message}</div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <SecondaryButton onClick={onCancel}>CANCEL</SecondaryButton>
          <button
            onClick={onConfirm}
            className="px-5 py-2.5 font-bold text-sm"
            style={{
              background: destructive ? PALETTE.red : PALETTE.gold,
              color: destructive ? PALETTE.text : PALETTE.bg,
              letterSpacing: '0.1em',
            }}
          >
            {destructive ? 'DELETE' : 'CONFIRM'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
