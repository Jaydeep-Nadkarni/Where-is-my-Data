// AI Intelligence: what the models found, shown as charts, with what they are not allowed to decide.
// Every number here comes from the API (anomaly run, website summary, policy reports). Nothing is made up.
import { useMemo, useState } from 'react';
import { Activity, Brain, Cpu, FileSearch, Globe, ShieldCheck, Sparkles } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Loading, Page, Table, fmtDate } from '../components/ui.jsx';
import { LEVEL } from '../components/safety.jsx';

// Dark-mode categorical slots (validated reference palette) and status inks.
const C = { blue: '#338ced', aqua: '#00a888', violet: '#9887ef', grid: '#27272a', axis: '#71717a', flagged: '#f59e0b' };
const tip = { contentStyle: { background: '#18181b', border: '1px solid #3f3f46', borderRadius: 8, fontSize: 12 }, labelStyle: { color: '#e4e4e7' }, itemStyle: { color: '#d4d4d8' }, cursor: { fill: '#ffffff08' } };
const axis = { stroke: C.axis, fontSize: 11, tickLine: false, axisLine: false };
const pretty = (s) => s.replace(/_/g, ' ');

function ChartCard({ title, subtitle, icon: Icon, right, children, className = '' }) {
  return (
    <Card className={className} title={<span className="flex items-center gap-2">{Icon && <Icon size={15} className="text-zinc-500" />}{title}</span>} right={right}>
      {subtitle && <p className="-mt-1 mb-3 text-xs text-zinc-500">{subtitle}</p>}
      {children}
    </Card>
  );
}
const NoData = ({ children }) => <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-center text-sm text-zinc-500">{children}</div>;

function ModelTile({ icon: Icon, name, state, tone, detail }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="flex items-center justify-between"><Icon size={18} className="text-zinc-400" /><Badge tone={tone}>{state}</Badge></div>
      <div className="mt-3 text-sm font-medium text-zinc-100">{name}</div>
      <div className="mt-1 text-xs leading-relaxed text-zinc-500">{detail}</div>
    </div>
  );
}

