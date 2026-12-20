import { useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Evidence, Input, Loading, Page, Table, fmtDate, statusTone } from '../components/ui.jsx';
import { EmailCheck, PasswordCheck } from './Personal.jsx';

export default function Incidents() {
  return <Routes><Route index element={<List />} /><Route path=":id" element={<Detail />} /></Routes>;
}

const stateBadge = (s) => (['CONFIRMED', 'CONTAINMENT'].includes(s) ? <Evidence.Confirmed /> : ['DETECTED', 'TRIAGE', 'INVESTIGATING'].includes(s) ? <Evidence.Suspected /> : null);

function List() {
  const { base, tenant, me } = useSession();
  const nav = useNavigate();
  const list = useAsync(() => api.get(`${base}/incidents?limit=100`), [base], ['incidents']);
  const cfg = useAsync(() => api.get(`${base}/breach-check`), [base]);
  const [error, setError] = useState(null);
  const run = async () => { setError(null); try { await api.post(`${base}/detection/run`); await list.reload(); } catch (e) { setError(e); } };
  return (
    <Page title="Incidents" subtitle="Has your data leaked? Check your email and passwords against known breaches, and review suspicious activity in the connected seed app."
      actions={['admin', 'owner'].includes(tenant.role) && <Button variant="secondary" icon={RefreshCw} onClick={run}>Run detection now</Button>}>
      <div className="grid gap-4 lg:grid-cols-2">
        <EmailCheck base={base} email={me.user.email} enabled={cfg.data?.email_check_enabled} loading={cfg.loading} />
        <PasswordCheck base={base} />
      </div>
      <ErrorBox error={error ?? list.error} />
      <Card title="Suspicious activity in the seed app" right={<span className="text-xs text-zinc-500">rules over seed telemetry · a detection is a suspicion until you confirm it</span>}>
        {list.loading && !list.data ? <Loading /> : (
          <Table rows={list.data?.incidents} onRow={(i) => nav(i.id)} empty="No incidents detected." columns={[
            { key: 'severity', label: 'Severity', render: (i) => <Badge tone={statusTone(i.severity)}>{i.severity}</Badge> },
            { key: 'title', label: 'Incident', render: (i) => <span className="block min-w-56 font-medium text-zinc-200">{i.title}</span> },
            { key: 'status', label: 'Status', render: (i) => <span className="flex gap-1"><Badge tone={statusTone(i.status)}>{i.status}</Badge>{stateBadge(i.status)}</span> },
            { key: 'actor_id', label: 'Actor', render: (i) => <span className="flex gap-1">{i.actor_id}{!i.actor_verified && <Evidence.Unverified />}</span> },
            { key: 'affected_subjects', label: 'People', render: (i) => `${i.affected_subjects}${i.affected_status === 'partial' ? ' (partial)' : ''}` },
            { key: 'event_count', label: 'Events' }, { key: 'last_seen', label: 'Last seen', render: (i) => fmtDate(i.last_seen) },
          ]} />
        )}
      </Card>
    </Page>
  );
}

const NEEDS_ADMIN = new Set(['CONFIRMED', 'FALSE_POSITIVE', 'CONTAINMENT', 'RESOLVED']);

