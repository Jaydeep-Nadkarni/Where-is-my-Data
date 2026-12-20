import { useState } from 'react';
import { Link2, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Loading, Page, Table, fmtDate } from '../components/ui.jsx';

export default function Devices() {
  const { base, tenant } = useSession();
  const list = useAsync(() => api.get(`${base}/devices`), [base], ['devices', 'websites', 'network']);
  const [code, setCode] = useState(null);
  const [error, setError] = useState(null);
  const canManage = ['admin', 'owner'].includes(tenant.role);
  const newCode = async (kind) => { setError(null); try { setCode(await api.post(`${base}/devices/enrolment-codes`, { kind })); } catch (e) { setError(e); } };
  const revoke = async (d) => {
    if (!window.confirm(`Revoke "${d.name}"? It stops being able to send data immediately. Data already received is kept.`)) return;
    setError(null);
    try { await api.del(`${base}/devices/${d.id}`); await list.reload(); } catch (e) { setError(e); }
  };
  return (
    <Page title="Devices" subtitle="Browsers and computers linked to this workspace. A revoked device is refused on its next request."
      actions={canManage && <div className="flex gap-2"><Button icon={Link2} onClick={() => newCode('extension')}>Link a browser</Button><Button variant="secondary" icon={Link2} onClick={() => newCode('desktop')}>Link a computer</Button></div>}>
      <ErrorBox error={error ?? list.error} />
      {code && (
        <Card title="One-time link code">
          <p className="text-sm text-zinc-400">{code.kind === 'desktop' ? 'Paste this into the desktop app.' : 'In the extension, open Settings and paste this code.'} It works once and expires at {fmtDate(code.expires_at)}.</p>
          <code className="mt-2 block select-all break-all rounded bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100">{code.code}</code>
        </Card>
      )}
      <Card>
        {list.loading && !list.data ? <Loading /> : (
          <Table rows={list.data?.devices} empty="No devices linked yet. Install the extension from apps/extension/src and link it with a code." columns={[
            { key: 'name', label: 'Name' }, { key: 'kind', label: 'Kind' },
            { key: 'status', label: 'Status', render: (d) => (d.revoked_at ? <Badge tone="red">revoked</Badge> : <Badge tone="green">active</Badge>) },
            { key: 'enrolled_at', label: 'Linked', render: (d) => fmtDate(d.enrolled_at) },
            { key: 'last_seen_at', label: 'Last seen', render: (d) => fmtDate(d.last_seen_at) },
            { key: 'connections', label: 'Requests received' },
            { key: 'x', label: '', render: (d) => canManage && !d.revoked_at && <Button variant="secondary" icon={Trash2} onClick={() => revoke(d)}>Revoke</Button> },
          ]} />
        )}
      </Card>
    </Page>
  );
}
