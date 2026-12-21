// User panel (D55): for the seed shop's customers. Separate from the owner's admin panel, with its own sign-in.
// Sign-in and all emails are simulated: codes and messages are shown here, nothing is sent outside the app.
import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, KeyRound, LogOut, Mail, MailOpen, Download, Package, ShieldAlert, ShoppingBag, Trash2, User } from 'lucide-react';
import { ApiError } from '../api.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading } from '../components/ui.jsx';

let csrf = null;
async function call(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-portal-csrf'] = csrf;
  const res = await fetch(`/api/v1/portal${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (json?.csrf_token) csrf = json.csrf_token;
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}
const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN') : '—');
const Simulated = () => <Badge tone="violet">Simulated</Badge>;

export default function Portal() {
  const [me, setMe] = useState(undefined);
  const load = async () => { try { setMe(await call('GET', '/me')); } catch { setMe(null); } };
  useEffect(() => { load(); }, []);
  if (me === undefined) return <Loading />;
  return (
    <div className="min-h-screen bg-zinc-950">
      <header className="border-b border-zinc-800">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2 font-semibold text-zinc-100"><ShoppingBag size={18} />Seed Shop · Your data</div>
          {me && <button onClick={async () => { await call('POST', '/auth/logout').catch(() => {}); csrf = null; setMe(null); }} className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-100"><LogOut size={14} />Sign out</button>}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-6">{me ? <Home me={me} reload={load} /> : <SignIn onDone={load} />}</main>
    </div>
  );
}

function SignIn({ onDone }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState('');
  const [state, setState] = useState({});
  async function start(e) {
    e.preventDefault(); setState({ busy: true });
    try { setSent(await call('POST', '/auth/start', { email })); setState({}); } catch (err) { setState({ error: err }); }
  }
  async function verify(e) {
    e.preventDefault(); setState({ busy: true });
    try { await call('POST', '/auth/verify', { email, code }); await onDone(); } catch (err) { setState({ error: err }); }
  }
  return (
    <div className="mx-auto mt-10 max-w-md space-y-4">
      <Card title={<span className="flex items-center gap-2"><KeyRound size={15} className="text-zinc-500" />Sign in to see your data</span>}>
        {!sent ? (
          <form onSubmit={start} className="space-y-3">
            <p className="text-sm text-zinc-400">Enter the email you use with the shop. We'll send you a one-time code.</p>
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Email" />
            <Button disabled={state.busy} className="w-full justify-center">Send code</Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <div className="rounded-lg border border-violet-900/60 bg-violet-950/30 p-3 text-sm">
              <div className="flex items-center justify-between"><span className="flex items-center gap-2 text-violet-200"><Mail size={14} />Email to {sent.sent_to}</span><Simulated /></div>
              <p className="mt-2 text-zinc-300">Your sign-in code is <b className="font-mono text-lg tracking-widest text-zinc-50">{sent.code}</b></p>
              <p className="mt-1 text-xs text-zinc-500">Shown here instead of being emailed. It expires in {Math.round(sent.expires_in_seconds / 60)} minutes.</p>
            </div>
            <Input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code" aria-label="Code" />
            <Button disabled={state.busy} className="w-full justify-center">Sign in</Button>
            <button type="button" className="w-full text-xs text-zinc-500 hover:text-zinc-300" onClick={() => { setSent(null); setCode(''); }}>Use a different email</button>
          </form>
        )}
        <ErrorBox error={state.error} />
      </Card>
      <p className="text-center text-xs text-zinc-600">Running the shop? <Link to="/" className="text-brand-400">Open the admin panel</Link></p>
    </div>
  );
}

function Home({ me, reload }) {
  const [tab, setTab] = useState('data');
  const unread = me.messages.filter((m) => !m.read_at).length;
  const tabs = [['data', 'My data', User], ['inbox', `Inbox${unread ? ` (${unread})` : ''}`, Inbox], ['delete', 'Delete my data', Trash2]];
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-zinc-50">Hello{me.profile?.name ? `, ${me.profile.name.split(' ')[0]}` : ''}</h1>
        <p className="text-sm text-zinc-400">This is everything the shop keeps about you, where it keeps it, and what it has told you.</p>
      </div>
      {unread > 0 && me.messages.some((m) => !m.read_at && m.kind === 'breach_notice') && (
        <button onClick={() => setTab('inbox')} className="flex w-full items-center gap-3 rounded-lg border border-red-900/60 bg-red-950/30 p-4 text-left text-sm text-red-100">
          <ShieldAlert size={18} className="shrink-0 text-red-300" />You have an important notice about an incident involving your personal data. Open your inbox.
        </button>
      )}
      <div className="flex gap-1 rounded-lg border border-zinc-800 p-1 text-sm">
        {tabs.map(([k, label, Icon]) => (
          <button key={k} onClick={() => setTab(k)} className={`inline-flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 ${tab === k ? 'bg-zinc-800 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'}`}><Icon size={15} />{label}</button>
        ))}
      </div>
      {tab === 'data' && <MyData me={me} />}
      {tab === 'inbox' && <InboxView me={me} reload={reload} />}
      {tab === 'delete' && <DeleteView me={me} reload={reload} />}
    </div>
  );
}

const FIELDS = [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['dob', 'Date of birth'], ['address', 'Address'], ['city', 'City'], ['pincode', 'PIN code']];
const PLACE = {
  'sqlite.users': 'Customer database', 'sqlite.orders': 'Orders', 'sqlite.tickets': 'Support tickets', 'sqlite.marketing_list': 'Marketing list',
  'log.app': 'Application log', 'log.access': 'Access log', 'json.analytics': 'Analytics events', 'export.orders': 'Order export file',
  'cache.session': 'Session cache', 'backup.users': 'Customer backup',
};

function MyData({ me }) {
  const p = me.profile;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Your details">
        {!p ? <Empty>No account found.</Empty> : (
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            {FIELDS.map(([k, label]) => <Fragment key={k}><dt className="text-zinc-500">{label}</dt><dd className="text-zinc-200">{p[k] ?? <span className="text-zinc-600">deleted</span>}</dd></Fragment>)}
          </dl>
        )}
      </Card>
      <Card title="Where the shop keeps your data" right={<a href="/api/v1/portal/export" download className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-brand-500/60"><Download size={13} />Download my data</a>}>
        {!me.stored_in ? <Empty>Unavailable.</Empty> : me.stored_in.total === 0 ? <p className="text-sm text-zinc-400">No personal data about you was found in the shop's storage.</p> : <>
          <p className="mb-3 text-sm text-zinc-400">{me.stored_in.total} records in {me.stored_in.places.length} places:</p>
          <div className="flex flex-wrap gap-2">{me.stored_in.places.map((k) => <Badge key={k} tone="amber">{PLACE[k] ?? k}</Badge>)}</div>
          <p className="mt-3 text-xs text-zinc-500">Including logs, an analytics feed, an export file, a cache and a backup, not just your account.</p>
        </>}
      </Card>
      <Card title={<span className="flex items-center gap-2"><Package size={15} className="text-zinc-500" />Your orders ({me.orders.length})</span>}>
        {!me.orders.length ? <Empty>No orders.</Empty> : (
          <ul className="divide-y divide-zinc-800 text-sm">{me.orders.map((o) => (
            <li key={o.id} className="flex justify-between py-2"><span><span className="text-zinc-200">{o.item}</span><span className="block text-xs text-zinc-500">{o.created_at?.slice(0, 10)} · {o.status} · ships to {o.ship_address ?? 'deleted'}</span></span><span className="tabular-nums text-zinc-300">₹{o.amount}</span></li>
          ))}</ul>
        )}
      </Card>
      <Card title={`Support tickets (${me.tickets.length})`}>
        {!me.tickets.length ? <Empty>No tickets.</Empty> : <ul className="space-y-2 text-sm">{me.tickets.map((t) => <li key={t.id} className="rounded border border-zinc-800 p-2 text-zinc-300">{t.message}<span className="block text-xs text-zinc-500">{t.created_at?.slice(0, 10)}</span></li>)}</ul>}
      </Card>
    </div>
  );
}

function InboxView({ me, reload }) {
  const [open, setOpen] = useState(null);
  const read = async (m) => { setOpen(m.id); if (!m.read_at) { await call('POST', `/messages/${m.id}/read`, {}).catch(() => {}); reload(); } };
  if (!me.messages.length) return <Card><Empty>No messages yet.</Empty></Card>;
  return (
    <Card title="Inbox" right={<span className="flex items-center gap-2 text-xs text-zinc-500"><Simulated />shown here, not emailed</span>}>
      <ul className="divide-y divide-zinc-800">
        {me.messages.map((m) => (
          <li key={m.id} className="py-2">
            <button onClick={() => read(m)} className="flex w-full items-start gap-3 text-left">
              {m.read_at ? <MailOpen size={16} className="mt-0.5 text-zinc-600" /> : <Mail size={16} className={`mt-0.5 ${m.kind === 'breach_notice' ? 'text-red-400' : 'text-brand-400'}`} />}
              <span className="flex-1"><span className={`block text-sm ${m.read_at ? 'text-zinc-400' : 'font-medium text-zinc-100'}`}>{m.subject_line}</span><span className="text-xs text-zinc-500">From Seed Shop · {fmt(m.created_at)}</span></span>
              {m.kind === 'breach_notice' && <Badge tone="red">incident</Badge>}
            </button>
            {open === m.id && <div className="ml-7 mt-2 whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-sm leading-relaxed text-zinc-300">{m.body}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const REQ_TONE = { pending: 'amber', completed: 'green', completed_with_exceptions: 'amber', rejected: 'red', withdrawn: 'zinc' };
const REQ_LABEL = { pending: 'waiting for the shop', completed: 'done', completed_with_exceptions: 'done, with exceptions', rejected: 'rejected', withdrawn: 'withdrawn' };

function DeleteView({ me, reload }) {
  const [reason, setReason] = useState('');
  const [state, setState] = useState({});
  const open = me.requests.find((r) => r.status === 'pending');
  const ask = async () => { setState({ busy: true }); try { await call('POST', '/requests', { kind: 'deletion', ...(reason.trim() ? { reason: reason.trim() } : {}) }); setReason(''); setState({}); reload(); } catch (err) { setState({ error: err }); } };
  const withdraw = async (id) => { try { await call('POST', `/requests/${id}/withdraw`, {}); reload(); } catch (err) { setState({ error: err }); } };
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <Card title="Ask the shop to delete your data">
        <p className="text-sm text-zinc-400">The shop will remove your personal details from every place it keeps them: your account, orders, support tickets, logs, analytics, export files, cache and backup. Your past orders stay in its accounts without your address and phone.</p>
        {open ? (
          <div className="mt-4 rounded-lg border border-amber-900/60 bg-amber-950/20 p-3 text-sm text-amber-100">
            You asked on {fmt(open.created_at)}. The shop must answer by <b>{new Date(open.due_at).toLocaleDateString('en-IN')}</b>.
            <div className="mt-2"><Button variant="secondary" onClick={() => withdraw(open.id)}>Withdraw my request</Button></div>
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" maxLength={1000} aria-label="Reason" />
            <Button variant="danger" icon={Trash2} disabled={state.busy} onClick={ask}>Request deletion</Button>
          </div>
        )}
        <ErrorBox error={state.error} />
      </Card>
      <Card title="Your requests">
        {!me.requests.length ? <Empty>None yet.</Empty> : (
          <ul className="space-y-2 text-sm">{me.requests.map((r) => (
            <li key={r.id} className="rounded border border-zinc-800 p-2">
              <div className="flex justify-between"><span className="text-zinc-200">Deletion</span><Badge tone={REQ_TONE[r.status]}>{REQ_LABEL[r.status]}</Badge></div>
              <div className="text-xs text-zinc-500">{fmt(r.created_at)}{r.decision_note ? ` · ${r.decision_note}` : ''}</div>
            </li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}