function Detail() {
  const { id } = useParams();
  const { base, tenant } = useSession();
  const nav = useNavigate();
  const d = useAsync(() => api.get(`${base}/incidents/${id}`), [base, id], ['incidents']);
  const drafts = useAsync(() => api.get(`${base}/incidents/${id}/drafts`), [base, id]);
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const isAdmin = ['admin', 'owner'].includes(tenant.role);
  const move = async (to) => {
    setError(null);
    try { await api.post(`${base}/incidents/${id}/transition`, note ? { to, note } : { to }); setNote(''); await Promise.all([d.reload(), drafts.reload()]); } catch (e) { setError(e); }
  };
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <Page title="Incident"><ErrorBox error={d.error} /></Page>;
  const i = d.data;
  return (
    <Page title={i.title} subtitle={i.detection_reason} actions={<Button variant="secondary" icon={ArrowLeft} onClick={() => nav('..')}>Back</Button>}>
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={statusTone(i.status)}>{i.status}</Badge>{stateBadge(i.status)}<Badge tone={statusTone(i.severity)}>{i.severity}</Badge>
        <Badge title="Fixed rule specificity, not measured accuracy">rule confidence {i.confidence}</Badge>
        <Badge>{i.resource}</Badge>{!i.actor_verified && <Evidence.Unverified />}
      </div>
      <ErrorBox error={error} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Affected">
          <div className="text-2xl font-semibold">{i.affected.subjects}<span className="ml-2 text-sm font-normal text-zinc-400">people{i.affected_status === 'partial' ? ' (partial: some ids could not be traced)' : ''}</span></div>
          <div className="mt-3 space-y-1 text-sm">{i.affected.by_field.map((f) => <div key={f.field} className="flex justify-between"><span>{f.field}</span><span className="tabular-nums text-zinc-400">{f.subjects}</span></div>)}</div>
          <div className="mt-3 text-xs text-zinc-500">{i.record_count} records accessed over {i.event_count} events</div>
        </Card>
        <Card title="Review" className="lg:col-span-2">
          {i.allowed_transitions.length ? (
            <div className="space-y-2">
              <Input aria-label="Decision note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (required for confirm, false positive, containment, resolve)" />
              <div className="flex flex-wrap gap-2">
                {i.allowed_transitions.map((t) => <Button key={t} variant={t === 'CONFIRMED' ? 'danger' : 'secondary'} disabled={NEEDS_ADMIN.has(t) && !isAdmin} title={NEEDS_ADMIN.has(t) && !isAdmin ? 'Requires an admin' : ''} onClick={() => move(t)}>{t.replace('_', ' ').toLowerCase()}</Button>)}
              </div>
            </div>
          ) : <div className="text-sm text-zinc-400">Closed.</div>}
          <div className="mt-4"><Table rows={i.history} columns={[
            { key: 'to_status', label: 'Status', render: (h) => <Badge tone={statusTone(h.to_status)}>{h.to_status}</Badge> },
            { key: 'actor_type', label: 'By', render: (h) => (h.actor_type === 'system' ? 'detector' : 'person') }, { key: 'note', label: 'Note' }, { key: 'at', label: 'When', render: (h) => fmtDate(h.at) },
          ]} /></div>
        </Card>
      </div>
      <Card title="Evidence" className="mt-4">
        <Table rows={i.evidence.map((e) => ({ id: e.event_id, ...e.summary }))} columns={[
          { key: 'type', label: 'Event' }, { key: 'actor_id', label: 'Actor', render: (e) => <span className="flex gap-1">{e.actor_id}{!e.actor_verified && <Evidence.Unverified />}</span> },
          { key: 'rows', label: 'Rows' }, { key: 'columns', label: 'Columns', render: (e) => e.columns?.join(', ') }, { key: 'occurred_at', label: 'When', render: (e) => fmtDate(e.occurred_at) },
        ]} />
      </Card>
      {drafts.data && (
        <Card title="Drafts (not sent)" className="mt-4" right={<Badge tone={drafts.data.state === 'confirmed' ? 'red' : 'amber'}>{drafts.data.state}</Badge>}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div><div className="mb-1 text-xs uppercase text-zinc-500">Internal alert</div><p className="whitespace-pre-wrap text-sm text-zinc-300">{drafts.data.internal_alert}</p></div>
            <div><div className="mb-1 text-xs uppercase text-zinc-500">Notice to affected people</div><p className="whitespace-pre-wrap text-sm text-zinc-300">{drafts.data.affected_person_notice}</p></div>
          </div>
          <div className="mt-4 text-xs uppercase text-zinc-500">Regulator report draft</div>
          <pre className="mt-1 max-h-80 overflow-auto rounded bg-zinc-950 p-3 text-xs text-zinc-300">{JSON.stringify(drafts.data.regulator_report, null, 2)}</pre>
        </Card>
      )}
    </Page>
  );
}
