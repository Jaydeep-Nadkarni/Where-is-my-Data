import { useState } from 'react';
import { Brain } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Loading, Page, Table, fmtDate } from '../components/ui.jsx';

export default function AiIntelligence() {
  const { base, tenant } = useSession();
  const status = useAsync(() => api.get(`${base}/ai/status`), [base]);
  const latest = useAsync(() => (tenant.mode === 'enterprise' ? api.get(`${base}/anomaly`) : Promise.resolve({ run: null })), [base, tenant.mode]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => { setError(null); setBusy(true); try { await api.post(`${base}/anomaly/run`, { days: 30 }); await latest.reload(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const r = latest.data?.run;
  return (
    <Page title="AI Intelligence" subtitle="What the models do here, and what they are not allowed to decide."
      actions={tenant.mode === 'enterprise' && ['analyst', 'admin', 'owner'].includes(tenant.role) && <Button icon={Brain} disabled={busy} onClick={run}>{busy ? 'Scoring…' : 'Rank unusual activity'}</Button>}>
      <ErrorBox error={error ?? status.error ?? latest.error} />
      <Card title="Models in use">
        {status.data && <div className="space-y-1 text-sm text-zinc-300">
          <div>ML engine: {!status.data.ml_engine_configured ? <Badge tone="amber">not configured (set ML_ENGINE_URL and ML_ENGINE_TOKEN)</Badge> : status.data.ml_engine_reachable ? <Badge tone="green">running</Badge> : <Badge tone="red">not running: start it with start.bat or npm run dev:ml</Badge>}</div>
          <div>Policy reading: rules ({status.data.policy_method}). On a small hand-written test set of 40 sentences it found the right topic with precision 1.0 and recall 0.76. That set was written by the same team, so real-world results will be lower.</div>
          <div>Unusual activity: {status.data.anomaly_model}, unsupervised, with no labelled data, so it has no accuracy figure. It only ranks activity for a person to review.</div>
          <div>Large language model: {status.data.llm ? 'on' : 'not used'}.</div>
          <div className="text-xs text-zinc-500">Consent checks, erasure, affected-person counts, access control and audit integrity are deterministic code. No model can change them.</div>
        </div>}
      </Card>
      {tenant.mode === 'enterprise' && (
        <Card title="Unusual activity ranking" right={r && <span className="text-xs text-zinc-500">{fmtDate(r.created_at)} · last {r.window_days} days · {r.rows} actor-days</span>}>
          {latest.loading && !latest.data ? <Loading /> : !r ? <p className="text-sm text-zinc-500">Not run yet.</p>
            : r.status !== 'ok' ? <p className="text-sm text-zinc-400">Not enough activity to score ({r.rows} actor-days; needs at least {r.min_rows}).</p> : (
              <Table rows={r.results.slice(0, 30)} empty="No rows." columns={[
                { key: 'actor_id', label: 'Actor', render: (x) => <span className="flex gap-1">{x.actor_id}<Badge tone="amber">Unverified</Badge></span> },
                { key: 'day', label: 'Day' },
                { key: 'score', label: 'Unusualness', render: (x) => <span className="flex items-center gap-2"><span className="h-1.5 w-20 rounded bg-zinc-800"><span className="block h-1.5 rounded bg-amber-400" style={{ width: `${Math.round(x.score * 100)}%` }} /></span>{x.score}</span> },
                { key: 'flagged', label: '', render: (x) => x.flagged && <Badge tone="amber">worth a look</Badge> },
                { key: 'drivers', label: 'Why', render: (x) => <span className="block min-w-56 text-xs text-zinc-400">{x.drivers.map((d) => `${d.feature.replace(/_/g, ' ')} high`).join(', ') || '—'}</span> },
                { key: 'f', label: 'Records / people / exports', render: (x) => `${x.features.records} / ${x.features.distinct_subjects} / ${x.features.exports}` },
              ]} />
            )}
          <p className="mt-3 text-xs text-zinc-500">A high score means "different from the rest of this batch", not "breach". It never opens or closes an incident; the detection rules and a person do that.</p>
        </Card>
      )}
    </Page>
  );
}
