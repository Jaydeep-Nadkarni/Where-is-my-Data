// Everything the seed app stores, shown directly from its real files (read-only, page by page).
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Database, FileJson, FileText, HardDrive, Search } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, Page } from '../components/ui.jsx';

const ICON = { sqlite: Database, log: FileText, json: FileJson, export: FileJson, cache: HardDrive, backup: HardDrive };
const LIMIT = 100;

export default function SeedData() {
  const { base } = useSession();
  const assets = useAsync(() => api.get(`${base}/assets`), [base]);
  const [key, setKey] = useState('sqlite.users');
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState('');
  const page = useAsync(() => api.get(`${base}/seed-data/${key}?offset=${offset}&limit=${LIMIT}`), [base, key, offset]);

  if (assets.loading) return <Loading />;
  if (assets.error) return <Page title="Seed Data"><ErrorBox error={assets.error} /></Page>;
  const list = assets.data.assets;
  if (!list.length) return <Page title="Seed Data"><Empty>The seed app is not connected to your account yet. Run <code>node backend/scripts/link-seed.js &lt;your email&gt;</code>.</Empty></Page>;
  const current = list.find((a) => a.key === key);
  const rows = (page.data?.rows ?? []).filter((r) => !q || JSON.stringify(r).toLowerCase().includes(q.toLowerCase()));
  const pick = (k) => { setKey(k); setOffset(0); setQ(''); };

  return (
    <Page title="Seed Data" subtitle="Everything the seed app stores, read straight from its database, logs and files. Read-only: nothing here changes it.">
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
                    <tr key={i} className="border-t border-zinc-800/70 hover:bg-zinc-900/60">
                      {page.data.columns.map((c) => <td key={c} className={`px-2 py-1 align-top text-zinc-300 ${c === 'text' || c === 'message' ? 'min-w-[28rem] whitespace-pre-wrap break-words' : 'whitespace-nowrap'}`}>{r[c] === null || r[c] === undefined ? <span className="text-zinc-600">null</span> : String(r[c])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <div className="p-4 text-sm text-zinc-500">No matching records on this page.</div>}
            </div>
          )}
          <p className="mt-2 text-xs text-zinc-600">Synthetic data supplied with the seed app. Each view is recorded in your audit log.</p>
        </Card>
      </div>
    </Page>
  );
}
