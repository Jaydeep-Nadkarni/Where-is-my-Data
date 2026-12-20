// D61: leak "blast radius" simulator and sensitive-data finder for the seed shop. Both read-only.
import { useState } from 'react';
import { Bomb, ScanSearch } from 'lucide-react';
import { api } from '../api.js';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Evidence, Loading, Table } from './ui.jsx';

export function BlastRadius({ base, assets }) {
  const [picked, setPicked] = useState(['backup.users']);
  const [out, setOut] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const toggle = (k) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const run = async () => { setBusy(true); setError(null); try { setOut(await api.get(`${base}/exposure?keys=${picked.join(',')}`)); } catch (e) { setError(e); } finally { setBusy(false); } };
  const max = out ? Math.max(...out.fields.map((f) => f.records), 1) : 1;
  return (
    <Card title={<span className="flex items-center gap-2"><Bomb size={15} className="text-red-400" />What if this leaked?</span>} right={<Evidence.Simulated />}>
      <p className="mb-3 text-sm text-zinc-400">Pick one or more storage places and see who and what would be exposed if they leaked. Nothing is leaked or changed; the counts come from the shop's real files.</p>
      <div className="flex flex-wrap gap-2">
        {assets.map((a) => (
          <button key={a.key} type="button" onClick={() => toggle(a.key)} className={`rounded-lg border px-2.5 py-1.5 text-xs transition ${picked.includes(a.key) ? 'border-red-500/50 bg-red-500/10 text-red-200' : 'border-zinc-800 text-zinc-400 hover:border-zinc-600'}`}>{a.name}</button>
        ))}
        <Button variant="danger" disabled={!picked.length || busy} onClick={run}>{busy ? 'Working…' : 'Simulate leak'}</Button>
      </div>
      <ErrorBox error={error} />
      {out && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[16rem_1fr]">
          <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
            <div className="text-xs uppercase tracking-wide text-red-300">{out.scenario}</div>
            <div className="mt-2 text-4xl font-semibold tabular-nums text-zinc-50">{out.people_exposed}</div>
            <div className="text-sm text-zinc-300">customers exposed ({out.share}% of {out.of_customers})</div>
            <div className="mt-3 text-xs text-zinc-400">{out.records} records{out.unlinked_records ? `, ${out.unlinked_records} not linked to a customer` : ''}</div>
            {out.deleted_but_still_here > 0 && <div className="mt-3 rounded-lg bg-red-500/15 p-2 text-xs text-red-200"><b>{out.deleted_but_still_here}</b> of them were deleted on request, but their data is still in this place.</div>}
          </div>
          <div className="space-y-3">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Data that would leak</div>
              <div className="space-y-1.5">{out.fields.map((f) => (
                <div key={f.field} className="grid grid-cols-[9rem_1fr_4rem] items-center gap-3 text-sm">
                  <span className="truncate text-zinc-300">{f.field.replace(/_/g, ' ')}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-zinc-800"><span className="block h-full rounded-full bg-red-400/80" style={{ width: `${(f.records / max) * 100}%` }} /></span>
                  <span className="text-right text-xs tabular-nums text-zinc-400">{f.records}</span>
                </div>))}</div>
            </div>
            {out.places.length > 1 && <Table rows={out.places} columns={[{ key: 'name', label: 'Place' }, { key: 'people', label: 'People' }, { key: 'records', label: 'Records' }]} />}
            {out.related.length > 0 && <div className="text-xs text-zinc-400"><span className="text-zinc-500">Same data also flows: </span>{out.related.map((r) => `${r.from} → ${r.to} (${r.relation.replace('_', ' ')})`).join(' · ')}</div>}
            <p className="text-xs text-zinc-500">{out.basis}</p>
          </div>
        </div>
      )}
    </Card>
  );
}

const SEV = { high: 'red', medium: 'amber', low: 'zinc' };
export function SensitiveFinder({ base }) {
  const [on, setOn] = useState(false);
  const s = useAsync(() => (on ? api.get(`${base}/sensitive-scan`) : Promise.resolve(null)), [base, on]);
  return (
    <Card title={<span className="flex items-center gap-2"><ScanSearch size={15} className="text-amber-400" />Personal data in the wrong place</span>}
      right={<Button variant="secondary" disabled={on && s.loading} onClick={() => (on ? s.reload() : setOn(true))}>{on ? 'Scan again' : 'Scan tickets and logs'}</Button>}>
      {!on ? <p className="text-sm text-zinc-400">Looks through support tickets, logs and analytics for phone numbers, emails, addresses, card numbers, PAN, Aadhaar-like numbers and passwords left in free text. Values are masked.</p>
        : s.loading ? <Loading /> : s.error ? <ErrorBox error={s.error} /> : (
          <div className="space-y-3">
            <p className="text-sm text-zinc-300"><b className="text-zinc-50">{s.data.total}</b> matches in {s.data.findings.length} groups. Method: {s.data.method}.</p>
            <Table rows={s.data.findings} columns={[
              { key: 'label', label: 'What', render: (f) => <span className="flex items-center gap-2"><Badge tone={SEV[f.severity]}>{f.severity}</Badge><span className="text-zinc-200">{f.label}</span></span> },
              { key: 'place', label: 'Where' },
              { key: 'count', label: 'Matches', render: (f) => <span className="tabular-nums">{f.count}</span> },
              { key: 'examples', label: 'Examples (masked)', render: (f) => <span className="block text-xs text-zinc-400">{f.examples.map((e) => `${e.where}: ${e.sample}`).join(' · ')}{f.note && <span className="block text-amber-300">{f.note}</span>}</span> },
              { key: 'fix', label: 'Suggested fix', render: (f) => <span className="block max-w-xs text-xs text-zinc-400">{f.fix ?? '—'}</span> },
            ]} />
            {s.data.kinds_not_found.length > 0 && <p className="text-xs text-zinc-500">Checked and not found: {s.data.kinds_not_found.join(', ')}.</p>}
            <p className="text-xs text-zinc-500">Pattern matches, not proof. Card and Aadhaar-like numbers must pass their checksum to count.</p>
          </div>
        )}
    </Card>
  );
}
