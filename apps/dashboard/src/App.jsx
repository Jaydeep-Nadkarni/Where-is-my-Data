import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, User, Globe, FileText, Network, Activity, Siren, Brain, Monitor, Settings, LogOut, Database, Table2, Store, ShieldCheck, ExternalLink, Sparkles, Bell,
} from 'lucide-react';
import { api } from './api.js';
import { closeLive, useLiveStatus } from './live.js';
import { Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Lineage from './pages/Lineage.jsx';
import Incidents from './pages/Incidents.jsx';
import SettingsPage from './pages/Settings.jsx';
import Personal from './pages/Personal.jsx';
import Websites from './pages/Websites.jsx';
import Devices from './pages/Devices.jsx';
import Security from './pages/Security.jsx';
import Policies from './pages/Policies.jsx';
import AiIntelligence from './pages/AiIntelligence.jsx';
import Assistant from './pages/Assistant.jsx';
import SeedData from './pages/SeedData.jsx';
import Alerts from './pages/Alerts.jsx';
import { useAsync } from './useAsync.js';

const Session = createContext(null);
export const useSession = () => useContext(Session);

const GROUPS = [
  { label: null, items: [{ to: '/', label: 'Overview', icon: LayoutDashboard, end: true }, { to: '/alerts', label: 'Alerts', icon: Bell, unread: true }] },
  { label: 'You', items: [
    { to: '/personal', label: 'Personal Privacy', icon: User },
    { to: '/websites', label: 'Websites and Trackers', icon: Globe },
    { to: '/policies', label: 'Privacy Policies', icon: FileText },
    { to: '/devices', label: 'Devices', icon: Monitor },
  ] },
  { label: 'Seed shop', items: [
    { to: '/lineage', label: 'Data Lineage', icon: Network },
    { to: '/seed', label: 'Seed Data', icon: Table2 },
    { to: '/security', label: 'Security Monitoring', icon: Activity },
    { to: '/incidents', label: 'Incidents', icon: Siren },
  ] },
  { label: 'Intelligence', items: [{ to: '/assistant', label: 'AI Assistant', icon: Sparkles }, { to: '/ai', label: 'AI Intelligence', icon: Brain }] },
  { label: null, items: [{ to: '/settings', label: 'Settings', icon: Settings }] },
];
const NAV = GROUPS.flatMap((g) => g.items);

function UnreadCount({ base }) {
  const n = useAsync(() => api.get(`${base}/notifications?unread=1`), [base], ['notifications']);
  const c = n.data?.unread ?? 0;
  return c ? <span className="rounded-full bg-red-500/90 px-1.5 text-[10px] font-semibold text-white">{c > 99 ? '99+' : c}</span> : null;
}

export function Logo({ size = 30 }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-lg bg-gradient-to-br from-brand-400 to-brand-700 text-white shadow-lg shadow-brand-600/30" style={{ width: size, height: size }}>
      <ShieldCheck size={size * 0.56} strokeWidth={2.2} />
    </span>
  );
}

export default function App() {
  const [me, setMe] = useState(undefined);
  const refresh = async () => { try { setMe(await api.get('/auth/me')); } catch { setMe(null); } };
  useEffect(() => { refresh(); }, []);

  if (me === undefined) return <Loading />;
  if (!me) return <Login onDone={refresh} />;

  // Single-user product (D51): the account's one personal space.
  const tenant = me.tenants[0];
  if (!tenant) return <Login onDone={refresh} />;
  const logout = async () => { await api.post('/auth/logout').catch(() => {}); api.clearCsrf(); closeLive(); setMe(null); };

  return (
    <Session.Provider value={{ me, tenant, refresh, base: `/tenants/${tenant.id}` }}>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950/80 backdrop-blur md:flex">
          <div className="flex items-center gap-3 px-5 pb-5 pt-6">
            <Logo />
            <div className="leading-tight"><div className="text-sm font-semibold tracking-tight text-zinc-50">Where is my Data?</div><div className="text-[11px] text-zinc-500">Privacy intelligence</div></div>
          </div>
          <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4" aria-label="Primary">
            {GROUPS.map((g, gi) => (
              <div key={gi}>
                {g.label && <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-600">{g.label}</div>}
                <div className="space-y-0.5">
                  {g.items.map((n) => (
                    <NavLink key={n.to} to={n.to} end={n.end}
                      className={({ isActive }) => `group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${isActive ? 'bg-brand-500/10 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'}`}>
                      {({ isActive }) => <>
                        {isActive && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand-400" />}
                        <n.icon size={16} className={isActive ? 'text-brand-400' : 'text-zinc-500 group-hover:text-zinc-300'} /><span className="flex-1 truncate">{n.label}</span>{n.unread && <UnreadCount base={`/tenants/${tenant.id}`} />}
                      </>}
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
            <a href="/portal" target="_blank" rel="noopener" className="flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 px-2.5 py-2.5 text-[13px] text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-50">
              <Store size={16} className="text-brand-400" /><span className="flex-1">Customer user panel</span><ExternalLink size={13} className="text-zinc-500" />
            </a>
          </nav>
          <div className="border-t border-zinc-800/80 p-3">
            <div className="flex items-center gap-2.5 rounded-lg px-2 py-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-zinc-800 text-xs font-semibold uppercase text-zinc-200">{(me.user.display_name || me.user.email).slice(0, 1)}</span>
              <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium text-zinc-200">{me.user.display_name || 'You'}</div><div className="truncate text-[11px] text-zinc-500">{me.user.email}</div></div>
              <button onClick={logout} title="Sign out" aria-label="Sign out" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100"><LogOut size={15} /></button>
            </div>
            <LiveDot />
          </div>
        </aside>
        <main className="flex-1 overflow-x-hidden">
          <MobileNav tenant={tenant} />
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/lineage/*" element={<Lineage />} />
            <Route path="/incidents/*" element={<Incidents />} />
            <Route path="/seed" element={<SeedData />} />
            <Route path="/dpdpa" element={<Navigate to="/#dpdpa" replace />} />
            <Route path="/personal" element={<Personal />} />
            <Route path="/websites/*" element={<Websites />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/security" element={<Security />} />
            <Route path="/policies/*" element={<Policies />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/ai" element={<AiIntelligence />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </Session.Provider>
  );
}

function MobileNav({ tenant }) {
  const navigate = useNavigate();
  return (
    <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2 md:hidden">
      <Logo size={24} /><span className="text-sm font-semibold">Where is my Data?</span>
      <select aria-label="Navigate" className="ml-auto rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm" onChange={(e) => navigate(e.target.value)}>
        {NAV.map((n) => <option key={n.to} value={n.to}>{n.label}</option>)}
      </select>
    </div>
  );
}

function LiveDot() {
  const s = useLiveStatus();
  const tone = s === 'live' ? 'bg-emerald-500' : s === 'connecting' ? 'bg-amber-500' : 'bg-zinc-600';
  return (
    <div className="mt-1 flex items-center gap-2 px-2 text-[11px] text-zinc-500" title="Live updates">
      <span className="relative flex h-2 w-2">{s === 'live' && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50" />}<span className={`relative inline-flex h-2 w-2 rounded-full ${tone}`} /></span>
      {s === 'live' ? 'Live updates on' : s === 'connecting' ? 'Connecting…' : 'Live updates off'}
    </div>
  );
}
