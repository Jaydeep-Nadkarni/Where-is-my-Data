import { useMemo, useState } from 'react';
import { Background, Controls, ReactFlow } from '@xyflow/react';
import { Search } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page, Table } from '../components/ui.jsx';

const COLUMN = { sqlite: 0, backup: 1, export: 1, cache: 1, json: 2, log: 2 };

export default function Lineage() {
  const { base } = useSession();
  const lin = useAsync(() => api.get(`${base}/lineage`), [base]);
  const assets = useAsync(() => api.get(`${base}/assets`), [base]);
  const [ref, setRef] = useState('user_402');
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);

  const { nodes, edges } = useMemo(() => {
    if (!lin.data) return { nodes: [], edges: [] };
    const rows = {};
    const ordered = [...lin.data.nodes].sort((a, b) => (a.key === 'sqlite.users' ? -1 : b.key === 'sqlite.users' ? 1 : 0));
    const nodes = ordered.map((n) => {
      const col = COLUMN[n.storage_type] ?? 1;
      rows[col] = (rows[col] ?? 0) + 1;
      const hits = found?.assets?.[n.key]?.found;
      return {
        id: n.key, position: { x: col * 300, y: (rows[col] - 1) * 90 },
        data: { label: <div className="text-left"><div className="text-xs font-medium">{n.name}</div><div className="text-[10px] text-zinc-500">{n.storage_type}{hits !== undefined ? ` · ${hits} found` : ''}</div></div> },
        style: { background: hits ? '#3f1d1d' : '#18181b', color: '#e4e4e7', border: `1px solid ${hits ? '#b91c1c' : '#3f3f46'}`, borderRadius: 6, width: 220 },
      };
    });
    const edges = lin.data.edges.map((e) => ({ id: e.id, source: e.from_key, target: e.to_key, label: e.relation, labelStyle: { fill: '#a1a1aa', fontSize: 10 }, labelBgStyle: { fill: '#09090b' }, style: { stroke: '#52525b' } }));
    return { nodes, edges };
  }, [lin.data, found]);

  async function discover(e) {
    e.preventDefault(); setError(null);
    try { setFound(await api.post(`${base}/subjects/${encodeURIComponent(ref)}/discover`)); } catch (err) { setFound(null); setError(err); }
  }

  return (
    <Page title="Data Lineage" subtitle="Storage locations and relationships of the integrated seed app, verified by inspection. Discovery is read-only and returns locations, never values.">
      <ErrorBox error={lin.error ?? assets.error} />
      <Card title="Lineage" right={<form onSubmit={discover} className="flex gap-2"><Input aria-label="Subject reference" value={ref} onChange={(e) => setRef(e.target.value)} className="w-40" /><Button icon={Search} type="submit">Discover subject</Button></form>}>
        <ErrorBox error={error} />
        {lin.loading ? <Loading /> : nodes.length ? (
          <div className="h-[460px] rounded border border-zinc-800"><ReactFlow nodes={nodes} edges={edges} fitView proOptions={{ hideAttribution: true }}><Background color="#27272a" /><Controls /></ReactFlow></div>
        ) : <Empty>No storage registered. Register the seed app in Settings.</Empty>}
        {found && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <Badge tone="red">{found.total} locations hold {found.subject_ref}'s data</Badge>
            <Badge tone="amber">{found.uncertain} uncertain matches (never erased)</Badge>
            <Badge>matched by {found.identifiers_used.join(', ')}</Badge>
          </div>
        )}
      </Card>
      <Card title="Storage registry" className="mt-4">
        <Table rows={assets.data?.assets} columns={[
          { key: 'name', label: 'Storage' }, { key: 'storage_type', label: 'Type', render: (a) => <Badge>{a.storage_type}</Badge> },
          { key: 'personal_fields', label: 'Personal fields', render: (a) => a.personal_fields.join(', ') },
          { key: 'subject_key', label: 'Subject mapping' }, { key: 'erasure_strategy', label: 'Erasure strategy' },
        ]} />
      </Card>
    </Page>
  );
}
