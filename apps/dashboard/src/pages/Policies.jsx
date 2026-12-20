import { useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, FileSearch } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { PolicyInsights } from '../components/AiNotes.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Loading, Page, Table, fmtDate } from '../components/ui.jsx';

export default function Policies() {
  return <Routes><Route index element={<List />} /><Route path=":id" element={<Report />} /></Routes>;
}

const label = (c) => c.replace(/_/g, ' ');

function List() {
  const { base } = useSession();
  const nav = useNavigate();
  const list = useAsync(() => api.get(`${base}/policies`), [base], ['policies']);
  const [url, setUrl] = useState('');
  const [state, setState] = useState({});
  const run = async (e) => {
    e.preventDefault(); setState({ busy: true });
    try { const r = await api.post(`${base}/policies`, { url: url.trim() }); nav(r.id); } catch (err) { setState({ error: err }); }
  };
  return (
    <Page title="Privacy Policies" subtitle="Read a site's privacy policy, pull out what it says, and compare it with the connections your browser actually made.">
      <Card title="Analyse a policy">
        <form onSubmit={run} className="flex gap-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/privacy" required />
          <Button icon={FileSearch} disabled={state.busy}>{state.busy ? 'Reading…' : 'Analyse'}</Button>
        </form>
        <p className="mt-2 text-xs text-zinc-500">The document is fetched by the ML engine from the public internet only (no local or private addresses). Extraction uses transparent rules, not an AI model: each point links to the exact sentence it came from.</p>
        <ErrorBox error={state.error} />
      </Card>
      <Card title="Reports">
        {list.loading && !list.data ? <Loading /> : (
          <Table rows={list.data?.reports} onRow={(r) => nav(r.id)} empty="No policies analysed yet." columns={[
            { key: 'site', label: 'Site', render: (r) => <span className="font-medium text-zinc-200">{r.site}</span> },
            { key: 'categories_found', label: 'Topics covered', render: (r) => `${r.categories_found} of 9` },
            { key: 'observed_not_named', label: 'Observed, not named', render: (r) => (r.observed_not_named ? <Badge tone="amber">{r.observed_not_named}</Badge> : '0') },
            { key: 'document_sha256', label: 'Document', render: (r) => <code className="text-xs text-zinc-500">{r.document_sha256.slice(0, 12)}</code> },
            { key: 'created_at', label: 'Analysed', render: (r) => fmtDate(r.created_at) },
          ]} />
        )}
      </Card>
    </Page>
  );
}

function Report() {
  const { id } = useParams();
  const { base } = useSession();
  const nav = useNavigate();
  const d = useAsync(() => api.get(`${base}/policies/${id}`), [base, id]);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <Page title="Policy report"><ErrorBox error={d.error} /></Page>;
  const { report: r, comparison: c } = d.data;
  return (
    <Page title={`Privacy policy: ${d.data.site}`} subtitle={<a className="text-brand-400" href={r.source_url} target="_blank" rel="noopener noreferrer">{r.source_url}</a>}
      actions={<Button variant="secondary" icon={ArrowLeft} onClick={() => nav('..')}>Back</Button>}>
      <p className="text-xs text-zinc-500"><Badge tone="amber">Unverified</Badge> These are statements in the policy, found by {r.method === 'rules-v1' ? 'keyword rules' : 'an LLM'} ({r.method}){r.method_note ? `; ${r.method_note}` : ''}. They say what the company claims, not what it does. Document SHA-256 <code>{r.document_sha256.slice(0, 16)}…</code>, analysed {fmtDate(d.data.created_at)}.</p>
      <Card title="Declared vs observed">
        <p className="text-sm text-zinc-400">{c.basis}.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div><div className="text-xs uppercase text-zinc-500">Observed and named in the policy</div><div className="mt-1 flex flex-wrap gap-1">{c.named_and_observed.length ? c.named_and_observed.map((e) => <Badge key={e} tone="green">{e}</Badge>) : <span className="text-sm text-zinc-500">none</span>}</div></div>
          <div><div className="text-xs uppercase text-zinc-500">Observed but not named</div><div className="mt-1 flex flex-wrap gap-1">{c.observed_not_named.length ? c.observed_not_named.map((e) => <Badge key={e.entity} tone="amber">{e.entity} · {label(e.category)}</Badge>) : <span className="text-sm text-zinc-500">none</span>}</div></div>
        </div>
        {c.observed_tracker_entities === 0 && <p className="mt-3 text-sm text-zinc-500">No tracker connections recorded for this site yet. Visit it with the linked browser extension to compare.</p>}
        {c.expected_clauses_missing.length > 0 && <p className="mt-3 text-sm text-amber-200">Trackers were observed, but no sentence matched: {c.expected_clauses_missing.map(label).join(', ')}.</p>}
        <p className="mt-3 text-xs text-zinc-500">{c.caveat}</p>
      </Card>
      <PolicyInsights base={base} id={id} />
      <div className="grid gap-4 lg:grid-cols-2">
        {Object.entries(r.claims).map(([cat, claims]) => (
          <Card key={cat} title={label(cat)} right={claims.length ? <Badge tone="sky">{claims.length} found</Badge> : <Badge>not found</Badge>}>
            {claims.length ? <ul className="space-y-2">{claims.map((x, i) => <li key={i} className="text-sm text-zinc-300">“{x.excerpt}” <span className="text-xs text-zinc-500">confidence {x.confidence}</span></li>)}</ul>
              : <p className="text-sm text-zinc-500">No sentence matched. The policy may still cover this in wording the rules miss.</p>}
          </Card>
        ))}
      </div>
      {(r.named_third_parties.length > 0 || r.retention_periods.length > 0) && (
        <Card title="Also mentioned">
          <p className="text-sm text-zinc-300">Companies: {r.named_third_parties.join(', ') || '—'}</p>
          <p className="text-sm text-zinc-300">Time periods: {r.retention_periods.join(', ') || '—'}</p>
        </Card>
      )}
    </Page>
  );
}
