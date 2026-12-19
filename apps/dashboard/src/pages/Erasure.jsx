import { useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, FileSignature, Play, ListChecks, Plus } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Evidence, Input, Loading, Page, Select, Table, fmtDate, statusTone } from '../components/ui.jsx';

export default function Erasure() {
  return <Routes><Route index element={<List />} /><Route path=":id" element={<Detail />} /></Routes>;
}

function List() {
  const { base, tenant } = useSession();
  const nav = useNavigate();
  const reqs = useAsync(() => api.get(`${base}/erasure-requests`), [base]);
  const sched = useAsync(() => api.get(`${base}/retention/schedules`), [base]);
  const [ref, setRef] = useState('');
  const [error, setError] = useState(null);
  const canManage = ['admin', 'owner'].includes(tenant.role);
  async function create(e) {
    e.preventDefault(); setError(null);
    try { const r = await api.post(`${base}/erasure-requests`, { subject_ref: ref }); nav(r.id); } catch (err) { setError(err); }
  }
  return (
    <Page title="Erasure Management" subtitle="On-demand and retention erasure across every registered storage location, with per-location verification and a signed certificate.">
      {canManage && (
        <Card title="New erasure request" className="mb-4">
          <form onSubmit={create} className="flex gap-2"><Input aria-label="Subject reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Subject id, e.g. user_402" required /><Button icon={Plus} type="submit">Create</Button></form>
          <div className="mt-2"><ErrorBox error={error} /></div>
        </Card>
      )}
      <Card title="Requests">
        {reqs.loading ? <Loading /> : <ErrorBox error={reqs.error} />}
        <Table rows={reqs.data?.requests} onRow={(r) => nav(r.id)} empty="No erasure requests yet." columns={[
          { key: 'external_ref', label: 'Subject' }, { key: 'kind', label: 'Kind', render: (r) => <Badge>{r.kind}</Badge> },
          { key: 'status', label: 'Status', render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
          { key: 'identity_method', label: 'Identity', render: (r) => <>{r.identity_method ?? '—'} {r.identity_method === 'email_otp_simulated' && <Evidence.Simulated />}</> },
          { key: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
        ]} />
      </Card>
      <Card title="Retention schedules" className="mt-4">
        <Table rows={sched.data?.schedules} empty="No retention schedules." columns={[
          { key: 'external_ref', label: 'Subject' }, { key: 'reason', label: 'Reason' }, { key: 'due_at', label: 'Due', render: (s) => fmtDate(s.due_at) },
          { key: 'notice_days', label: 'Notice (days)' }, { key: 'status', label: 'Status', render: (s) => <Badge tone={statusTone(s.status)}>{s.status}</Badge> },
          { key: 'notice_sent_at', label: 'Notice', render: (s) => s.notice_sent_at ? <>{fmtDate(s.notice_sent_at)} <Evidence.Simulated /></> : '—' },
        ]} />
      </Card>
    </Page>
  );
}

function Detail() {
  const { id } = useParams();
  const { base, tenant } = useSession();
  const nav = useNavigate();
  const d = useAsync(() => api.get(`${base}/erasure-requests/${id}`), [base, id]);
  const [method, setMethod] = useState('staff_document_check');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cert, setCert] = useState(null);
  const canManage = ['admin', 'owner'].includes(tenant.role);
  const act = async (path, body) => { setBusy(true); setError(null); try { await api.post(`${base}/erasure-requests/${id}/${path}`, body); await d.reload(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const showCert = async () => {
    setError(null);
    try { const [c, v] = await Promise.all([api.get(`${base}/erasure-requests/${id}/certificate`), api.get(`${base}/erasure-requests/${id}/certificate/verify`)]); setCert({ ...c, verify: v }); } catch (e) { setError(e); }
  };
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <Page title="Erasure request"><ErrorBox error={d.error} /></Page>;
  const r = d.data;
  return (
    <Page title={`Erasure of ${r.external_ref}`} subtitle={`${r.kind} request · created ${fmtDate(r.created_at)}`}
      actions={<Button variant="secondary" icon={ArrowLeft} onClick={() => nav('..')}>Back</Button>}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={statusTone(r.status)}>{r.status}</Badge>
        {r.blocked_reason && <Badge tone="amber">blocked: {r.blocked_reason}</Badge>}
        <Badge>identifiers held: {r.identifiers_held}</Badge>
      </div>
      <ErrorBox error={error} />
      {canManage && (
        <Card title="Workflow" className="my-4">
          <div className="flex flex-wrap items-center gap-2">
            {r.status === 'received' && (<>
              <Select aria-label="Identity method" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="staff_document_check">Staff document check</option><option value="account_session">Signed-in account session</option><option value="email_otp_simulated">Email OTP (simulated)</option>
              </Select>
              <Button icon={BadgeCheck} disabled={busy} onClick={() => act('verify-identity', { method })}>Record identity verification</Button>
            </>)}
            {r.status === 'identity_verified' && <Button icon={ListChecks} disabled={busy} onClick={() => act('plan')}>Discover and plan</Button>}
            {['planned', 'completed_with_exceptions'].includes(r.status) && !r.certificate_id && <Button variant="danger" icon={Play} disabled={busy} onClick={() => act('execute')}>{r.status === 'planned' ? 'Execute erasure' : 'Retry failed locations'}</Button>}
            {r.status === 'completed_with_exceptions' && !r.certificate_id && <Button variant="secondary" icon={FileSignature} disabled={busy} onClick={() => act('certificate')}>Finalise with exceptions</Button>}
            {r.certificate_id && <Button variant="secondary" icon={FileSignature} onClick={showCert}>View certificate</Button>}
            {busy && <span className="text-sm text-zinc-400">Working…</span>}
          </div>
        </Card>
      )}
      {r.plan && (
        <div className="mb-4 flex flex-wrap gap-2 text-sm">
          <Badge tone="red">{r.plan.total} records found</Badge><Badge tone="amber">{r.plan.uncertain} uncertain (not processed)</Badge>
          {r.plan.dependencies?.map((x) => <Badge key={x.referenced_by}>{x.asset} referenced by {x.referenced_by}: {x.consequence}</Badge>)}
        </div>
      )}
      <Card title="Storage actions">
        <Table rows={r.actions} empty="No plan yet." columns={[
          { key: 'asset', label: 'Storage' }, { key: 'strategy', label: 'Strategy', render: (a) => <span className="block min-w-56">{a.strategy}</span> }, { key: 'planned_count', label: 'Found' },
          { key: 'processed_count', label: 'Processed', render: (a) => a.processed_count ?? '—' }, { key: 'uncertain', label: 'Uncertain' },
          { key: 'outcome', label: 'Outcome', render: (a) => <Badge tone={statusTone(a.outcome)}>{a.outcome}</Badge> },
          { key: 'verification', label: 'Verification', render: (a) => (a.verification === 'verified' ? <Evidence.Verified /> : <Badge tone={statusTone(a.verification)}>{a.verification}</Badge>) },
          { key: 'attempts', label: 'Attempts' }, { key: 'error', label: 'Error', render: (a) => a.error ?? '' },
        ]} />
      </Card>
      {cert && (
        <Card title="Erasure certificate" className="mt-4" right={<Badge tone={cert.verify.valid ? 'green' : 'red'}>Signature {cert.verify.valid ? 'valid' : 'INVALID'} · key {cert.key_id}</Badge>}>
          <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-zinc-400">{cert.body.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          <pre className="max-h-96 overflow-auto rounded bg-zinc-950 p-3 text-xs text-zinc-300">{JSON.stringify(cert.body, null, 2)}</pre>
        </Card>
      )}
    </Page>
  );
}

