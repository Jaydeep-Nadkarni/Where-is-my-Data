// Data Lineage: where your data goes. Per website: you → the site → the companies it connects to,
// with the kinds of personal data you entered there. Plus the seed app's storage lineage.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow } from '@xyflow/react';
import { Globe, User } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page, Select, Table } from '../components/ui.jsx';
import { ReportButton } from '../components/ReportButton.jsx';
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

// ── Seed app: trace one person (D56) ──
const STORE_COLOR = { sqlite: '#338ced', backup: '#9887ef', export: '#9887ef', cache: '#9887ef', log: '#d28e05', json: '#d28e05' };
const ACCESS_LABEL = { 'seed.user_read': 'read their profile', 'seed.orders_read': 'read their orders', 'seed.admin_export': 'exported them in bulk', 'seed.marketing_blocked': 'marketing send blocked' };
const ACCESS_FROM = { 'seed.user_read': 'sqlite.users', 'seed.orders_read': 'sqlite.orders', 'seed.admin_export': 'sqlite.users', 'seed.marketing_blocked': 'sqlite.marketing_list' };
const RELATION = { foreign_key: 'linked record', linked_by_contact: 'same email/phone', copy: 'copied', derived: 'copied into', logged_by: 'written to log' };

function traceGraph(t) {
  const nodes = []; const edges = [];
  const held = t.stored.filter((s) => s.found > 0);
  const keys = new Set(held.map((s) => s.key));
  // Depth by following the verified copies from the customer table.
  const depth = { 'sqlite.users': 1 };
  for (let pass = 0; pass < 4; pass += 1) for (const f of t.flows) if (depth[f.from] && !depth[f.to]) depth[f.to] = depth[f.from] + 1;
  for (const k of keys) depth[k] ??= 1;
  const maxD = Math.max(1, ...Object.values(depth));
  const rows = {};
  nodes.push(node('person', 0, 0, t.name ?? t.subject_ref, `${t.subject_ref}${t.erased_at ? ' · deleted' : ''}`, '#00a888', 190));
  for (const s of held) {
    const d = depth[s.key]; rows[d] = (rows[d] ?? 0) + 1;
    nodes.push(node(s.key, d * 280, (rows[d] - 1) * 86, s.name, `${s.found} record${s.found === 1 ? '' : 's'} · ${s.fields.slice(0, 3).join(', ')}${s.fields.length > 3 ? '…' : ''}`, STORE_COLOR[s.storage_type] ?? '#71717a', 230));
  }
  // centre the person against column 1
  nodes[0].position.y = ((rows[1] ?? 1) - 1) * 43;
  edges.push(edge('p-users', 'person', 'sqlite.users', { label: 'signed up', color: '#00a888', width: 2 }));
  for (const s of held) if (s.key !== 'sqlite.users' && !t.flows.some((f) => f.to === s.key)) edges.push(edge(`p-${s.key}`, 'person', s.key, { color: '#00a888' }));
  for (const f of t.flows) edges.push(edge(`${f.from}-${f.to}`, f.from, f.to, { label: RELATION[f.relation] ?? f.relation, color: '#52525b' }));
  // Who touched it (reported by the seed app, actor not verified).
  t.accesses.forEach((a, i) => {
    const id = `acc-${i}`;
    nodes.push(node(id, (maxD + 1) * 280, i * 86, a.actor_id, `${ACCESS_LABEL[a.type] ?? a.type} · ${a.times}×`, a.type === 'seed.admin_export' ? '#e24d8b' : '#e76624', 200));
    const from = keys.has(ACCESS_FROM[a.type]) ? ACCESS_FROM[a.type] : 'sqlite.users';
    edges.push(edge(`${from}-${id}`, from, id, { label: a.type === 'seed.admin_export' ? 'exported' : 'read', color: a.type === 'seed.admin_export' ? '#e24d8b' : '#e76624', dashed: true }));
  });
  return { nodes, edges };
}

function PeoplePicker({ value, onPick }) {
  const { base } = useSession();
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const list = useAsync(() => api.get(`${base}/seed-people?q=${encodeURIComponent(q)}&offset=${offset}&limit=40`), [base, q, offset], ['subjects']);
  const d = list.data;
  return (
    <Card title="Customers in the seed shop" right={d && <span className="text-xs text-zinc-500">{d.total}</span>}>
      <Input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="Search id, name or city" aria-label="Search customers" />
      <ErrorBox error={list.error} />
      <ul className="mt-2 max-h-[34rem] space-y-0.5 overflow-y-auto">
        {(d?.rows ?? []).map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p.id)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${p.id === value ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-300 hover:bg-zinc-900'}`}>
              <span className="flex-1 truncate">{p.erased ? <span className="text-zinc-500">deleted</span> : p.name}<span className="block text-xs text-zinc-500">{p.id}{p.city ? ` · ${p.city}` : ''}</span></span>
              {p.orders > 0 && <span className="text-xs tabular-nums text-zinc-500">{p.orders} orders</span>}
            </button>
          </li>
        ))}
      </ul>
      {d && d.total > 40 && (
        <div className="mt-2 flex items-center justify-between text-xs text-zinc-500">
          <Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 40))}>Prev</Button>
          {offset + 1}–{Math.min(offset + 40, d.total)}
          <Button variant="secondary" disabled={offset + 40 >= d.total} onClick={() => setOffset(offset + 40)}>Next</Button>
        </div>
      )}
    </Card>
  );
}

