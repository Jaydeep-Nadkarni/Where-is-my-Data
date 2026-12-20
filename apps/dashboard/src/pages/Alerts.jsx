// Notification centre (D62, feature 25), signed reports (24) and alert settings.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellOff, CheckCheck, Download, RefreshCw, ShieldCheck, ShieldX } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Loading, Page, Table, fmtDate } from '../components/ui.jsx';

const TONE = { critical: 'red', warning: 'amber', info: 'sky' };

export default function Alerts() {
  const { base } = useSession();
  const n = useAsync(() => api.get(`${base}/notifications`), [base], ['notifications']);
  const [busy, setBusy] = useState(false);
  const scan = async () => { setBusy(true); try { await api.post(`${base}/notifications/scan`); await n.reload(); } finally { setBusy(false); } };
  const readAll = async () => { await api.post(`${base}/notifications/read`, {}); n.reload(); };
  const readOne = async (id) => { await api.post(`${base}/notifications/read`, { ids: [id] }); n.reload(); };
  if (n.loading && !n.data) return <Loading />;
  return (
    <Page title="Alerts" subtitle="Things worth a look, checked every minute by fixed rules. An alert is a signal, not proof of a problem."
      actions={<div className="flex gap-2"><Button variant="secondary" icon={RefreshCw} onClick={scan} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</Button>{n.data?.unread > 0 && <Button variant="secondary" icon={CheckCheck} onClick={readAll}>Mark all read</Button>}</div>}>
      <ErrorBox error={n.error} />
      <Card title={<span className="flex items-center gap-2"><Bell size={15} className="text-brand-400" />{n.data?.unread ? `${n.data.unread} unread` : 'All caught up'}</span>} flush>
        {!n.data?.items.length ? <p className="p-5 text-sm text-zinc-500">No alerts yet. They appear when a program contacts a new tracker, a site's score drops, a staff member touches far more records than usual, and so on.</p>
          : <ul className="divide-y divide-zinc-800/80">{n.data.items.map((a) => (
            <li key={a.id} className={`flex items-start gap-3 px-5 py-3.5 ${a.read_at ? 'opacity-60' : ''}`}>
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.read_at ? 'bg-zinc-700' : a.severity === 'critical' ? 'bg-red-400' : a.severity === 'warning' ? 'bg-amber-400' : 'bg-sky-400'}`} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium text-zinc-100">{a.title}</span><Badge tone={TONE[a.severity]}>{a.severity}</Badge></div>
                <p className="mt-0.5 text-[13px] text-zinc-400">{a.body}</p>
                <div className="mt-1 flex gap-3 text-xs text-zinc-500"><span>{fmtDate(a.created_at)}</span>{a.link && <Link to={a.link} className="text-brand-300 hover:text-brand-200">Open</Link>}{!a.read_at && <button onClick={() => readOne(a.id)} className="hover:text-zinc-300">Mark read</button>}</div>
              </div>
            </li>))}</ul>}
      </Card>
      <div className="grid gap-4 xl:grid-cols-2"><AlertSettings base={base} /><Reports base={base} /></div>
    </Page>
  );
}

function AlertSettings({ base }) {
  const s = useAsync(() => api.get(`${base}/settings`), [base]);
  const [days, setDays] = useState(''); const [msg, setMsg] = useState(null);
  if (!s.data) return <Card title="Alert settings"><ErrorBox error={s.error} /></Card>;
  const off = new Set(s.data.alerts_off);
  const save = async (body) => { try { await api.put(`${base}/settings`, body); setMsg('Saved'); s.reload(); } catch (e) { setMsg(e.message); } };
  return (
    <Card title="Alert settings">
      <div className="space-y-1.5">{Object.entries(s.data.alert_kinds).map(([k, label]) => (
        <label key={k} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-900">
          <span className="flex items-center gap-2 text-zinc-300">{off.has(k) ? <BellOff size={14} className="text-zinc-600" /> : <Bell size={14} className="text-brand-400" />}{label}</span>
          <input type="checkbox" checked={!off.has(k)} onChange={(e) => save({ alerts_off: e.target.checked ? [...off].filter((x) => x !== k) : [...off, k] })} className="accent-brand-500" />
        </label>))}</div>
      <form className="mt-4 flex items-end gap-2 border-t border-zinc-800 pt-4" onSubmit={(e) => { e.preventDefault(); save({ retention_days: Number(days) }); }}>
        <label className="flex-1 text-xs text-zinc-400">Retention period for shop customers (days)<Input type="number" min={30} max={3650} placeholder={String(s.data.retention_days)} value={days} onChange={(e) => setDays(e.target.value)} /></label>
        <Button type="submit" disabled={!days}>Save</Button>
      </form>
      {msg && <p className="mt-2 text-xs text-zinc-500">{msg}</p>}
    </Card>
  );
}

function Reports({ base }) {
  const r = useAsync(() => api.get(`${base}/reports`), [base], ['notifications']);
  const [checked, setChecked] = useState({});
  const verify = async (id) => setChecked({ ...checked, [id]: await api.get(`${base}/reports/${id}/verify`) });
  return (
    <Card title="Signed evidence reports">
      <Table rows={r.data?.reports ?? []} empty="None yet. Create one from an incident or a customer's trace in Data Lineage." columns={[
        { key: 'title', label: 'Report', render: (x) => <span className="text-zinc-200">{x.title}</span> },
        { key: 'created_at', label: 'Signed', render: (x) => fmtDate(x.created_at) },
        { key: 'check', label: 'Check', render: (x) => (checked[x.id] ? (checked[x.id].valid ? <Badge tone="green"><ShieldCheck size={12} />valid</Badge> : <Badge tone="red"><ShieldX size={12} />changed</Badge>) : <button onClick={() => verify(x.id)} className="text-xs text-brand-300 hover:text-brand-200">Verify</button>) },
        { key: 'pdf', label: '', render: (x) => <a href={`/api/v1${base}/reports/${x.id}/pdf`} download className="inline-flex items-center gap-1 text-xs text-brand-300 hover:text-brand-200"><Download size={12} />PDF</a> },
      ]} />
      <p className="mt-2 text-xs text-zinc-500">Each report's content is hashed and signed with this app's Ed25519 audit key. "Verify" re-checks both, so an edited report shows as changed.</p>
    </Card>
  );
}
