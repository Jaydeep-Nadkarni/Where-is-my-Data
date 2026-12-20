// AI Assistant (D60): ask your data, fix-first list, weekly digest.
// Answers come from fixed read-only lookups over your own data; the AI only picks lookups and words the answer.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ListChecks, MessageSquareText, Newspaper, Send, Sparkles } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Loading, Page, fmtDate } from '../components/ui.jsx';
import { AiBadge } from '../components/AiNotes.jsx';

const SUGGESTIONS = ['Which companies tracked me on the most sites?', 'Where did I type my email near trackers?', 'Who accessed user_402\'s data?', 'Are there open incidents I should look at?', 'Which programs on my PC talk to trackers?'];
const LOOKUP_LABEL = { websites_overview: 'Websites', website_detail: 'Website', tracker_companies: 'Tracker companies', incidents: 'Incidents', seed_customer: 'Seed customer', desktop_apps: 'Desktop apps', privacy_policies: 'Privacy policies', unusual_activity: 'Unusual activity' };
const KIND = { incident: ['Incident', 'red'], customer_request: ['Customer request', 'amber'], risky_site: ['Risky site', 'red'], data_near_trackers: ['Your data', 'amber'], policy_gap: ['Policy gap', 'zinc'] };

function Ask({ base, enabled }) {
  const [q, setQ] = useState(''); const [log, setLog] = useState([]); const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const send = async (text) => {
    const question = (text ?? q).trim(); if (question.length < 3 || busy) return;
    setBusy(true); setError(null); setQ('');
    try { const a = await api.post(`${base}/insights/ask`, { question }); setLog((l) => [...l, { question, ...a }]); } catch (e) { setError(e); setQ(question); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><MessageSquareText size={15} className="text-violet-400" />Ask your data</span>} right={<AiBadge />}>
      <div className="space-y-4">
        {!log.length && <div className="flex flex-wrap gap-2">{SUGGESTIONS.map((s) => <button key={s} type="button" disabled={!enabled || busy} onClick={() => send(s)} className="rounded-full border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-brand-500/50 hover:text-zinc-100 disabled:opacity-50">{s}</button>)}</div>}
        {log.map((m, i) => (
          <div key={i} className="space-y-2">
            <div className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-sm bg-brand-500/15 px-4 py-2 text-sm text-zinc-100">{m.question}</div>
            <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm leading-relaxed text-zinc-200">
              <p className="whitespace-pre-wrap">{m.answer}</p>
              {m.sources.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">Sources:{m.sources.map((s) => <Link key={s.key} to={s.link ?? '#'} className="rounded-md border border-zinc-800 px-2 py-0.5 text-zinc-300 hover:border-brand-500/50">{s.key} · {LOOKUP_LABEL[s.lookup] ?? s.lookup}{s.argument ? ` ${s.argument}` : ''}</Link>)}</div>}
            </div>
          </div>
        ))}
        {busy && <div className="text-sm text-zinc-500">Looking through your data…</div>}
        <ErrorBox error={error} />
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} disabled={!enabled} placeholder={enabled ? 'Ask about websites, trackers, incidents, a customer (user_402), your PC…' : 'Add LLM_API_KEY to .env to turn the assistant on'} />
          <Button icon={Send} disabled={!enabled || busy || q.trim().length < 3}>Ask</Button>
        </form>
        <p className="text-xs text-zinc-500">The AI can only run fixed, read-only lookups on your own data and must cite them. It never sees seed customers' names, emails or phone numbers. Answers can be wrong; open the sources to check.</p>
      </div>
    </Card>
  );
}

