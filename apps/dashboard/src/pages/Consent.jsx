import { useState } from 'react';
import { Search, ShieldCheck, ShieldOff, CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Loading, Page, Table, fmtDate, statusTone } from '../components/ui.jsx';

export default function Consent() {
  const { base, tenant } = useSession();
  const purposes = useAsync(() => api.get(`${base}/consent/purposes`), [base]);
  const decisions = useAsync(() => api.get(`${base}/consent/decisions?limit=25`), [base]);
  const chain = useAsync(() => api.get(`${base}/consent/verify`), [base]);
  const [ref, setRef] = useState('user_402');
  const [subject, setSubject] = useState(null);
  const [error, setError] = useState(null);
  const canManage = ['admin', 'owner'].includes(tenant.role);

  async function load(r = ref) {
    setError(null);
    try {
      const [c, h] = await Promise.all([api.get(`${base}/subjects/${encodeURIComponent(r)}/consents`), api.get(`${base}/subjects/${encodeURIComponent(r)}/consent-history`)]);
      setSubject({ ref: r, consents: c.consents, history: h.events });
    } catch (e) { setSubject(null); setError(e); }
  }

  async function setField(purposeKey, field, granted) {
    setError(null);
    const p = purposes.data.purposes.find((x) => x.key === purposeKey);
    try {
      await api.put(`${base}/subjects/${encodeURIComponent(subject.ref)}/consents/${purposeKey}`, { fields: { [field]: granted }, notice_version: p.notice_version, context: { channel: 'web', note: 'recorded by staff in dashboard' } });
      await load(subject.ref); decisions.reload(); chain.reload();
    } catch (e) { setError(e); }
  }

  return (
    <Page title="Consent Management" subtitle="Consent is held per purpose and per field. Enforcement happens on the server; withdrawing takes effect on the next request."
      actions={chain.data && <Badge tone={chain.data.valid ? 'green' : 'red'}>Consent history chain: {chain.data.valid ? `valid (${chain.data.entries_verified} entries)` : 'INVALID'}</Badge>}>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Purposes" className="lg:col-span-1">
          {purposes.loading ? <Loading /> : <ErrorBox error={purposes.error} />}
          <ul className="space-y-3 text-sm">
            {purposes.data?.purposes.map((p) => (
              <li key={p.id}>
                <div className="font-medium text-zinc-200">{p.name} <span className="text-xs text-zinc-500">({p.key}, notice {p.notice_version})</span></div>
                <div className="text-xs text-zinc-400">{p.description}</div>
                <div className="mt-1 flex flex-wrap gap-1">{p.fields.map((f) => <Badge key={f}>{f}</Badge>)}</div>
              </li>
            ))}
            {purposes.data?.purposes.length === 0 && <li className="text-zinc-500">No purposes defined.</li>}
          </ul>
        </Card>
        <Card title="Subject consent" className="lg:col-span-2">
          <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); load(); }}>
            <Input aria-label="Subject reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Subject id, e.g. user_402" />
            <Button icon={Search} type="submit">Look up</Button>
          </form>
          <ErrorBox error={error} />
          {subject && (
            <div className="space-y-4">
              {Object.entries(subject.consents).map(([purpose, fields]) => (
                <div key={purpose}>
                  <div className="mb-2 text-xs uppercase text-zinc-500">{purpose}</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {Object.entries(fields).map(([field, s]) => (
                      <div key={field} className="flex items-center justify-between rounded border border-zinc-800 px-3 py-2 text-sm">
                        <span className="flex items-center gap-2">{s.granted ? <CheckCircle2 size={16} className="text-emerald-400" /> : <XCircle size={16} className="text-zinc-500" />}{field}</span>
                        {canManage && (s.granted
                          ? <Button variant="secondary" icon={ShieldOff} onClick={() => setField(purpose, field, false)}>Withdraw</Button>
                          : <Button variant="secondary" icon={ShieldCheck} onClick={() => setField(purpose, field, true)}>Grant</Button>)}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <div className="mb-2 text-xs uppercase text-zinc-500">History (hash-chained)</div>
                <Table rows={subject.history} empty="No consent changes recorded." columns={[
                  { key: 'seq', label: '#' },
                  { key: 'action', label: 'Action', render: (e) => <Badge tone={e.action === 'consent.granted' ? 'green' : 'zinc'}>{e.action.replace('consent.', '')}</Badge> },
                  { key: 'fields', label: 'Purpose · fields', render: (e) => `${e.details?.purpose} · ${e.details?.fields?.join(', ')}` },
                  { key: 'actor', label: 'Actor', render: (e) => `${e.actor_type}` },
                  { key: 'at', label: 'When', render: (e) => fmtDate(e.occurred_at) },
                ]} />
              </div>
            </div>
          )}
        </Card>
      </div>
      <Card title="Recent enforcement decisions" className="mt-4">
        <Table rows={decisions.data?.decisions} empty="No decisions yet." columns={[
          { key: 'allowed', label: 'Result', render: (d) => <Badge tone={d.allowed ? 'green' : 'red'}>{d.allowed ? 'allowed' : 'blocked'}</Badge> },
          { key: 'subject_ref', label: 'Subject' },
          { key: 'purpose_key', label: 'Purpose' },
          { key: 'fields', label: 'Fields', render: (d) => d.fields.join(', ') },
          { key: 'reason', label: 'Reason', render: (d) => <Badge tone={statusTone(d.allowed ? 'granted' : 'withdrawn')}>{d.reason}</Badge> },
          { key: 'operation', label: 'Operation' },
          { key: 'decided_at', label: 'When', render: (d) => fmtDate(d.decided_at) },
        ]} />
      </Card>
    </Page>
  );
}
