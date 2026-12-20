// Data Lineage: where your data goes. Per website: you → the site → the companies it connects to,
// with the kinds of personal data you entered there. Plus the seed app's storage lineage.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow } from '@xyflow/react';
import { Globe, Search, User } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page, Select, Table } from '../components/ui.jsx';
import { LEVEL, SafetyBadge, SafetyCard } from '../components/safety.jsx';

const CAT = {
  advertising: { color: '#ef4444', label: 'Advertising' }, social: { color: '#f43f5e', label: 'Social' }, session_replay: { color: '#dc2626', label: 'Session replay' },
  customer_data: { color: '#e11d48', label: 'Data broker' }, analytics: { color: '#f59e0b', label: 'Analytics' }, tag_manager: { color: '#eab308', label: 'Tag manager' },
};
const node = (id, x, y, label, sub, color = '#3f3f46', width = 200) => ({
  id, position: { x, y }, sourcePosition: 'right', targetPosition: 'left',
  data: { label: <div className="text-left"><div className="truncate text-xs font-medium">{label}</div>{sub && <div className="truncate text-[10px] text-zinc-400">{sub}</div>}</div> },
  style: { background: '#111113', color: '#e4e4e7', border: `1px solid ${color}`, borderLeft: `4px solid ${color}`, borderRadius: 8, width, padding: 8 },
});
const edge = (id, source, target, { label, color = '#52525b', dashed = false, width = 1.2 } = {}) => ({
  id, source, target, label, animated: dashed, markerEnd: { type: MarkerType.ArrowClosed, color },
  labelStyle: { fill: '#e4e4e7', fontSize: 10 }, labelBgStyle: { fill: '#09090b' }, labelBgPadding: [4, 2],
  style: { stroke: color, strokeWidth: width, strokeDasharray: dashed ? '5 4' : undefined },
});

const FIT = { padding: 0.12, maxZoom: 1.2 };
function Flow({ nodes, edges, height = 520 }) {
  // Re-fit after the nodes are measured and whenever the graph changes (fitView alone can run before layout settles).
  const rf = useRef(null);
  useEffect(() => { const t = setTimeout(() => rf.current?.fitView(FIT), 80); return () => clearTimeout(t); }, [nodes]);
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950" style={{ height }}>
      <ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={FIT} onInit={(i) => { rf.current = i; }} proOptions={{ hideAttribution: true }} nodesConnectable={false} minZoom={0.2}>
        <Background color="#1f1f23" gap={20} /><Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap gap-3 text-xs text-zinc-400">
      {Object.values(CAT).map((c) => <span key={c.label} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: c.color }} />{c.label}</span>)}
      <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-zinc-500" />Unclassified (not on our list; not "safe")</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block w-5 border-t border-dashed border-red-400" />Inferred: may see what you entered</span>
    </div>
  );
}

// One website in detail.
function siteGraph(site, detail) {
  const nodes = []; const edges = [];
  const l = detail.safety ? LEVEL[detail.safety.level] : null;
  const kinds = [...new Set(detail.forms.flatMap((f) => f.kinds))];
  nodes.push(node('you', 0, 200, 'You (this browser)', kinds.length ? `entered: ${kinds.join(', ')}` : 'browsing only', '#60a5fa', 180));
  nodes.push(node('site', 300, 200, site, detail.safety ? `safety ${detail.safety.score}/100 · ${l.label}` : 'first party', l?.color ?? '#71717a', 220));
  edges.push(edge('you-site', 'you', 'site', { label: kinds.length ? kinds.join(', ') : 'visit', color: kinds.length ? '#60a5fa' : '#52525b', width: kinds.length ? 2 : 1.2 }));
  // where forms were sent, if not the site itself
  detail.forms.filter((f) => f.action_site !== site).forEach((f, i) => {
    const id = `action-${f.action_site}`;
    if (!nodes.find((n) => n.id === id)) nodes.push(node(id, 300, 360 + i * 70, f.action_site, 'form sent here', '#60a5fa', 220));
    edges.push(edge(`form-${i}`, 'you', id, { label: f.kinds.join(', '), color: '#60a5fa', width: 2 }));
  });
  const third = detail.destinations.filter((d) => d.third_party);
  const trackers = third.filter((d) => d.tracker_category);
  const other = third.filter((d) => !d.tracker_category).slice(0, 12);
  const formTrackers = new Set(detail.forms.flatMap((f) => f.trackers_present));
  trackers.forEach((d, i) => {
    const c = CAT[d.tracker_category] ?? { color: '#f59e0b', label: d.tracker_category };
    nodes.push(node(`d-${d.request_site}`, 640, i * 64, `${d.tracker_entity} · ${d.request_site}`, `${c.label} · ${d.requests} requests`, c.color, 250));
    edges.push(edge(`e-${d.request_site}`, 'site', `d-${d.request_site}`, { color: c.color, width: 1 + Math.min(3, Math.log10(d.requests + 1)) }));
    if (kinds.length && formTrackers.has(d.request_site)) edges.push(edge(`k-${d.request_site}`, 'you', `d-${d.request_site}`, { label: `may see ${kinds.join(', ')}`, color: '#f87171', dashed: true }));
  });
  other.forEach((d, i) => {
    nodes.push(node(`d-${d.request_site}`, 960, i * 56, d.request_site, `unclassified · ${d.requests} requests`, '#52525b', 210));
    edges.push(edge(`e-${d.request_site}`, 'site', `d-${d.request_site}`, { color: '#3f3f46' }));
  });
  return { nodes, edges, trackers: trackers.length, other: third.length - trackers.length };
}

