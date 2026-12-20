import { useMemo, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Eye, Fingerprint, Globe, Radar, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page, Select, Stat, Table, fmtDate } from '../components/ui.jsx';
import { LEVEL, SafetyBadge, SafetyCard } from '../components/safety.jsx';

export default function Websites() {
  return <Routes><Route index element={<Summary />} /><Route path=":site" element={<Site />} /></Routes>;
}

export const EvidenceNote = ({ version }) => (
  <p className="text-xs leading-relaxed text-zinc-500">
    <Badge tone="sky">Level 1: connection observed</Badge> Each row means your browser connected to that domain while on the site. It does not show what data was sent:
    page contents and HTTPS payloads are not visible to the extension. Tracker labels come from a small curated list (version {version}); domains not on it are unclassified, not safe.
  </p>
);

// Categorical colours (validated dark-mode slots), fixed per category so a filter never repaints them.
const CATEGORY = {
  advertising: { color: '#338ced', label: 'Advertising' }, social: { color: '#e76624', label: 'Social' }, analytics: { color: '#00a888', label: 'Analytics' },
  tag_manager: { color: '#d28e05', label: 'Tag manager' }, session_replay: { color: '#e24d8b', label: 'Session replay' }, customer_data: { color: '#9887ef', label: 'Data broker' },
};
const cat = (c) => CATEGORY[c] ?? { color: '#71717a', label: c.replace('_', ' ') };
const tip = { contentStyle: { background: '#18181b', border: '1px solid #3f3f46', borderRadius: 8, fontSize: 12 }, labelStyle: { color: '#e4e4e7' }, itemStyle: { color: '#d4d4d8' }, cursor: { fill: '#ffffff08' } };

function SiteMark({ site, safety }) {
  const color = safety ? LEVEL[safety.level].color : '#52525b';
  return (
    <span className="flex items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold uppercase text-zinc-100" style={{ background: `${color}22`, boxShadow: `inset 0 0 0 1px ${color}66` }}>{site[0]}</span>
      <span className="font-medium text-zinc-100">{site}</span>
    </span>
  );
}

