import { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, User, Globe, FileText, ShieldCheck, Network, Eraser, Activity, Siren, Brain, Monitor, Settings, LogOut, Database,
} from 'lucide-react';
import { api } from './api.js';
import { Loading, Select } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Consent from './pages/Consent.jsx';
import Lineage from './pages/Lineage.jsx';
import Erasure from './pages/Erasure.jsx';
import Incidents from './pages/Incidents.jsx';
import SettingsPage from './pages/Settings.jsx';
import NotBuilt from './pages/NotBuilt.jsx';
import Personal from './pages/Personal.jsx';
import Websites from './pages/Websites.jsx';
import Devices from './pages/Devices.jsx';
import Security from './pages/Security.jsx';
import Policies from './pages/Policies.jsx';
import AiIntelligence from './pages/AiIntelligence.jsx';

const Session = createContext(null);
export const useSession = () => useContext(Session);

// Each entry names the phase that delivers it, so unbuilt areas are shown honestly rather than with mock data.
const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/personal', label: 'Personal Privacy', icon: User },
  { to: '/websites', label: 'Websites and Trackers', icon: Globe },
  { to: '/policies', label: 'Privacy Policies', icon: FileText },
  { to: '/consent', label: 'Consent Management', icon: ShieldCheck, enterprise: true },
  { to: '/lineage', label: 'Data Lineage', icon: Network, enterprise: true },
  { to: '/erasure', label: 'Erasure Management', icon: Eraser, enterprise: true },
  { to: '/security', label: 'Security Monitoring', icon: Activity },
  { to: '/incidents', label: 'Incidents', icon: Siren, enterprise: true },
  { to: '/ai', label: 'AI Intelligence', icon: Brain },
  { to: '/devices', label: 'Devices', icon: Monitor },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [me, setMe] = useState(undefined);
  const [tenantId, setTenantId] = useState(() => sessionStorage.getItem('wimd.tenant'));
  const refresh = async () => { try { setMe(await api.get('/auth/me')); } catch { setMe(null); } };
  useEffect(() => { refresh(); }, []);

  if (me === undefined) return <Loading />;
  if (!me) return <Login onDone={refresh} />;

  const tenant = me.tenants.find((t) => t.id === tenantId) ?? me.tenants.find((t) => t.mode === 'enterprise') ?? me.tenants[0];
  const choose = (id) => { sessionStorage.setItem('wimd.tenant', id); setTenantId(id); };
  const logout = async () => { await api.post('/auth/logout').catch(() => {}); api.clearCsrf(); setMe(null); };

  return (
    <Session.Provider value={{ me, tenant, refresh, base: `/tenants/${tenant.id}` }}>
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 md:flex">
          <div className="flex items-center gap-2 px-4 py-4 text-sm font-semibold"><Database size={18} />Where is my Data?</div>
          <div className="px-3 pb-3">
            <label className="mb-1 block text-xs text-zinc-500" htmlFor="tenant">Workspace</label>
            <Select id="tenant" value={tenant.id} onChange={(e) => choose(e.target.value)}>
              {me.tenants.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.mode} · {t.role}</option>)}
            </Select>
          </div>
          <nav className="flex-1 space-y-0.5 px-2" aria-label="Primary">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}
                className={({ isActive }) => `flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${isActive ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`}>
                <n.icon size={16} /><span className="flex-1">{n.label}</span>
                {n.phase && <span className="text-[10px] uppercase text-zinc-600">later</span>}
              </NavLink>
            ))}
          </nav>
          <div className="border-t border-zinc-800 p-3 text-xs text-zinc-500">
            <div className="truncate">{me.user.email}</div>
            <button onClick={logout} className="mt-2 inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100"><LogOut size={14} />Sign out</button>
          </div>
        </aside>
        <main className="flex-1 overflow-x-hidden">
          <MobileNav tenant={tenant} />
          <Routes>
            <Route path="/" element={<Overview />} />
            {NAV.filter((n) => n.enterprise).map((n) => (
              <Route key={n.to} path={`${n.to}/*`} element={tenant.mode === 'enterprise' ? { '/consent': <Consent />, '/lineage': <Lineage />, '/erasure': <Erasure />, '/incidents': <Incidents /> }[n.to] : <NotBuilt title={n.label} reason="This area is for enterprise workspaces. Switch workspace in the sidebar." />} />
            ))}
            {NAV.filter((n) => n.phase).map((n) => <Route key={n.to} path={n.to} element={<NotBuilt title={n.label} reason={`Not built yet: arrives in ${n.phase}. No sample data is shown here on purpose.`} />} />)}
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