// All sites at once: you → sites → tracker companies.
function overviewGraph(sites) {
  const nodes = [node('you', 0, Math.max(0, (sites.length - 1) * 35), 'You', `${sites.length} sites`, '#60a5fa', 140)];
  const edges = [];
  const companies = new Map();
  sites.forEach((s, i) => {
    const l = s.safety ? LEVEL[s.safety.level] : null;
    nodes.push(node(`s-${s.page_site}`, 260, i * 70, s.page_site, `${s.safety ? `${s.safety.score}/100` : ''}${s.form_kinds.length ? ` · you gave ${s.form_kinds.join(', ')}` : ''}`, l?.color ?? '#71717a', 230));
    edges.push(edge(`y-${s.page_site}`, 'you', `s-${s.page_site}`, { label: s.form_kinds.length ? s.form_kinds.join(', ') : undefined, color: s.form_kinds.length ? '#60a5fa' : '#3f3f46', width: s.form_kinds.length ? 2 : 1 }));
    for (const e of s.tracker_entities) {
      if (!companies.has(e)) companies.set(e, { sites: 0 });
      companies.get(e).sites += 1;
      edges.push(edge(`c-${s.page_site}-${e}`, `s-${s.page_site}`, `c-${e}`, { color: '#f59e0b55' }));
    }
  });
  [...companies.entries()].sort((a, b) => b[1].sites - a[1].sites).forEach(([e, v], i) => {
    nodes.push(node(`c-${e}`, 600, i * 70, e, `seen on ${v.sites} site${v.sites > 1 ? 's' : ''}`, v.sites > 2 ? '#ef4444' : '#f59e0b', 190));
  });
  return { nodes, edges };
}

