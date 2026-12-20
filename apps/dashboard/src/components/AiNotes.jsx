// AI write-ups shown inside other pages (D60): incident explainer and policy insights.
// Advisory: written by the LLM from stored evidence; a person decides.
import { useState } from 'react';
import { Sparkles, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, fmtDate } from './ui.jsx';

export const AiBadge = ({ model }) => <Badge tone="violet" title={model ? `Written by ${model}` : 'Written by AI'}>AI · advisory</Badge>;

function useNote(path, key) {
  const d = useAsync(() => api.get(path), [path]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const write = async () => { setBusy(true); setError(null); try { await api.post(path); await d.reload({ quiet: true }); } catch (e) { setError(e); } finally { setBusy(false); } };
  return { note: d.data?.[key] ?? null, busy, error, write, loading: d.loading };
}

function Shell({ title, note, busy, write, error, children, emptyText }) {
  return (
    <Card className="mt-4" title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-violet-400" />{title}</span>}
      right={<div className="flex items-center gap-2">{note && <AiBadge model={note.model} />}<Button variant="secondary" icon={busy ? null : RefreshCw} disabled={busy} onClick={write}>{busy ? 'Thinking…' : note ? 'Rewrite' : 'Explain with AI'}</Button></div>}>
      <ErrorBox error={error} />
      {note ? <>{children(note.content)}<p className="mt-3 text-xs text-zinc-500">Written {fmtDate(note.created_at)} by {note.model} from the stored evidence. It can be wrong; check the facts above before acting.</p></>
        : <p className="text-sm text-zinc-500">{emptyText}</p>}
    </Card>
  );
}

export function IncidentExplainer({ base, id }) {
  const n = useNote(`${base}/incidents/${id}/explain`, 'explanation');
  return (
    <Shell title="What this means" {...n} emptyText="Get a plain-language summary of this incident, why it matters, what is still unknown and what to do next.">
      {(c) => <div className="space-y-3 text-sm">
        <p className="text-zinc-200">{c.summary}</p>
        <p className="text-zinc-400">{c.why_it_matters}</p>
        <div className="grid gap-4 md:grid-cols-2">
          <div><div className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Next steps</div><ol className="list-decimal space-y-1 pl-5 text-zinc-300">{c.next_steps.map((s) => <li key={s}>{s}</li>)}</ol></div>
          {c.unknowns.length > 0 && <div><div className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Still unknown</div><ul className="list-disc space-y-1 pl-5 text-zinc-400">{c.unknowns.map((s) => <li key={s}>{s}</li>)}</ul></div>}
        </div>
        {c.status_when_written && <p className="text-xs text-zinc-500">Written when the incident was {c.status_when_written}.</p>}
      </div>}
    </Shell>
  );
}

export function PolicyInsights({ base, id }) {
  const n = useNote(`${base}/policies/${id}/insights`, 'insights');
  return (
    <Shell title="In short, red flags and says vs does" {...n} emptyText="Get a 5-line summary, red flags with the exact sentence, and places where the policy and the trackers seen on the site disagree.">
      {(c) => <div className="space-y-4 text-sm">
        <ul className="list-disc space-y-1 pl-5 text-zinc-200">{c.tldr.map((t) => <li key={t}>{t}</li>)}</ul>
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Red flags ({c.red_flags.length})</div>
          {c.red_flags.length ? <div className="space-y-2">{c.red_flags.map((f) => <div key={f.flag} className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3"><div className="text-amber-200">{f.flag}</div>{f.excerpt ? <blockquote className="mt-1 border-l-2 border-zinc-700 pl-2 text-xs text-zinc-400">“{f.excerpt}”</blockquote> : <div className="mt-1 text-xs text-zinc-500">Not found in the policy text.</div>}</div>)}</div> : <p className="text-zinc-500">None found.</p>}
        </div>
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Says vs does ({c.contradictions.length})</div>
          {c.contradictions.length ? <div className="space-y-2">{c.contradictions.map((x) => <div key={x.says + x.observed} className="grid gap-2 rounded-lg border border-zinc-800 p-3 md:grid-cols-2"><div><div className="text-xs text-zinc-500">The policy says</div><div className="text-zinc-200">{x.says}</div>{x.excerpt && <blockquote className="mt-1 border-l-2 border-zinc-700 pl-2 text-xs text-zinc-400">“{x.excerpt}”</blockquote>}</div><div><div className="text-xs text-zinc-500">Your browser saw</div><div className="text-amber-200">{x.observed}</div></div></div>)}</div>
            : <p className="text-zinc-500">{c.observed_trackers.length ? 'No disagreement found between the text and the trackers seen.' : 'No trackers recorded on this site yet, so nothing to compare.'}</p>}
          <p className="mt-2 text-xs text-zinc-500">A tracker connection shows the site contacted that company, not that your data was sent. Treat these as worth checking, not as proof.</p>
        </div>
      </div>}
    </Shell>
  );
}