function SeedLineage() {
  const { base } = useSession();
  const [ref, setRef] = useState('user_402');
  const tr = useAsync(() => api.get(`${base}/subjects/${encodeURIComponent(ref)}/trace`), [base, ref], ['subjects', 'events', 'incidents']);
  const t = tr.data;
  const graph = useMemo(() => (t ? traceGraph(t) : { nodes: [], edges: [] }), [t]);
  const held = t?.stored.filter((s) => s.found > 0) ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_1fr]">
      <PeoplePicker value={ref} onPick={setRef} />
      <div className="space-y-4">
        <Card title={t ? `Where ${t.name ?? t.subject_ref}'s data goes` : 'Where their data goes'}
          right={t && <span className="flex flex-wrap items-center gap-2"><ReportButton key={ref} base={base} kind="customer" refId={t.subject_ref} label="Signed PDF" /><Badge tone="red">{held.length} places</Badge><Badge tone="amber">{t.accesses.reduce((n, a) => n + a.times, 0)} accesses</Badge>{t.incidents.length > 0 && <Badge tone="red">{t.incidents.length} incident{t.incidents.length > 1 ? 's' : ''}</Badge>}</span>}>
          <ErrorBox error={tr.error} />
          {tr.loading && !t ? <Loading /> : t && (held.length ? <Flow key={ref} nodes={graph.nodes} edges={graph.edges} height={480} /> : <Empty>No personal data about this person is left in the seed app{t.erased_at ? ' (deleted)' : ''}.</Empty>)}
          <div className="mt-3 flex flex-wrap gap-3 text-xs text-zinc-400">
            {[['#00a888', 'The person'], ['#338ced', 'Database'], ['#9887ef', 'Copy (backup, export, cache)'], ['#d28e05', 'Log or analytics'], ['#e76624', 'Staff who read it'], ['#e24d8b', 'Bulk export']].map(([c, l]) => (
              <span key={l} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: c }} />{l}</span>
            ))}
          </div>
          <p className="mt-2 text-xs text-zinc-500">Places are found by reading the seed app's files now. Arrows between places are copies verified in the seed app's code. Dashed arrows are reads and exports reported by the seed app; the staff ids are not verified. Nothing outside the seed app is claimed.</p>
        </Card>
        {t && (
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Stored in">
              <Table rows={held.map((s) => ({ id: s.key, ...s }))} columns={[
                { key: 'name', label: 'Place' },
                { key: 'fields', label: 'Their data there', render: (s) => s.fields.join(', ') },
                { key: 'found', label: 'Records' },
                { key: 'matched_by', label: 'Found by', render: (s) => s.matched_by.join(', ') || '—' },
              ]} />
              {t.stored.some((s) => s.uncertain) && <p className="mt-2 text-xs text-amber-300">Some places also have uncertain matches (for example a shared phone number). Those are shown as counts only and are never changed.</p>}
            </Card>
            <Card title="Who accessed it">
              {!t.accesses.length ? <Empty>No reads or exports of this person reported yet.</Empty> : (
                <Table rows={t.accesses.map((a, i) => ({ id: i, ...a }))} columns={[
                  { key: 'actor_id', label: 'Who', render: (a) => <span className="flex gap-1">{a.actor_id}{!a.actor_verified && <Badge tone="amber">unverified</Badge>}</span> },
                  { key: 'type', label: 'What', render: (a) => ACCESS_LABEL[a.type] ?? a.type },
                  { key: 'times', label: 'Times' },
                  { key: 'last_seen', label: 'Last', render: (a) => new Date(a.last_seen).toLocaleString('en-IN') },
                ]} />
              )}
            </Card>
            {(t.incidents.length > 0 || t.messages.length > 0 || t.requests.length > 0 || t.deletions.length > 0) && (
              <Card title="Incidents, notices and requests" className="xl:col-span-2">
                <ul className="space-y-1 text-sm text-zinc-300">
                  {t.incidents.map((i) => <li key={i.id}><Badge tone="red">incident</Badge> {i.title} · <span className="text-zinc-500">{i.status.toLowerCase()} · their {i.fields.join(', ')}</span></li>)}
                  {t.messages.map((m, k) => <li key={`m${k}`}><Badge tone="violet">simulated email</Badge> {m.subject_line} · <span className="text-zinc-500">{m.read_at ? 'opened' : 'not opened'}</span></li>)}
                  {t.requests.map((r, k) => <li key={`r${k}`}><Badge tone="amber">request</Badge> {r.kind} · <span className="text-zinc-500">{r.status.replaceAll('_', ' ')}</span></li>)}
                  {t.deletions.map((d) => <li key={d.id}><Badge tone="green">deleted</Badge> {new Date(d.created_at).toLocaleString('en-IN')} · <span className="text-zinc-500">{d.status.replaceAll('_', ' ')}</span></li>)}
                </ul>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Lineage() {
  const [tab, setTab] = useState('web');
  return (
    <Page title="Data Lineage" subtitle="Where your data goes: the sites you use, the companies they pass you to, and what you gave them."
      actions={<div className="flex rounded-md border border-zinc-800 p-0.5 text-sm">
        {[['web', 'Websites', Globe], ['seed', 'Seed customers', User]].map(([k, label, Icon]) => (
          <button key={k} onClick={() => setTab(k)} className={`inline-flex items-center gap-1.5 rounded px-3 py-1 ${tab === k ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'}`}><Icon size={14} />{label}</button>
        ))}
      </div>}>
      {tab === 'web' ? <WebsiteFlows /> : <SeedLineage />}
    </Page>
  );
}
