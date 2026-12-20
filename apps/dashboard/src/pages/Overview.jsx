// Overview: the home dashboard. Every number comes from the database (overview and websites endpoints); nothing is sample data.
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, ArrowRight, Database, Globe, Network, ShieldAlert, ShieldCheck, Siren, Users } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import DpdpaMap from '../components/DpdpaMap.jsx';
import { LEVEL, SafetyBadge } from '../components/safety.jsx';
import { Badge, Card, Empty, ErrorBox, Loading, Page, Stat, statusTone } from '../components/ui.jsx';

const sum = (o = {}) => Object.values(o).reduce((a, b) => a + b, 0);
const TIP = { background: '#141a2b', border: '1px solid #2f374f', borderRadius: 8, fontSize: 12 };

function Ring({ score, color, size = 120 }) {
  const r = 52; const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`Average safety ${score} out of 100`}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="#1f2539" strokeWidth="10" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 60 60)" />
      <text x="60" y="58" textAnchor="middle" className="fill-zinc-50" style={{ fontSize: 30, fontWeight: 600 }}>{score}</text>
      <text x="60" y="78" textAnchor="middle" className="fill-zinc-500" style={{ fontSize: 11 }}>of 100</text>
    </svg>
  );
}

export default function Overview() {
  const { me, base } = useSession();
  const { data: o, error, loading } = useAsync(() => api.get(`${base}/overview`), [base], ['events', 'incidents', 'websites', 'network', 'devices']);
  const web = useAsync(() => api.get(`${base}/websites?days=30`), [base], ['websites']);
  if (loading) return <Loading />;
  if (error) return <Page title="Overview"><ErrorBox error={error} /></Page>;
  const openIncidents = sum(o.incidents.open_by_severity);
  const sites = web.data?.sites ?? [];
  const scored = sites.filter((s) => s.safety);
  const avg = scored.length ? Math.round(scored.reduce((n, s) => n + s.safety.score, 0) / scored.length) : null;
  const level = avg === null ? null : avg < 50 ? 'risky' : avg < 80 ? 'caution' : 'good';
  const risky = scored.filter((s) => s.safety.level === 'risky').sort((a, b) => a.safety.score - b.safety.score).slice(0, 5);
  const name = (me.user.display_name || '').split(' ')[0];
  const hour = new Date().getHours();

  return (
    <Page eyebrow="Overview" title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${name ? `, ${name}` : ''}`}
      subtitle={`Where your data went, who has it, and what needs your attention. Live from your database, updated ${new Date(o.generated_at).toLocaleTimeString()}.`}>

      <div className="grid gap-5 xl:grid-cols-[22rem_1fr]">
        <section className="surface relative overflow-hidden rounded-xl p-6">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-brand-500/10 blur-3xl" />
          <div className="text-xs font-medium text-zinc-400">Your browsing safety, last 30 days</div>
          {avg === null ? <p className="mt-6 text-sm text-zinc-500">Link the browser extension on the Devices page to see a score.</p> : (
            <div className="mt-4 flex items-center gap-5">
              <Ring score={avg} color={LEVEL[level].color} />
              <div className="space-y-2 text-sm">
                <div className="font-semibold" style={{ color: LEVEL[level].color }}>{LEVEL[level].label}</div>
                <div className="text-zinc-400"><b className="text-zinc-100">{scored.length}</b> sites scored</div>
                <div className="text-zinc-400"><b className="text-zinc-100">{scored.filter((s) => s.safety.level === 'risky').length}</b> risky</div>
                <Link to="/websites" className="inline-flex items-center gap-1 text-xs text-brand-400 hover:underline">See every site <ArrowRight size={12} /></Link>
              </div>
            </div>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">Average of per-site scores (safety-v1, a documented heuristic, not a security audit).</p>
        </section>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <Stat label="Websites visited" value={web.data?.totals.sites ?? '—'} hint="last 30 days, from your browser" icon={Globe} tone="sky" />
          <Stat label="Tracker companies" value={web.data?.totals.tracker_domains ?? '—'} hint="tracker domains your browser reached" icon={ShieldAlert} tone={web.data?.totals.tracker_domains ? 'amber' : 'zinc'} />
          <Stat label="Open incidents" value={openIncidents} hint={`${o.incidents.open_by_severity.high ?? 0} high severity`} icon={Siren} tone={openIncidents ? 'red' : 'green'} />
          <Stat label="Seed storage places" value={o.assets.total} hint={o.integration.registered ? 'seed shop connected' : 'seed shop not connected'} icon={Database} />
          <Stat label="People in seed events" value={o.subjects.known} hint="customers named in shop activity" icon={Users} />
          <Stat label="Events received" value={o.events.by_day.reduce((n, d) => n + d.n, 0)} hint="from the seed shop, last 14 days" icon={Activity} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Seed shop activity, last 14 days" className="lg:col-span-2" right={<Badge tone="green">live</Badge>}>
          {o.events.by_day.length ? (
            <div className="h-60">
              <ResponsiveContainer>
                <AreaChart data={o.events.by_day} margin={{ left: -18, right: 6, top: 6 }}>
                  <defs><linearGradient id="ev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5b86ff" stopOpacity={0.35} /><stop offset="100%" stopColor="#5b86ff" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="#1f2539" vertical={false} />
                  <XAxis dataKey="day" stroke="#646f88" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#646f88" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={TIP} cursor={{ stroke: '#48526b' }} />
                  <Area type="monotone" dataKey="n" name="events" stroke="#5b86ff" strokeWidth={2} fill="url(#ev)" activeDot={{ r: 4 }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <Empty>No events received yet. Start the seed app with reporting on.</Empty>}
        </Card>
        <Card title="Needs attention">
          <ul className="space-y-3 text-sm">
            {openIncidents > 0 && (
              <li><Link to="/incidents" className="flex items-start gap-3 rounded-lg border border-red-900/50 bg-red-950/20 p-3 hover:border-red-800">
                <Siren size={16} className="mt-0.5 text-red-300" /><span><b className="text-red-100">{openIncidents} open incident{openIncidents > 1 ? 's' : ''}</b><span className="block text-xs text-zinc-400">Review the evidence and confirm or dismiss.</span></span>
              </Link></li>
            )}
            {risky.map((s) => (
              <li key={s.page_site}><Link to={`/websites/${encodeURIComponent(s.page_site)}`} className="flex items-center gap-3 rounded-lg border border-zinc-800 p-3 hover:border-zinc-700">
                <SafetyBadge safety={s.safety} /><span className="min-w-0 flex-1 truncate text-zinc-200">{s.page_site}</span><span className="text-xs text-zinc-500">{s.tracker_domains} trackers</span>
              </Link></li>
            ))}
            {!openIncidents && !risky.length && <li className="flex items-center gap-2 text-zinc-400"><ShieldCheck size={16} className="text-emerald-400" />Nothing needs you right now.</li>}
          </ul>
          <div className="mt-4 border-t border-zinc-800 pt-3">
            <div className="mb-2 text-xs text-zinc-500">Incident status</div>
            <div className="flex flex-wrap gap-1">{Object.keys(o.incidents.by_status).length ? Object.entries(o.incidents.by_status).map(([k, n]) => <Badge key={k} tone={statusTone(k)}>{k.toLowerCase().replace('_', ' ')} · {n}</Badge>) : <span className="text-xs text-zinc-600">none</span>}</div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {[['/lineage', Network, 'Trace a customer', 'See every place a seed customer\'s data sits and who read it.'], ['/websites', Globe, 'Websites and trackers', 'Which companies follow you from site to site.'], ['/incidents', Siren, 'Check for leaks', 'Your email and passwords against known breaches.']].map(([to, Icon, t, d]) => (
          <Link key={to} to={to} className="surface group flex items-start gap-4 rounded-xl p-5 transition-colors hover:border-zinc-700">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-500/10 text-brand-300"><Icon size={18} /></span>
            <span className="flex-1"><span className="flex items-center gap-1 text-sm font-semibold text-zinc-100">{t}<ArrowRight size={14} className="text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-400" /></span><span className="mt-1 block text-xs leading-relaxed text-zinc-400">{d}</span></span>
          </Link>
        ))}
      </div>

      <div id="dpdpa" className="pt-4"><DpdpaMap /></div>
    </Page>
  );
}