function Summary() {
  const { base } = useSession();
  const nav = useNavigate();
  const [days, setDays] = useState(7);
  const [q, setQ] = useState('');
  const s = useAsync(() => api.get(`${base}/websites?days=${days}`), [base, days], ['websites']);
  const d = s.data;
  const companies = useMemo(() => {
    const m = new Map();
    for (const site of d?.sites ?? []) for (const e of site.tracker_entities) m.set(e, (m.get(e) ?? 0) + 1);
    return [...m.entries()].map(([name, sites]) => ({ name, sites })).sort((a, b) => b.sites - a.sites).slice(0, 8);
  }, [d]);
  if (s.loading && !d) return <Loading />;
  const sites = (d?.sites ?? []).filter((x) => x.page_site.includes(q.trim().toLowerCase()));
  const risky = d?.sites.filter((x) => x.safety?.warn).length ?? 0;
  const scored = d?.sites.filter((x) => x.safety) ?? [];
  const avg = scored.length ? Math.round(scored.reduce((a, x) => a + x.safety.score, 0) / scored.length) : null;
  const cats = (d?.categories ?? []).map((c) => ({ ...c, ...cat(c.category) }));
  return (
    <Page title="Websites and Trackers" subtitle="Sites you visited in linked browsers, how safe they look, and the companies they passed you to."
      actions={<Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 7, 30, 90].map((n) => <option key={n} value={n}>Last {n} day{n > 1 ? 's' : ''}</option>)}</Select>}>
      <ErrorBox error={s.error} />
      {d && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Sites visited" icon={Globe} value={d.totals.sites} hint={`${d.totals.requests.toLocaleString()} requests observed`} />
          <Stat label="Average safety" icon={ShieldCheck} value={avg ?? '—'} tone={avg === null ? 'zinc' : avg < 50 ? 'red' : avg < 80 ? 'amber' : 'green'} hint={avg !== null ? 'out of 100' : 'no scored sites yet'} />
          <Stat label="Risky sites" icon={ShieldAlert} value={risky} tone={risky ? 'red' : 'zinc'} hint="score under 50" />
          <Stat label="Tracker companies" icon={Eye} value={new Set(d.sites.flatMap((x) => x.tracker_entities)).size} tone="amber"
            hint={d.totals.requests ? `${Math.round((100 * d.totals.third_party_requests) / d.totals.requests)}% of requests go to third parties` : null} />
        </div>

        <div className="grid gap-4 lg:grid-cols-5">
          <Card title="Tracker requests by type" className="lg:col-span-3" right={<span className="text-xs text-zinc-500">{d.totals.tracker_requests.toLocaleString()} requests in total</span>}>
            {!cats.length ? <Empty>No known trackers observed yet.</Empty> : <>
              <div style={{ height: Math.max(120, cats.length * 38) }}><ResponsiveContainer><BarChart data={cats} layout="vertical" margin={{ left: 4, right: 40 }} barCategoryGap={8}>
                <CartesianGrid horizontal={false} stroke="#27272a" />
                <XAxis type="number" stroke="#71717a" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="label" stroke="#a1a1aa" fontSize={12} width={110} tickLine={false} axisLine={false} />
                <Tooltip {...tip} formatter={(v, _n, p) => [`${v} requests · ${p.payload.domains} domain${p.payload.domains > 1 ? 's' : ''}`, p.payload.label]} />
                <Bar dataKey="requests" radius={[0, 4, 4, 0]} maxBarSize={18} label={{ position: 'right', fill: '#a1a1aa', fontSize: 11 }}>{cats.map((c) => <Cell key={c.category} fill={c.color} />)}</Bar>
              </BarChart></ResponsiveContainer></div>
            </>}
          </Card>
          <Card title="Companies following you" className="lg:col-span-2" right={<span className="text-xs text-zinc-500">by number of sites</span>}>
            {!companies.length ? <Empty>No tracker companies seen yet.</Empty> : (
              <ul className="space-y-2.5">{companies.map((c) => (
                <li key={c.name} className="text-sm">
                  <div className="flex justify-between"><span className="text-zinc-200">{c.name}</span><span className="tabular-nums text-zinc-400">{c.sites} site{c.sites > 1 ? 's' : ''}</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-zinc-800"><div className="h-1.5 rounded-full bg-amber-400" style={{ width: `${(100 * c.sites) / (companies[0].sites || 1)}%` }} /></div>
                </li>
              ))}</ul>
            )}
          </Card>
        </div>

        <TrackingReach base={base} days={days} />
        {d.forms.length > 0 && (
          <Card title="Personal data you entered on websites" right={<span className="text-xs text-zinc-500">kinds only, values are never recorded</span>}>
            <div className="flex flex-wrap gap-2">{d.forms.map((f) => <Badge key={f.kind} tone="sky">{f.kind} · {f.sites} site{f.sites > 1 ? 's' : ''}</Badge>)}</div>
          </Card>
        )}

        <Card title={`Sites (${d.sites.length})`} right={<div className="relative w-56"><Search size={14} className="absolute left-2.5 top-2.5 text-zinc-500" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter sites" className="pl-8" /></div>}>
          <Table rows={sites} onRow={(r) => nav(encodeURIComponent(r.page_site))} empty="Nothing observed yet. Link a browser on the Devices page, then browse as usual." columns={[
            { key: 'page_site', label: 'Site', render: (r) => <SiteMark site={r.page_site} safety={r.safety} /> },
            { key: 'safety', label: 'Safety', render: (r) => <SafetyBadge safety={r.safety} /> },
            { key: 'tracker_entities', label: 'Tracker companies', render: (r) => (r.tracker_entities.length
              ? <span className="flex min-w-56 flex-wrap gap-1">{r.tracker_entities.slice(0, 4).map((e) => <Badge key={e} tone="amber">{e}</Badge>)}{r.tracker_entities.length > 4 && <Badge>+{r.tracker_entities.length - 4}</Badge>}</span>
              : <span className="text-zinc-600">none known</span>) },
            { key: 'form_kinds', label: 'You entered', render: (r) => (r.form_kinds.length ? <span className="text-xs text-sky-300">{r.form_kinds.join(', ')}</span> : <span className="text-zinc-600">—</span>) },
            { key: 'fingerprinting', label: 'Fingerprinting', render: (r) => (r.fingerprinting?.length ? <Badge tone="red" title="Inferred from browser features its scripts used">{r.fingerprinting.join(', ')}</Badge> : <span className="text-zinc-600">—</span>) },
            { key: 'third_party_domains', label: 'Third parties', render: (r) => <span className="tabular-nums">{r.third_party_domains}</span> },
            { key: 'last_seen', label: 'Last seen', render: (r) => <span className="text-xs text-zinc-500">{fmtDate(r.last_seen)}</span> },
            { key: 'go', label: '', render: () => <ChevronRight size={16} className="text-zinc-600" /> },
          ]} />
        </Card>
        <EvidenceNote version={d.registry_version} />
      </>}
    </Page>
  );
}

const FP_LABEL = { canvas: 'Canvas: drew hidden text and read the pixels back', webgl: 'WebGL: asked for your exact graphics card', audio: 'Audio: rendered silent sound to measure your device', fonts: 'Fonts: measured text in many fonts to list installed fonts' };

