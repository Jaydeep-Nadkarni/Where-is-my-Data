import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, User, Globe, FileText, Network, Activity, Siren, Brain, Monitor, Settings, LogOut, Database, Table2, Store,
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
import SeedData from './pages/SeedData.jsx';

const Session = createContext(null);
export const useSession = () => useContext(Session);

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/personal', label: 'Personal Privacy', icon: User },
  { to: '/websites', label: 'Websites and Trackers', icon: Globe },
  { to: '/policies', label: 'Privacy Policies', icon: FileText },
  { to: '/lineage', label: 'Data Lineage', icon: Network },
  { to: '/seed', label: 'Seed Data', icon: Table2 },
  { to: '/security', label: 'Security Monitoring', icon: Activity },
  { to: '/incidents', label: 'Incidents', icon: Siren },
  { to: '/ai', label: 'AI Intelligence', icon: Brain },
  { to: '/devices', label: 'Devices', icon: Monitor },
  { to: '/settings', label: 'Settings', icon: Settings },
];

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
        <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 md:flex">
          <div className="flex items-center gap-2 px-4 py-4 text-sm font-semibold"><Database size={18} />Where is my Data?</div>
          <nav className="flex-1 space-y-0.5 px-2" aria-label="Primary">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}
                className={({ isActive }) => `flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${isActive ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`}>
                <n.icon size={16} /><span className="flex-1">{n.label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="px-2 pb-3">
            <a href="/portal" target="_blank" rel="noopener" className="flex items-center gap-2 rounded-md border border-zinc-800 px-2 py-2 text-sm text-zinc-300 hover:bg-zinc-900">
              <Store size={16} /><span className="flex-1">Customer user panel</span><span className="text-xs text-zinc-500">opens new tab</span>
            </a>
          </div>
          <div className="border-t border-zinc-800 p-3 text-xs text-zinc-500">
            <LiveDot />
            <div className="truncate">{me.user.email}</div>
            <button onClick={logout} className="mt-2 inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100"><LogOut size={14} />Sign out</button>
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
            <Route path="/ai" element={<AiIntelligence />} />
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
      <Database size={16} /><span className="text-sm font-semibold">{tenant.name}</span>
      <select aria-label="Navigate" className="ml-auto rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm" onChange={(e) => navigate(e.target.value)}>
        {NAV.map((n) => <option key={n.to} value={n.to}>{n.label}</option>)}
      </select>
    </div>
  );
}

function LiveDot() {
  const s = useLiveStatus();
  const tone = s === 'live' ? 'bg-emerald-500' : s === 'connecting' ? 'bg-amber-500' : 'bg-zinc-600';
  return <div className="mb-2 flex items-center gap-1.5" title="Live updates"><span className={`h-2 w-2 rounded-full ${tone}`} />{s === 'live' ? 'Live updates on' : s === 'connecting' ? 'Connecting…' : 'Live updates off'}</div>;
}