function WebsiteFlows() {
  const { base } = useSession();
  const [days, setDays] = useState(30);
  const [site, setSite] = useState('');
  const sum = useAsync(() => api.get(`${base}/websites?days=${days}`), [base, days], ['websites']);
  const det = useAsync(() => (site ? api.get(`${base}/websites/${encodeURIComponent(site)}?days=${days}`) : null), [base, site, days], ['websites']);
  const sites = sum.data?.sites ?? [];
  const graph = useMemo(() => {
    if (site && det.data) return siteGraph(site, det.data);
    if (!site && sites.length) return overviewGraph(sites.slice(0, 15));
    return null;
  }, [site, det.data, sites]);

  if (sum.loading && !sum.data) return <Loading />;
  return (
    <div className="grid gap-4 xl:grid-cols-[18rem_1fr]">
      <Card title="Websites" right={<Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90].map((n) => <option key={n} value={n}>{n} days</option>)}</Select>}>
        <ErrorBox error={sum.error} />
        <ul className="max-h-[560px] space-y-1 overflow-auto">
          <li><button onClick={() => setSite('')} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${!site ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}><Globe size={14} />All sites</button></li>
          {sites.map((s) => (
            <li key={s.page_site}><button onClick={() => setSite(s.page_site)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${site === s.page_site ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.safety ? LEVEL[s.safety.level].color : '#52525b' }} />
              <span className="flex-1 truncate">{s.page_site}</span><span className="text-xs text-zinc-500">{s.safety?.score ?? ''}</span>
            </button></li>
          ))}
        </ul>
        {!sites.length && <Empty>No browsing observed yet. Link the browser extension on the Devices page.</Empty>}
      </Card>
      <div className="space-y-4">
        <Card title={site ? `How your data flows on ${site}` : 'How your data flows across the sites you visit'}
          right={site && det.data && <SafetyBadge safety={det.data.safety} />}>
          {det.loading && site && !det.data ? <Loading /> : graph ? <Flow key={site || "all"} nodes={graph.nodes} edges={graph.edges} /> : <Empty>Nothing to show yet.</Empty>}
          <Legend />
          <p className="mt-2 text-xs text-zinc-500">
            <Badge tone="sky">Level 1</Badge> solid lines are connections your browser made. <Badge tone="amber">Level 2</Badge> data kinds come from the form check on your device (values are never recorded);
            a dashed red line means a tracker was loaded on the page where you entered them, so it may be able to see them. HTTPS contents are not visible.
          </p>
        </Card>
        {site && det.data && (
          <div className="grid gap-4 lg:grid-cols-2">
            <SafetyCard safety={det.data.safety} />
            <Card title="What you entered here">
              <Table rows={det.data.forms} empty="No personal details entered on this site." columns={[
                { key: 'kinds', label: 'Data', render: (f) => <div className="flex flex-wrap gap-1">{f.kinds.map((k) => <Badge key={k} tone="sky">{k}</Badge>)}</div> },
                { key: 'action_host', label: 'Sent to' },
                { key: 'secure', label: 'HTTPS', render: (f) => (f.secure ? <Badge tone="green">yes</Badge> : <Badge tone="red">no</Badge>) },
                { key: 'trackers_present', label: 'Trackers on the page', render: (f) => <span className="text-xs text-zinc-400">{f.trackers_present.join(', ') || '—'}</span> },
                { key: 'submissions', label: 'Times' },
              ]} />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

const COLUMN = { sqlite: 0, backup: 1, export: 1, cache: 1, json: 2, log: 2 };
function SeedLineage() {
  const { base } = useSession();
  const lin = useAsync(() => api.get(`${base}/lineage`), [base]);
  const [ref, setRef] = useState('user_402');
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);
  const { nodes, edges } = useMemo(() => {
    if (!lin.data) return { nodes: [], edges: [] };
    const rows = {};
    const ordered = [...lin.data.nodes].sort((a, b) => (a.key === 'sqlite.users' ? -1 : b.key === 'sqlite.users' ? 1 : 0));
    return {
      nodes: ordered.map((n) => {
        const col = COLUMN[n.storage_type] ?? 1;
        rows[col] = (rows[col] ?? 0) + 1;
        const hits = found?.assets?.[n.key]?.found;
        return node(n.key, col * 300, (rows[col] - 1) * 90, n.name, `${n.storage_type}${hits !== undefined ? ` · ${hits} found` : ''}`, hits ? '#ef4444' : '#3f3f46', 220);
      }),
      edges: lin.data.edges.map((e) => edge(e.id, e.from_key, e.to_key, { label: e.relation })),
    };
  }, [lin.data, found]);
  async function discover(e) {
    e.preventDefault(); setError(null);
    try { setFound(await api.post(`${base}/subjects/${encodeURIComponent(ref)}/discover`)); } catch (err) { setFound(null); setError(err); }
  }
  return (
    <Card title="Seed app: where one person's data is stored" right={<form onSubmit={discover} className="flex gap-2"><Input aria-label="Person id" value={ref} onChange={(e) => setRef(e.target.value)} className="w-36" /><Button icon={Search} type="submit">Find</Button></form>}>
      <ErrorBox error={lin.error ?? error} />
      {lin.loading ? <Loading /> : nodes.length ? <Flow nodes={nodes} edges={edges} height={440} /> : <Empty>The seed app is not connected to your account.</Empty>}
      {found && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <Badge tone="red">{found.total} places hold {found.subject_ref}'s data</Badge>
          <Badge tone="amber">{found.uncertain} uncertain matches</Badge>
          <Badge>matched by {found.identifiers_used.join(', ')}</Badge>
        </div>
      )}
      <p className="mt-2 text-xs text-zinc-500">Verified by inspecting the seed app. Search is read-only and returns places, never values.</p>
    </Card>
  );
}

export default function Lineage() {
  const [tab, setTab] = useState('web');
  return (
    <Page title="Data Lineage" subtitle="Where your data goes: the sites you use, the companies they pass you to, and what you gave them."
      actions={<div className="flex rounded-md border border-zinc-800 p-0.5 text-sm">
        {[['web', 'Websites', Globe], ['seed', 'Seed app', User]].map(([k, label, Icon]) => (
          <button key={k} onClick={() => setTab(k)} className={`inline-flex items-center gap-1.5 rounded px-3 py-1 ${tab === k ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'}`}><Icon size={14} />{label}</button>
        ))}
      </div>}>
      {tab === 'web' ? <WebsiteFlows /> : <SeedLineage />}
    </Page>
  );
}
