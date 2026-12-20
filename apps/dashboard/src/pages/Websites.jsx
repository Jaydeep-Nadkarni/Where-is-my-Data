import { useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Loading, Page, Select, Stat, Table, fmtDate } from '../components/ui.jsx';
import { SafetyBadge, SafetyCard } from '../components/safety.jsx';

export default function Websites() {
  return <Routes><Route index element={<Summary />} /><Route path=":site" element={<Site />} /></Routes>;
}

export const EvidenceNote = ({ version }) => (
  <p className="text-xs text-zinc-500">
    <Badge tone="sky">Level 1: connection observed</Badge> Each row means your browser connected to that domain while on the site. It does not show what data was sent:
    page contents and HTTPS payloads are not visible to the extension. Tracker labels come from a small curated list (version {version}); domains not on it are unclassified, not safe.
  </p>
);

function Summary() {
  const { base } = useSession();
  const nav = useNavigate();
  const [days, setDays] = useState(7);
  const s = useAsync(() => api.get(`${base}/websites?days=${days}`), [base, days], ['websites']);
  if (s.loading && !s.data) return <Loading />;
  const d = s.data;
  return (
    <Page title="Websites and Trackers" subtitle="Sites you visited in linked browsers and the companies they connected to."
      actions={<Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 7, 30, 90].map((n) => <option key={n} value={n}>Last {n} day{n > 1 ? 's' : ''}</option>)}</Select>}>
      <ErrorBox error={s.error} />
      {d && <>
        <EvidenceNote version={d.registry_version} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Sites visited" value={d.totals.sites} />
          <Stat label="Requests observed" value={d.totals.requests} />
          <Stat label="Third-party requests" value={d.totals.third_party_requests} hint={d.totals.requests ? `${Math.round((100 * d.totals.third_party_requests) / d.totals.requests)}% of all` : null} />
          <Stat label="Known tracker domains" value={d.totals.tracker_domains} tone="amber" />
        </div>
        {d.categories.length > 0 && (
          <Card title="Tracker requests by category">
            <div className="h-56"><ResponsiveContainer><BarChart data={d.categories.map((c) => ({ ...c, category: c.category.replace('_', ' ') }))} layout="vertical" margin={{ left: 40 }}>
              <XAxis type="number" stroke="#71717a" fontSize={12} /><YAxis type="category" dataKey="category" stroke="#71717a" fontSize={12} width={110} />
              <Tooltip contentStyle={{ background: '#18181b', border: '1px solid #27272a' }} /><Bar dataKey="requests" fill="#f59e0b" radius={[0, 3, 3, 0]} />
            </BarChart></ResponsiveContainer></div>
          </Card>
        )}
        {d.forms.length > 0 && (
          <Card title="Personal data you entered on websites (kinds only)">
            <div className="flex flex-wrap gap-2">{d.forms.map((f) => <Badge key={f.kind} tone="sky">{f.kind} · {f.sites} site{f.sites > 1 ? 's' : ''}</Badge>)}</div>
          </Card>
        )}
        <Card title="Sites">
          <Table rows={d.sites} onRow={(r) => nav(encodeURIComponent(r.page_site))} empty="Nothing observed yet. Link a browser on the Devices page, then browse as usual." columns={[
            { key: 'page_site', label: 'Site', render: (r) => <span className="font-medium text-zinc-200">{r.page_site}</span> },
            { key: 'safety', label: 'Safety', render: (r) => <SafetyBadge safety={r.safety} /> },
            { key: 'form_kinds', label: 'You entered', render: (r) => (r.form_kinds.length ? <span className="text-xs text-sky-300">{r.form_kinds.join(', ')}</span> : <span className="text-zinc-600">—</span>) },
            { key: 'tracker_domains', label: 'Known trackers', render: (r) => (r.tracker_domains ? <Badge tone="amber">{r.tracker_domains}</Badge> : '0') },
            { key: 'tracker_entities', label: 'Companies', render: (r) => <span className="block min-w-56">{r.tracker_entities.join(', ') || '—'}</span> },
            { key: 'third_party_domains', label: 'Third-party domains' }, { key: 'requests', label: 'Requests' },
            { key: 'last_seen', label: 'Last seen', render: (r) => fmtDate(r.last_seen) },
          ]} />
        </Card>
      </>}
    </Page>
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
