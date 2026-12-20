import { useState } from 'react';
import { KeyRound, Link2, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Page, Select, Table, fmtDate } from '../components/ui.jsx';

export default function SettingsPage() {
  const { base, tenant, me } = useSession();
  const isAdmin = ['admin', 'owner'].includes(tenant.role);
  const audit = useAsync(() => (['analyst', 'admin', 'owner'].includes(tenant.role) ? api.get(`${base}/audit/verify`) : null), [base]);
  const tokens = useAsync(() => (isAdmin ? api.get(`${base}/service-tokens`) : null), [base], ['service-tokens']);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [newToken, setNewToken] = useState(null);
  const [form, setForm] = useState({ tokenName: 'seed hook', tokenSource: 'seed_hook' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { setError(null); setMsg(null); try { await fn(); } catch (e) { setError(e); } };

  return (
    <Page title="Settings" subtitle={`Signed in as ${me.user.email}`}>
      <ErrorBox error={error} />
      {msg && <div className="mb-4 rounded border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{msg}</div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Account">
          <dl className="grid grid-cols-3 gap-2 text-sm"><dt className="text-zinc-500">Email</dt><dd className="col-span-2">{me.user.email}</dd><dt className="text-zinc-500">Name</dt><dd className="col-span-2">{me.user.display_name ?? '—'}</dd></dl>
          <p className="mt-3 text-xs text-zinc-500">Everything here belongs to your account only. Nobody else can be added.</p>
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
        {isAdmin && (
          <Card title="Seed app integration" right={<Link2 size={16} className="text-zinc-500" />}>
            <p className="mb-3 text-sm text-zinc-400">Connects the seed app to your account and records its 10 storage locations. Run <code>node backend/scripts/link-seed.js &lt;your email&gt;</code> once to also write the hook token to .env; start.bat then starts the seed app with live reporting.</p>
            <Button onClick={() => run(async () => { const r = await api.post(`${base}/integrations/seed-app`); setMsg(r.created ? 'Seed app registered.' : 'Seed app was already registered here.'); })}>Register seed app</Button>
          </Card>
        )}
        {isAdmin && (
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
      </div>
    </Page>
  );
}