// D61 feature 10: how far each tracking company follows you across the sites you visit.
function TrackingReach({ base, days }) {
  const r = useAsync(() => api.get(`${base}/tracking-reach?days=${days}`), [base, days], ['websites']);
  const [open, setOpen] = useState(null);
  const d = r.data;
  if (!d || !d.companies.length) return null;
  const top = d.companies.slice(0, 10);
  return (
    <Card title={<span className="flex items-center gap-2"><Radar size={15} className="text-brand-400" />Who follows you around</span>} right={<span className="text-xs text-zinc-500">{d.total_sites} sites visited</span>}>
      <div className="space-y-1.5">
        {top.map((c) => (
          <div key={c.company}>
            <button type="button" onClick={() => setOpen(open === c.company ? null : c.company)} className="group grid w-full grid-cols-[9rem_1fr_7rem] items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-800/40">
              <span className="truncate text-sm font-medium text-zinc-200">{c.company}</span>
              <span className="h-2.5 overflow-hidden rounded-full bg-zinc-800"><span className="block h-full rounded-full" style={{ width: `${Math.max(3, c.share)}%`, background: cat(c.category).color }} /></span>
              <span className="text-right text-xs tabular-nums text-zinc-400"><b className="text-zinc-100">{c.site_count}</b> of {d.total_sites} sites</span>
            </button>
            {open === c.company && <div className="mb-2 ml-2 mt-1 flex flex-wrap gap-1.5 rounded-lg border border-zinc-800 p-2.5">
              <span className="w-full text-xs text-zinc-500">{cat(c.category).label} · {c.requests} requests via {c.domains.join(', ')}</span>
              {c.sites.map((x) => <Badge key={x}>{x}</Badge>)}
            </div>}
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-zinc-500">{d.basis} Click a company to see the sites.</p>
    </Card>
  );
}

function Site() {
  const { site } = useParams();
  const { base } = useSession();
  const nav = useNavigate();
  const s = useAsync(() => api.get(`${base}/websites/${encodeURIComponent(site)}?days=30`), [base, site], ['websites']);
  return (
    <Page title={site} subtitle="Destinations contacted while you were on this site (last 30 days)." actions={<Button variant="secondary" icon={ArrowLeft} onClick={() => nav('..')}>Back</Button>}>
      <ErrorBox error={s.error} />
      {s.loading && !s.data ? <Loading /> : s.data && <>
        <EvidenceNote version={s.data.registry_version} />
        <SafetyCard safety={s.data.safety} />
        {s.data.fingerprinting?.length > 0 && (
          <Card title={<span className="flex items-center gap-2"><Fingerprint size={15} className="text-red-400" />Possible fingerprinting</span>} right={<Badge tone="amber">Inferred</Badge>}>
            <p className="mb-3 text-sm text-zinc-400">Scripts on this site used browser features that are typical for identifying your device without cookies. This works even in private mode and after clearing cookies.</p>
            <Table rows={s.data.fingerprinting} columns={[
              { key: 'technique', label: 'Technique', render: (r) => <span className="font-medium text-zinc-200">{FP_LABEL[r.technique] ?? r.technique}</span> },
              { key: 'script_site', label: 'Script from', render: (r) => r.script_site || <span className="text-zinc-500">unknown</span> },
              { key: 'times', label: 'Times' }, { key: 'last_seen', label: 'Last seen', render: (r) => <span className="text-xs text-zinc-500">{fmtDate(r.last_seen)}</span> },
            ]} />
            <p className="mt-2 text-xs text-zinc-500">Only the technique and the script's site are recorded, never what the script read. Some sites use these features for normal reasons (charts, games, image editing).</p>
          </Card>
        )}
        <Card>
          <Table rows={s.data.destinations} empty="No destinations recorded." columns={[
            { key: 'request_site', label: 'Destination', render: (r) => <span className="font-medium text-zinc-200">{r.request_site}</span> },
            { key: 'party', label: 'Party', render: (r) => (r.third_party ? <Badge tone="sky">third-party</Badge> : <Badge>first-party</Badge>) },
            { key: 'tracker', label: 'Known tracker', render: (r) => (r.tracker_category ? <Badge tone="amber">{r.tracker_category.replace('_', ' ')} · {r.tracker_entity}</Badge> : <span className="text-zinc-500">unclassified</span>) },
            { key: 'hosts', label: 'Hosts', render: (r) => <span className="block min-w-56 text-xs text-zinc-400">{r.hosts.join(', ')}</span> },
            { key: 'request_types', label: 'Types', render: (r) => r.request_types.join(', ') },
            { key: 'requests', label: 'Requests' },
          ]} />
        </Card>
      </>}
    </Page>
  );
}