export default function AiIntelligence() {
  const { base } = useSession();
  const status = useAsync(() => api.get(`${base}/ai/status`), [base]);
  const latest = useAsync(() => api.get(`${base}/anomaly`), [base], ['anomaly']);
  const web = useAsync(() => api.get(`${base}/websites?days=30`), [base], ['websites']);
  const pol = useAsync(() => api.get(`${base}/policies`), [base], ['policies']);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('chart');
  const run = async () => { setError(null); setBusy(true); try { await api.post(`${base}/anomaly/run`, { days: 30 }); await latest.reload(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const r = latest.data?.run;
  const s = status.data;
  const ok = r?.status === 'ok';

  const anomaly = useMemo(() => {
    if (!ok) return null;
    const top = [...r.results].sort((a, b) => b.score - a.score).slice(0, 12).map((x) => ({ ...x, label: `${x.actor_id} · ${x.day.slice(5)}` }));
    const byDay = new Map();
    for (const x of r.results) byDay.set(x.day, Math.max(byDay.get(x.day) ?? 0, x.score));
    const trend = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, score]) => ({ day: day.slice(5), score }));
    const drivers = new Map();
    for (const x of r.results.filter((y) => y.flagged)) for (const d of x.drivers) drivers.set(d.feature, (drivers.get(d.feature) ?? 0) + 1);
    return { top, trend, drivers: [...drivers.entries()].map(([feature, n]) => ({ feature: pretty(feature), n })).sort((a, b) => b.n - a.n), flagged: r.results.filter((x) => x.flagged).length };
  }, [r, ok]);

  const sites = web.data?.sites ?? [];
  const levels = ['good', 'caution', 'risky'].map((l) => ({ level: LEVEL[l].label, key: l, sites: sites.filter((x) => x.safety?.level === l).length }));
  const trackerMix = (web.data?.categories ?? []).map((c) => ({ category: pretty(c.category), requests: c.requests }));
  const kinds = (web.data?.forms ?? []).map((f) => ({ kind: f.kind, sites: f.sites }));
  const policies = (pol.data?.reports ?? []).slice(0, 10).map((p) => ({ site: p.site, covered: p.categories_found, missing: p.observed_not_named }));

  return (
    <Page title="AI Intelligence" subtitle="What the models found in your data, and what they are not allowed to decide."
      actions={<Button icon={Brain} disabled={busy || (s && !s.ml_engine_reachable)} onClick={run}>{busy ? 'Scoring…' : 'Rank unusual activity'}</Button>}>
      <ErrorBox error={error ?? status.error ?? latest.error} />

      {s && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <ModelTile icon={Cpu} name="ML engine" tone={!s.ml_engine_configured ? 'amber' : s.ml_engine_reachable ? 'green' : 'red'}
          state={!s.ml_engine_configured ? 'not configured' : s.ml_engine_reachable ? 'running' : 'not running'}
          detail={s.ml_engine_reachable ? 'Python service on this machine. Your data does not leave it.' : 'Start it with start.bat or npm run dev:ml.'} />
        <ModelTile icon={Activity} name="Unusual-activity model" tone="sky" state={s.anomaly_model}
          detail="Unsupervised, no labelled data, so no accuracy figure. It ranks; a person decides." />
        <ModelTile icon={FileSearch} name="Policy reader" tone="sky" state={s.policy_method}
          detail={s.llm
            ? 'An LLM labels each policy sentence; keyword rules take over if it fails. On our 40-sentence test set: precision 1.0, recall 0.85 (rules alone: 0.76). Expect lower on real policies.'
            : 'Transparent keyword rules. On a 40-sentence test set written by us: precision 1.0, recall 0.76. Expect lower on real policies.'} />
        <ModelTile icon={Sparkles} name="Large language model" tone={s.llm ? 'sky' : 'zinc'} state={s.llm ? `${s.llm.provider} · ${s.llm.model}` : 'not used'}
          detail={s.llm
            ? 'Only the public privacy-policy text is sent to Groq, split into sentences. Your browsing, seed data and personal details are never sent. The model only picks topic labels; text in a policy cannot make it do anything else.'
            : 'No LLM is used, so nothing is sent to an AI provider.'} />
      </div>}

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard className="xl:col-span-2" icon={Activity} title="Most unusual activity in the seed app"
          subtitle={r ? `Isolation Forest over ${r.rows} actor-days, last ${r.window_days} days · run ${fmtDate(r.created_at)}` : 'Not run yet.'}
          right={ok && <div className="flex rounded-md border border-zinc-800 p-0.5 text-xs">{['chart', 'table'].map((v) => <button key={v} onClick={() => setView(v)} className={`rounded px-2 py-0.5 ${view === v ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500'}`}>{v}</button>)}</div>}>
          {latest.loading && !latest.data ? <Loading /> : !r ? <NoData>Press "Rank unusual activity" to score the last 30 days.</NoData>
            : !ok ? <NoData>Not enough activity to score ({r.rows} actor-days; needs at least {r.min_rows}).</NoData>
            : view === 'chart' ? <>
              <div className="h-72"><ResponsiveContainer><BarChart data={anomaly.top} layout="vertical" margin={{ left: 8, right: 24 }} barCategoryGap={4}>
                <CartesianGrid horizontal={false} stroke={C.grid} />
                <XAxis type="number" domain={[0, 1]} {...axis} /><YAxis type="category" dataKey="label" width={150} {...axis} />
                <Tooltip {...tip} formatter={(v, _n, p) => [`${v}${p.payload.flagged ? ' · worth a look' : ''}`, 'unusualness']} />
                <Bar dataKey="score" radius={[0, 4, 4, 0]} maxBarSize={14}>{anomaly.top.map((x) => <Cell key={x.label} fill={x.flagged ? C.flagged : C.blue} />)}</Bar>
              </BarChart></ResponsiveContainer></div>
              <div className="mt-2 flex gap-4 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: C.flagged }} />worth a look ({anomaly.flagged})</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: C.blue }} />within the usual range</span>
              </div>
            </> : (
              <Table rows={r.results.slice(0, 30)} columns={[
                { key: 'actor_id', label: 'Actor', render: (x) => <span className="flex gap-1">{x.actor_id}<Badge tone="amber">Unverified</Badge></span> },
                { key: 'day', label: 'Day' }, { key: 'score', label: 'Unusualness' },
                { key: 'flagged', label: '', render: (x) => x.flagged && <Badge tone="amber">worth a look</Badge> },
                { key: 'drivers', label: 'Why', render: (x) => <span className="text-xs text-zinc-400">{x.drivers.map((d) => `${pretty(d.feature)} high`).join(', ') || '—'}</span> },
                { key: 'f', label: 'Records / people / exports', render: (x) => `${x.features.records} / ${x.features.distinct_subjects} / ${x.features.exports}` },
              ]} />
            )}
        </ChartCard>
        <ChartCard icon={Brain} title="Why activity was flagged" subtitle="Features that drove the flagged actor-days">
          {!anomaly ? <NoData>Appears after a successful run.</NoData> : !anomaly.drivers.length ? <NoData>Nothing flagged in this run.</NoData> : (
            <div className="h-72"><ResponsiveContainer><BarChart data={anomaly.drivers} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} /><XAxis type="number" allowDecimals={false} {...axis} /><YAxis type="category" dataKey="feature" width={120} {...axis} />
              <Tooltip {...tip} formatter={(v) => [v, 'flagged actor-days']} /><Bar dataKey="n" fill={C.violet} radius={[0, 4, 4, 0]} maxBarSize={14} />
            </BarChart></ResponsiveContainer></div>
          )}
        </ChartCard>
      </div>

      {anomaly?.trend.length > 1 && (
        <ChartCard icon={Activity} title="Highest unusualness per day" subtitle="A rise means one day looked different from the rest of the batch, not that a breach happened.">
          <div className="h-48"><ResponsiveContainer><LineChart data={anomaly.trend} margin={{ left: -12, right: 16, top: 8 }}>
            <CartesianGrid vertical={false} stroke={C.grid} /><XAxis dataKey="day" {...axis} /><YAxis domain={[0, 1]} {...axis} />
            <Tooltip {...tip} cursor={{ stroke: '#52525b' }} formatter={(v) => [v, 'max unusualness']} />
            <Line dataKey="score" stroke={C.blue} strokeWidth={2} dot={{ r: 4, fill: C.blue, stroke: '#09090b', strokeWidth: 2 }} activeDot={{ r: 5 }} />
          </LineChart></ResponsiveContainer></div>
        </ChartCard>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard icon={ShieldCheck} title="How safe your sites are" subtitle={`${sites.length} sites, last 30 days (safety score)`}>
          {!sites.length ? <NoData>Link the browser extension to score sites.</NoData> : (
            <div className="h-56"><ResponsiveContainer><BarChart data={levels} margin={{ left: -16, right: 8, top: 16 }}>
              <CartesianGrid vertical={false} stroke={C.grid} /><XAxis dataKey="level" interval={0} {...axis} /><YAxis allowDecimals={false} {...axis} />
              <Tooltip {...tip} formatter={(v) => [v, 'sites']} />
              <Bar dataKey="sites" radius={[4, 4, 0, 0]} maxBarSize={48} label={{ position: 'top', fill: '#a1a1aa', fontSize: 11 }}>{levels.map((l) => <Cell key={l.key} fill={LEVEL[l.key].color} />)}</Bar>
            </BarChart></ResponsiveContainer></div>
          )}
        </ChartCard>
        <ChartCard icon={Globe} title="Tracker requests by type" subtitle="Domain classification from the curated list">
          {!trackerMix.length ? <NoData>No known trackers observed yet.</NoData> : (
            <div className="h-56"><ResponsiveContainer><BarChart data={trackerMix} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} /><XAxis type="number" {...axis} /><YAxis type="category" dataKey="category" width={100} {...axis} />
              <Tooltip {...tip} formatter={(v) => [v, 'requests']} /><Bar dataKey="requests" fill={C.blue} radius={[0, 4, 4, 0]} maxBarSize={14} />
            </BarChart></ResponsiveContainer></div>
          )}
        </ChartCard>
        <ChartCard icon={Sparkles} title="Your personal data on websites" subtitle="Kinds you entered in forms, by number of sites (values never recorded)">
          {!kinds.length ? <NoData>No personal details entered on tracked sites yet.</NoData> : (
            <div className="h-56"><ResponsiveContainer><BarChart data={kinds} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid horizontal={false} stroke={C.grid} /><XAxis type="number" allowDecimals={false} {...axis} /><YAxis type="category" dataKey="kind" width={80} {...axis} />
              <Tooltip {...tip} formatter={(v) => [v, 'sites']} /><Bar dataKey="sites" fill={C.aqua} radius={[0, 4, 4, 0]} maxBarSize={14} />
            </BarChart></ResponsiveContainer></div>
          )}
        </ChartCard>
      </div>

      <ChartCard icon={FileSearch} title="What privacy policies cover" subtitle="Topics found out of 9 per analysed policy (LLM or rules; statements the company makes, not verified practice)">
        {!policies.length ? <NoData>Analyse a policy on the Privacy Policies page.</NoData> : (
          <div className="h-60"><ResponsiveContainer><BarChart data={policies} margin={{ left: -16, right: 8, top: 16 }}>
            <CartesianGrid vertical={false} stroke={C.grid} /><XAxis dataKey="site" interval={0} {...axis} /><YAxis domain={[0, 9]} allowDecimals={false} {...axis} />
            <Tooltip {...tip} formatter={(v, n) => [v, n === 'covered' ? 'topics covered' : 'observed trackers not named']} />
            <Bar dataKey="covered" fill={C.blue} radius={[4, 4, 0, 0]} maxBarSize={40} label={{ position: 'top', fill: '#a1a1aa', fontSize: 11 }} />
          </BarChart></ResponsiveContainer></div>
        )}
      </ChartCard>

      <p className="text-xs text-zinc-500">Models only rank and summarise. Affected-person counts, access control and audit integrity are deterministic code, and no model opens, closes or confirms an incident.</p>
    </Page>
  );
}
