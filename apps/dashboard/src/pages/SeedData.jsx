// Everything the seed app stores, shown directly from its real files (page by page), and deleting a person from it (D54).
import { useState } from 'react';
import { CheckCircle2, Inbox, ChevronLeft, ChevronRight, Database, FileJson, FileText, HardDrive, Search, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { BlastRadius, SensitiveFinder } from '../components/LeakTools.jsx';
import { Retention, Minimisation, StaffBaseline } from '../components/Governance.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page, Table, fmtDate, statusTone } from '../components/ui.jsx';

const ICON = { sqlite: Database, log: FileText, json: FileJson, export: FileJson, cache: HardDrive, backup: HardDrive };
const LIMIT = 100;

export default function SeedData() {
  const { base } = useSession();
  const assets = useAsync(() => api.get(`${base}/assets`), [base]);
  const [key, setKey] = useState('sqlite.users');
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState('');
  const page = useAsync(() => api.get(`${base}/seed-data/${key}?offset=${offset}&limit=${LIMIT}`), [base, key, offset], ['subjects']);
  const [person, setPerson] = useState('');

  if (assets.loading) return <Loading />;
  if (assets.error) return <Page title="Seed Data"><ErrorBox error={assets.error} /></Page>;
  const list = assets.data.assets;
  if (!list.length) return <Page title="Seed Data"><Empty>The seed app is not connected to your account yet. Run <code>node backend/scripts/link-seed.js &lt;your email&gt;</code>.</Empty></Page>;
  const current = list.find((a) => a.key === key);
  const rows = (page.data?.rows ?? []).filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q.toLowerCase()));
  const pick = (k) => { setKey(k); setOffset(0); setQ(''); };

  return (
    <Page title="Seed Data" subtitle="Everything the seed app stores, read straight from its database, logs and files. Viewing changes nothing; deleting a person below changes the seed app's real data.">
      <CustomerRequests base={base} />
      <DeletePerson base={base} person={person} setPerson={setPerson} />
      <div className="grid gap-4 xl:grid-cols-2"><BlastRadius base={base} assets={list} /><SensitiveFinder base={base} /></div>
      <div className="grid gap-4 xl:grid-cols-2"><Retention base={base} /><StaffBaseline base={base} /></div>
      <Minimisation base={base} />
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card title="Storage locations">
          <ul className="space-y-1">
            {list.map((a) => {
              const Icon = ICON[a.storage_type] ?? Database;
              return (
                <li key={a.key}>
                  <button onClick={() => pick(a.key)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${a.key === key ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:bg-zinc-900'}`}>
                    <Icon size={14} className="shrink-0" /><span className="truncate">{a.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title={current?.name ?? key} right={page.data && <span className="text-xs text-zinc-500">{page.data.total.toLocaleString()} records</span>}>
          {current && (
            <div className="mb-3 flex flex-wrap items-center gap-1 text-xs text-zinc-400">
              <span>Personal fields:</span>{current.personal_fields.map((f) => <Badge key={f} tone="amber">{f}</Badge>)}
            </div>
          )}
          <div className="mb-3 flex items-center gap-2">
            <div className="relative flex-1"><Search size={14} className="absolute left-2 top-2.5 text-zinc-500" /><Input className="pl-7" aria-label="Filter this page" placeholder="Filter this page" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Button variant="secondary" icon={ChevronLeft} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - LIMIT))}>Prev</Button>
            <span className="text-xs text-zinc-500">{page.data ? `${offset + 1}–${Math.min(offset + LIMIT, page.data.total)}` : ''}</span>
            <Button variant="secondary" icon={ChevronRight} disabled={!page.data || offset + LIMIT >= page.data.total} onClick={() => setOffset(offset + LIMIT)}>Next</Button>
          </div>
          {page.loading ? <Loading /> : page.error ? <ErrorBox error={page.error} /> : (
            <div className="max-h-[65vh] overflow-auto rounded border border-zinc-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-zinc-900 text-zinc-400"><tr>{page.data.columns.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1.5 font-medium">{c}</th>)}</tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} onClick={key === 'sqlite.users' && r.id ? () => { setPerson(r.id); window.scrollTo({ top: 0, behavior: 'smooth' }); } : undefined}
                      title={key === 'sqlite.users' ? 'Select this person to delete' : undefined}
                      className={`border-t border-zinc-800/70 hover:bg-zinc-900/60 ${key === 'sqlite.users' ? 'cursor-pointer' : ''}`}>
                      {page.data.columns.map((c) => <td key={c} className={`px-2 py-1 align-top text-zinc-300 ${c === 'text' || c === 'message' ? 'min-w-[28rem] whitespace-pre-wrap break-words' : 'whitespace-nowrap'}`}>{r[c] === null || r[c] === undefined ? <span className="text-zinc-600">null</span> : String(r[c])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <div className="p-4 text-sm text-zinc-500">No matching records on this page.</div>}
            </div>
          )}
          <p className="mt-2 text-xs text-zinc-600">Synthetic data supplied with the seed app. Each view is recorded in your audit log.{key === 'sqlite.users' && ' Click a person to select them for deletion.'}</p>
        </Card>
      </div>
    </Page>
  );
}

const VERIFY = { verified: { tone: 'green', Icon: CheckCircle2, label: 'verified gone' }, unverified: { tone: 'amber', Icon: XCircle, label: 'still found' }, failed: { tone: 'red', Icon: XCircle, label: 'failed' } };

function DeletePerson({ base, person, setPerson }) {
  const [found, setFound] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState({});
  const history = useAsync(() => api.get(`${base}/deletions`), [base], ['subjects']);
  const ref = person.trim();

  async function find(e) {
    e?.preventDefault(); setState({}); setFound(null); setConfirm('');
    try { setFound(await api.post(`${base}/subjects/${encodeURIComponent(ref)}/discover`)); } catch (err) { setState({ error: err }); }
  }
  async function run() {
    setState({ busy: true });
    try {
      const out = await api.post(`${base}/subjects/${encodeURIComponent(ref)}/delete`, { confirm });
      setState({ result: out }); setFound(null); setConfirm(''); history.reload();
    } catch (err) { setState({ error: err }); }
  }
  async function verify(id) {
    try { const v = await api.get(`${base}/deletions/${id}/verify`); setState((s) => ({ ...s, verified: { id, ...v } })); } catch (err) { setState((s) => ({ ...s, error: err })); }
  }
  const r = state.result;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <Card title={<span className="flex items-center gap-2"><Trash2 size={15} className="text-red-400" />Delete a person from the seed app</span>}>
        <p className="mb-3 text-sm text-zinc-400">Removes this person's personal data from every place the seed app keeps it (database, logs, analytics, export, cache and backup), then checks each place again. Orders stay, without the address and phone, so the shop's records stay valid.</p>
        <form onSubmit={find} className="flex gap-2">
          <Input aria-label="Person id" placeholder="Person id, e.g. user_402" value={person} onChange={(e) => { setPerson(e.target.value); setFound(null); }} className="max-w-xs" />
          <Button variant="secondary" icon={Search} disabled={!ref}>Find their data</Button>
        </form>
        <ErrorBox error={state.error} />
        {found && (
          <div className="mt-4 rounded-lg border border-red-900/60 bg-red-950/20 p-4">
            <div className="text-sm text-zinc-200"><b>{found.total}</b> records in <b>{found.assets_with_data.length}</b> places hold {found.subject_ref}'s data
              {found.uncertain > 0 && <span className="text-zinc-400"> · {found.uncertain} uncertain matches will be left alone</span>}.</div>
            <div className="mt-2 flex flex-wrap gap-1">{found.assets_with_data.map((k) => <Badge key={k} tone="red">{k} · {found.assets[k].found}</Badge>)}</div>
            {found.total === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing to delete.</p> : <>
              <label className="mt-4 block text-xs text-zinc-400">This cannot be undone. Type <code className="text-zinc-200">{found.subject_ref}</code> to confirm.</label>
              <div className="mt-1 flex gap-2">
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} className="max-w-xs" aria-label="Confirm person id" />
                <Button variant="danger" icon={Trash2} disabled={confirm !== found.subject_ref || state.busy} onClick={run}>{state.busy ? 'Deleting…' : 'Delete everywhere'}</Button>
              </div>
            </>}
          </div>
        )}
        {r && (
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={statusTone(r.status === 'completed' ? 'completed' : 'completed_with_exceptions')}>{r.status === 'completed' ? 'Deleted and verified' : 'Done with exceptions'}</Badge>
              <span className="text-zinc-400">{r.subject_ref} · {fmtDate(r.completed_at)}</span>
              <Button variant="secondary" icon={ShieldCheck} onClick={() => verify(r.id)}>Check receipt signature</Button>
              {state.verified?.id === r.id && (state.verified.valid ? <Badge tone="green">signature valid</Badge> : <Badge tone="red">signature invalid</Badge>)}
            </div>
            <Table rows={r.results} columns={[
              { key: 'name', label: 'Place' }, { key: 'found_before', label: 'Found' }, { key: 'processed', label: 'Changed' },
              { key: 'outcome', label: 'Action', render: (x) => ({ erased: 'deleted', anonymised: 'personal fields removed', nothing_found: 'nothing there', failed: 'failed' }[x.outcome] ?? x.outcome) },
              { key: 'verification', label: 'Re-checked', render: (x) => { const v = VERIFY[x.verification]; return <Badge tone={v.tone}><v.Icon size={12} />{v.label}</Badge>; } },
            ]} />
            <p className="mt-2 text-xs text-zinc-500">Database checks: {r.checks.integrity.foreign_key_violations} broken references, integrity {r.checks.integrity.integrity}, order records {r.checks.business_records_preserved ? 'unchanged' : 'changed'}. No other system was contacted, so nothing is claimed about copies outside the seed app.</p>
          </div>
        )}
      </Card>
      <Card title="Deletion history">
        {history.loading && !history.data ? <Loading /> : !history.data?.deletions.length ? <Empty>No deletions yet.</Empty> : (
          <ul className="space-y-2">{history.data.deletions.map((d) => (
            <li key={d.id} className="flex items-center justify-between rounded border border-zinc-800 px-3 py-2 text-sm">
              <span><span className="text-zinc-200">{d.subject_ref}</span><span className="block text-xs text-zinc-500">{fmtDate(d.completed_at ?? d.created_at)}</span></span>
              <Badge tone={d.status === 'completed' ? 'green' : 'amber'}>{d.verified}/{d.storages} verified</Badge>
            </li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}

// Deletion requests from customers in the user panel (D55). Approving runs the same deletion as below.
const REQ_TONE = { pending: 'amber', completed: 'green', completed_with_exceptions: 'amber', rejected: 'red', withdrawn: 'zinc' };
function CustomerRequests({ base }) {
  const reqs = useAsync(() => api.get(`${base}/subject-requests`), [base], ['subject-requests']);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState({ confirm: '', note: '' });
  const [state, setState] = useState({});
  const list = reqs.data?.requests ?? [];
  const pending = list.filter((r) => r.status === 'pending').length;
  async function decide(r, decision) {
    setState({ busy: true });
    try {
      const body = decision === 'approve' ? { decision, confirm: form.confirm, ...(form.note.trim() ? { note: form.note.trim() } : {}) } : { decision, note: form.note.trim() };
      const out = await api.post(`${base}/subject-requests/${r.id}/decide`, body);
      setState({ done: `${r.subject_ref}: ${out.status.replaceAll('_', ' ')}. They have been told in their inbox.` }); setOpen(null); setForm({ confirm: '', note: '' }); reqs.reload();
    } catch (err) { setState({ error: err }); }
  }
  return (
    <Card title={<span className="flex items-center gap-2"><Inbox size={15} className="text-zinc-500" />Requests from customers</span>}
      right={<span className="text-xs text-zinc-500">{pending} waiting · customers ask from the <a href="/portal" target="_blank" rel="noopener" className="text-brand-400 hover:underline">user panel</a></span>}>
      {!list.length ? <Empty>No customer has asked for anything yet.</Empty> : (
        <ul className="divide-y divide-zinc-800">
          {list.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-zinc-200">{r.subject_ref}</span>
                <span className="text-zinc-400">wants their data deleted{r.reason ? `: "${r.reason}"` : ''}</span>
                <span className="flex-1" />
                {r.status === 'pending' && <span className="text-xs text-zinc-500">answer by {new Date(r.due_at).toLocaleDateString('en-IN')}</span>}
                <Badge tone={REQ_TONE[r.status]}>{r.status.replaceAll('_', ' ')}</Badge>
                {r.status === 'pending' && <Button variant="secondary" onClick={() => { setOpen(open === r.id ? null : r.id); setForm({ confirm: '', note: '' }); setState({}); }}>Review</Button>}
              </div>
              {open === r.id && (
                <div className="mt-3 grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3 md:grid-cols-[1fr_1fr_auto_auto] md:items-center">
                  <Input value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} placeholder={`Type ${r.subject_ref} to approve`} aria-label="Confirm id" />
                  <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Note to the customer (needed to reject)" maxLength={1000} aria-label="Note" />
                  <Button variant="danger" icon={Trash2} disabled={state.busy || form.confirm !== r.subject_ref} onClick={() => decide(r, 'approve')}>Approve and delete</Button>
                  <Button variant="secondary" disabled={state.busy || !form.note.trim()} onClick={() => decide(r, 'reject')}>Reject</Button>
                  <p className="text-xs text-zinc-500 md:col-span-4">Approving deletes this person from every place in the seed app, keeps their orders without personal details, and cannot be undone.</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {state.done && <p className="mt-2 text-sm text-emerald-300">{state.done}</p>}
      <ErrorBox error={state.error} />
    </Card>
  );
}
