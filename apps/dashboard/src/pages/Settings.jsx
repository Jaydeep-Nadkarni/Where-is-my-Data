import { useState } from 'react';
import { KeyRound, Link2, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Page, Select, Table, fmtDate } from '../components/ui.jsx';

export default function SettingsPage() {
  const { base, tenant, refresh, me } = useSession();
  const isAdmin = ['admin', 'owner'].includes(tenant.role);
  const enterprise = tenant.mode === 'enterprise';
  const audit = useAsync(() => (['analyst', 'admin', 'owner'].includes(tenant.role) ? api.get(`${base}/audit/verify`) : null), [base]);
  const tokens = useAsync(() => (isAdmin && enterprise ? api.get(`${base}/service-tokens`) : null), [base]);
  const members = useAsync(() => (isAdmin ? api.get(`${base}/members`) : null), [base]);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [newToken, setNewToken] = useState(null);
  const [form, setForm] = useState({ ws: '', tokenName: 'seed hook', tokenSource: 'seed_hook', memberEmail: '', memberRole: 'analyst' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { setError(null); setMsg(null); try { await fn(); } catch (e) { setError(e); } };

  return (
    <Page title="Settings" subtitle={`Signed in as ${me.user.email}`}>
      <ErrorBox error={error} />
      {msg && <div className="mb-4 rounded border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{msg}</div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Workspace">
          <dl className="grid grid-cols-3 gap-2 text-sm"><dt className="text-zinc-500">Name</dt><dd className="col-span-2">{tenant.name}</dd><dt className="text-zinc-500">Mode</dt><dd className="col-span-2">{tenant.mode}</dd><dt className="text-zinc-500">Your role</dt><dd className="col-span-2">{tenant.role}</dd></dl>
          <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/tenants', { name: form.ws, mode: 'enterprise' }); await refresh(); setMsg('Enterprise workspace created. Choose it in the sidebar.'); }); }}>
            <Input aria-label="New workspace name" placeholder="New enterprise workspace name" value={form.ws} onChange={set('ws')} required /><Button icon={Plus} type="submit">Create</Button>
          </form>
        </Card>
        <Card title="Audit integrity" right={<ShieldCheck size={16} className="text-zinc-500" />}>
          {audit.data ? (
            <div className="text-sm">
              <Badge tone={audit.data.valid ? 'green' : 'red'}>{audit.data.valid ? 'Hash chain valid' : 'Hash chain INVALID'}</Badge>
              <div className="mt-2 text-zinc-400">{audit.data.entries_verified} entries verified · {audit.data.checkpoints?.valid ?? 0}/{audit.data.checkpoints?.total ?? 0} signed checkpoints valid</div>
              {isAdmin && <Button className="mt-3" variant="secondary" onClick={() => run(async () => { await api.post(`${base}/audit/checkpoints`); await audit.reload(); setMsg('Checkpoint signed.'); })}>Sign checkpoint now</Button>}
            </div>
          ) : <div className="text-sm text-zinc-500">Requires analyst role.</div>}
        </Card>
        {isAdmin && enterprise && (
          <Card title="Seed app integration" right={<Link2 size={16} className="text-zinc-500" />}>
            <p className="mb-3 text-sm text-zinc-400">Binds the seed app to this workspace and records its 10 storage locations and lineage. The seed app can be bound to one workspace only.</p>
            <Button onClick={() => run(async () => { const r = await api.post(`${base}/integrations/seed-app`); setMsg(r.created ? 'Seed app registered.' : 'Seed app was already registered here.'); })}>Register seed app</Button>
          </Card>
        )}
        {isAdmin && enterprise && (
          <Card title="Service tokens" right={<KeyRound size={16} className="text-zinc-500" />}>
            <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { const t = await api.post(`${base}/service-tokens`, { name: form.tokenName, source: form.tokenSource }); setNewToken(t.token); await tokens.reload(); }); }}>
              <Input aria-label="Token name" value={form.tokenName} onChange={set('tokenName')} required />
              <Select aria-label="Source" value={form.tokenSource} onChange={set('tokenSource')}>{['seed_hook', 'extension', 'desktop'].map((s) => <option key={s}>{s}</option>)}</Select>
              <Button icon={Plus} type="submit">Issue</Button>
            </form>
            {newToken && <div className="mb-3 rounded border border-amber-900 bg-amber-950/40 p-3 text-xs text-amber-100">Copy this token now; it is shown once and stored only as a hash.<code className="mt-1 block break-all select-all">{newToken}</code></div>}
            <Table rows={tokens.data?.service_tokens} empty="No tokens." columns={[
              { key: 'name', label: 'Name' }, { key: 'source', label: 'Source' }, { key: 'created_at', label: 'Created', render: (t) => fmtDate(t.created_at) },
              { key: 'revoked_at', label: '', render: (t) => (t.revoked_at ? <Badge>revoked</Badge> : <Button variant="secondary" icon={Trash2} onClick={() => run(async () => { await api.del(`${base}/service-tokens/${t.id}`); await tokens.reload(); })}>Revoke</Button>) },
            ]} />
          </Card>
        )}
        {isAdmin && (
          <Card title="Members" className="lg:col-span-2">
            {enterprise && (
              <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post(`${base}/members`, { email: form.memberEmail, role: form.memberRole }); await members.reload(); }); }}>
                <Input aria-label="Member email" type="email" placeholder="Existing account email" value={form.memberEmail} onChange={set('memberEmail')} required />
                <Select aria-label="Role" value={form.memberRole} onChange={set('memberRole')}>{['viewer', 'analyst', 'admin', 'owner'].map((r) => <option key={r}>{r}</option>)}</Select>
                <Button icon={Plus} type="submit">Add</Button>
              </form>
            )}
            <Table rows={members.data?.members} columns={[{ key: 'email', label: 'Email' }, { key: 'display_name', label: 'Name' }, { key: 'role', label: 'Role', render: (m) => <Badge>{m.role}</Badge> }]} />
          </Card>
        )}
      </div>
    </Page>
  );
}