function FixFirst({ base, enabled }) {
  const [explain, setExplain] = useState(false);
  const d = useAsync(() => api.get(`${base}/insights/fix-first${explain ? '?explain=1' : ''}`), [base, explain], ['incidents', 'websites', 'subject-requests']);
  return (
    <Card title={<span className="flex items-center gap-2"><ListChecks size={15} className="text-brand-400" />Fix first</span>}
      right={<Button variant="ghost" icon={Sparkles} disabled={!enabled || explain} onClick={() => setExplain(true)}>{explain && d.loading ? 'Adding tips…' : 'Add AI tips'}</Button>}>
      {d.loading && !d.data ? <Loading /> : d.error ? <ErrorBox error={d.error} /> : !d.data.items.length ? <p className="text-sm text-zinc-500">Nothing needs attention right now.</p> : (
        <ol className="space-y-2">
          {d.data.items.map((it, n) => (
            <li key={it.id}><Link to={it.link} className="group flex gap-3 rounded-lg border border-zinc-800 p-3 transition hover:border-brand-500/40 hover:bg-zinc-900/60">
              <span className="grid h-7 w-7 flex-none place-items-center rounded-lg bg-zinc-800 text-xs font-semibold text-zinc-300">{n + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2"><span className="font-medium text-zinc-100">{it.title}</span><Badge tone={KIND[it.kind]?.[1]}>{KIND[it.kind]?.[0] ?? it.kind}</Badge></span>
                <span className="mt-0.5 block text-xs text-zinc-400">{it.why}</span>
                <span className="mt-1 block text-xs text-zinc-300">{it.action}</span>
                {it.tip && <span className="mt-1.5 flex gap-1.5 text-xs text-violet-300"><Sparkles size={12} className="mt-0.5 flex-none" />{it.tip}</span>}
              </span>
              <ArrowRight size={15} className="mt-1 flex-none text-zinc-600 group-hover:text-brand-400" />
            </Link></li>
          ))}
        </ol>
      )}
      {d.data && <p className="mt-3 text-xs text-zinc-500">Order is computed by fixed rules from safety scores, incident severity and deadlines ({d.data.total} items in total); the AI only adds tips.</p>}
    </Card>
  );
}

function Digest({ base, enabled }) {
  const d = useAsync(() => api.get(`${base}/insights/digest`), [base]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const write = async () => { setBusy(true); setError(null); try { await api.post(`${base}/insights/digest`); await d.reload({ quiet: true }); } catch (e) { setError(e); } finally { setBusy(false); } };
  const g = d.data?.digest;
  return (
    <Card title={<span className="flex items-center gap-2"><Newspaper size={15} className="text-brand-400" />Weekly privacy digest</span>}
      right={<Button variant="secondary" disabled={!enabled || busy} onClick={write}>{busy ? 'Writing…' : g ? 'Write this week\'s' : 'Write digest'}</Button>}>
      <ErrorBox error={error} />
      {d.loading && !d.data ? <Loading /> : !g ? <p className="text-sm text-zinc-500">A short report on the last 7 days compared with the week before: sites, trackers, your data, incidents and customer requests.</p> : (() => { const c = g.content; const f = c.facts; return (
        <div className="space-y-3 text-sm">
          <div className="text-base font-semibold text-zinc-100">{c.headline}</div>
          <div className="grid grid-cols-3 gap-2">{[['Sites', 'sites'], ['Tracker companies', 'tracker_companies'], ['Tracker requests', 'tracker_requests']].map(([l, k]) => {
            const now = f.this_week[k]; const was = f.last_week[k]; const diff = now - was;
            return <div key={k} className="rounded-lg border border-zinc-800 p-2.5"><div className="text-xs text-zinc-500">{l}</div><div className="text-lg font-semibold tabular-nums text-zinc-100">{now}</div><div className={`text-xs ${diff > 0 ? 'text-amber-300' : 'text-zinc-500'}`}>{diff > 0 ? '+' : ''}{diff} vs last week</div></div>;
          })}</div>
          {c.paragraphs.map((p) => <p key={p} className="text-zinc-300">{p}</p>)}
          {c.highlights.length > 0 && <ul className="list-disc space-y-1 pl-5 text-zinc-300">{c.highlights.map((h) => <li key={h}>{h}</li>)}</ul>}
          <p className="text-xs text-zinc-500">{f.period.from} to {f.period.to} · written {fmtDate(g.created_at)} by {g.model}. The numbers in the boxes are computed; the text is AI-written from them.</p>
        </div>); })()}
    </Card>
  );
}

export default function Assistant() {
  const { base } = useSession();
  const s = useAsync(() => api.get(`${base}/insights/status`), [base]);
  const enabled = Boolean(s.data?.enabled);
  return (
    <Page eyebrow="Intelligence" title="AI Assistant" subtitle="Ask questions about your data, see what to fix first, and get a weekly summary."
      actions={s.data && (enabled ? <Badge tone="green">{s.data.model}</Badge> : <Badge tone="amber">AI not set up</Badge>)}>
      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <div className="space-y-5"><Ask base={base} enabled={enabled} /><Digest base={base} enabled={enabled} /></div>
        <FixFirst base={base} enabled={enabled} />
      </div>
    </Page>
  );
}
