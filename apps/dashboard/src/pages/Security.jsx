import { useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Card, ErrorBox, Loading, Page, Select, Stat, Table, fmtDate } from '../components/ui.jsx';
import { SafetyBadge } from '../components/safety.jsx';
import { WorldMap, countryName } from '../components/WorldMap.jsx';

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
        <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
          <Card title="Where your programs connect" right={<span className="text-xs text-zinc-500">{d.geo_source}</span>}>
            {d.countries.length ? <WorldMap countries={d.countries} /> : <p className="text-sm text-zinc-500">No public connections recorded yet.</p>}
            <p className="mt-2 text-xs text-zinc-500">Shade = number of connections; a yellow outline means a tracking company was reached there. A server's country is not always where your data ends up (CDNs, cloud regions).</p>
          </Card>
          <Card title="By country">
            <Table rows={d.countries} empty="Nothing yet." columns={[
              { key: 'country', label: 'Country', render: (r) => <span className="text-zinc-200">{countryName(r.country)}</span> },
              { key: 'programs', label: 'Programs' }, { key: 'connections', label: 'Connections' },
              { key: 'tracker_entities', label: 'Trackers', render: (r) => r.tracker_entities.join(', ') || '—' },
            ]} />
          </Card>
        </div>
        {d.idle.length > 0 && <Card title="While you were away" right={<Badge tone="amber">5+ idle minutes</Badge>}>
          <p className="mb-3 text-sm text-zinc-400">New connections opened when nobody had touched the keyboard or mouse for at least 5 minutes. Updates and sync are normal; trackers are worth a look.</p>
          <Table rows={d.idle} columns={[
            { key: 'process', label: 'Program', render: (r) => <span className="font-medium text-zinc-200">{r.process}</span> },
            { key: 'destination', label: 'Destination', render: (r) => <span className="flex gap-1">{r.destination}{r.tracker_entity && <Badge tone="amber">{r.tracker_entity}</Badge>}</span> },
            { key: 'times', label: 'Times' }, { key: 'last_seen', label: 'Last', render: (r) => fmtDate(r.last_seen) },
          ]} />
        </Card>}
        <Card title="Programs">
          <Table rows={d.processes} empty="Nothing yet. Link a computer on the Devices page and run the desktop app." columns={[
            { key: 'process', label: 'Program', render: (r) => <span className="font-medium text-zinc-200">{r.process}</span> },
            { key: 'privacy', label: 'Privacy score', render: (r) => <SafetyBadge safety={r.privacy} /> },
            { key: 'why', label: 'Why', render: (r) => <span className="block max-w-xs text-xs text-zinc-400">{r.privacy.deductions.map((x) => x.reason).join('; ') || 'Nothing found'}</span> },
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
