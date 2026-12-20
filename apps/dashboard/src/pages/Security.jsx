import { useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Card, ErrorBox, Loading, Page, Select, Stat, Table, fmtDate } from '../components/ui.jsx';

// Device-level network view from the desktop agent. Metadata only: program, address, port, times.
export default function Security() {
  const { base } = useSession();
  const [days, setDays] = useState(7);
  const n = useAsync(() => api.get(`${base}/network?days=${days}`), [base, days], ['network']);
  if (n.loading && !n.data) return <Loading />;
  const d = n.data;
  return (
    <Page title="Security Monitoring" subtitle="Which programs on linked computers connected where."
      actions={<Select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 7, 30].map((x) => <option key={x} value={x}>Last {x} day{x > 1 ? 's' : ''}</option>)}</Select>}>
      <ErrorBox error={n.error} />
      {d && <>
        <p className="text-xs text-zinc-500"><Badge tone="sky">Level 1: connection observed</Badge> From the Windows connection table, sampled every 5 seconds without admin rights.
          Names come from reverse DNS and may differ from what the program asked for; traffic volume and encrypted content are not visible. "New" means first seen in the last 24 hours, which is worth a look, not proof of a problem.</p>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Programs" value={d.totals.processes} /><Stat label="Remote addresses" value={d.totals.endpoints} />
          <Stat label="Connections seen" value={d.totals.connections} /><Stat label="Known tracker domains" value={d.totals.tracker_domains} tone="amber" />
        </div>
        <Card title="Programs">
          <Table rows={d.processes} empty="Nothing yet. Link a computer on the Devices page and run the desktop app." columns={[
            { key: 'process', label: 'Program', render: (r) => <span className="font-medium text-zinc-200">{r.process}</span> },
            { key: 'sites', label: 'Destinations' }, { key: 'endpoints', label: 'Addresses' }, { key: 'connections', label: 'Connections' },
            { key: 'tracker_entities', label: 'Tracker companies', render: (r) => r.tracker_entities.join(', ') || '—' },
            { key: 'last_seen', label: 'Last seen', render: (r) => fmtDate(r.last_seen) },
          ]} />
        </Card>
        <Card title="Destinations by program">
          <Table rows={d.destinations} empty="Nothing yet." columns={[
            { key: 'process', label: 'Program' },
            { key: 'destination', label: 'Destination', render: (r) => <span className="flex flex-wrap gap-1">{r.destination}{r.unresolved && <Badge>no reverse DNS</Badge>}{r.scope === 'private' && <Badge>local network</Badge>}{r.new_24h && <Badge tone="amber">new</Badge>}</span> },
            { key: 'tracker', label: 'Known tracker', render: (r) => (r.tracker_category ? <Badge tone="amber">{r.tracker_category.replace('_', ' ')} · {r.tracker_entity}</Badge> : <span className="text-zinc-500">unclassified</span>) },
            { key: 'ports', label: 'Ports', render: (r) => r.ports.join(', ') }, { key: 'connections', label: 'Connections' },
            { key: 'last_seen', label: 'Last seen', render: (r) => fmtDate(r.last_seen) },
          ]} />
        </Card>
      </>}
    </Page>
  );
}
