// Seed-shop governance cards (D62): retention scanner (18), staff behaviour baseline (20), data minimisation (21).
import { useState } from 'react';
import { Clock, UserCheck, Scissors } from 'lucide-react';
import { api } from '../api.js';
import { useAsync } from '../useAsync.js';
import { Badge, Card, ErrorBox, Loading, Select, Table, fmtDate } from './ui.jsx';

export function Retention({ base }) {
  const [days, setDays] = useState('');
  const r = useAsync(() => api.get(`${base}/retention${days ? `?days=${days}` : ''}`), [base, days], ['subjects']);
  return (
    <Card title={<span className="flex items-center gap-2"><Clock size={15} className="text-amber-400" />Kept too long</span>}
      right={<Select value={days} onChange={(e) => setDays(e.target.value)}><option value="">Your setting</option>{[180, 365, 730, 1095].map((d) => <option key={d} value={d}>{d} days</option>)}</Select>}>
      <ErrorBox error={r.error} />
      {!r.data ? <Loading /> : <>
        <p className="text-sm text-zinc-300"><b className="text-2xl font-semibold text-amber-200">{r.data.due}</b> of {r.data.customers} customers have had no activity for more than {r.data.retention_days} days.</p>
        <div className="mt-3 flex gap-2">{r.data.buckets.map((b) => <span key={b.days} className="rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400"><b className="text-zinc-200">{b.customers}</b> inactive &gt; {b.days} d</span>)}</div>
        <div className="mt-3 max-h-56 overflow-y-auto"><Table rows={r.data.people.slice(0, 50)} columns={[
          { key: 'id', label: 'Customer', render: (p) => <span className="font-mono text-xs text-zinc-200">{p.id}</span> },
          { key: 'last_activity', label: 'Last activity', render: (p) => fmtDate(p.last_activity) },
          { key: 'inactive_days', label: 'Idle days' }, { key: 'orders', label: 'Orders' },
          { key: 'req', label: '', render: (p) => (p.deletion_requested ? <Badge tone="sky">deletion requested</Badge> : null) },
        ]} /></div>
        <p className="mt-2 text-xs text-zinc-500">{r.data.basis} {r.data.action}</p>
      </>}
    </Card>
  );
}

export function StaffBaseline({ base }) {
  const r = useAsync(() => api.get(`${base}/staff-baseline`), [base], ['incidents']);
  return (
    <Card title={<span className="flex items-center gap-2"><UserCheck size={15} className="text-brand-400" />Staff activity vs their usual</span>}>
      <ErrorBox error={r.error} />
      {!r.data ? <Loading /> : <>
        <Table rows={r.data.actors} empty="No staff activity reported by the shop in the last 30 days." columns={[
          { key: 'actor_id', label: 'Staff', render: (a) => <span className="flex items-center gap-1.5 text-zinc-200">{a.actor_id}{!a.actor_verified && <Badge tone="amber" title="Reported by the shop, not authenticated">unverified</Badge>}</span> },
          { key: 'usual_per_day', label: 'Usual / day' }, { key: 'today', label: 'Today' },
          { key: 'spike', label: '', render: (a) => (a.spike ? <Badge tone="red">{a.times_usual}x usual</Badge> : a.basis ? <span className="text-xs text-zinc-500">{a.basis}</span> : <span className="text-xs text-zinc-500">normal</span>) },
        ]} />
        <p className="mt-2 text-xs text-zinc-500">Records touched per day, from the shop's own activity events. Flag rule: {r.data.rule}. A spike raises an alert; it is not proof of misuse.</p>
      </>}
    </Card>
  );
}

export function Minimisation({ base }) {
  const r = useAsync(() => api.get(`${base}/minimisation`), [base], ['subjects']);
  return (
    <Card title={<span className="flex items-center gap-2"><Scissors size={15} className="text-brand-400" />Data you could stop keeping</span>}>
      <ErrorBox error={r.error} />
      {!r.data ? <Loading /> : <>
        <Table rows={r.data.families} columns={[
          { key: 'family', label: 'Data', render: (f) => <span className="font-medium capitalize text-zinc-200">{f.family}</span> },
          { key: 'copies', label: 'Kept in', render: (f) => <span className="text-xs text-zinc-400" title={f.places.map((p) => p.name).join('\n')}>{f.copies} place{f.copies > 1 ? 's' : ''}{f.extra_copies ? <span className="text-amber-300"> ({f.extra_copies} extra)</span> : ''}</span> },
          { key: 'read_times', label: 'Read by the app', render: (f) => (f.read_times ? `${f.read_times} times` : <Badge tone="amber">never seen</Badge>) },
          { key: 'suggestion', label: 'Suggestion', render: (f) => <span className="block max-w-md text-xs text-zinc-400">{f.suggestion}</span> },
        ]} />
        <p className="mt-2 text-xs text-zinc-500">{r.data.basis}</p>
      </>}
    </Card>
  );
}
