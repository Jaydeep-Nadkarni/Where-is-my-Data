// Safety score display: the number always comes with its reasons.
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { Badge, Card } from './ui.jsx';

export const LEVEL = {
  good: { tone: 'green', label: 'Looks fine', Icon: ShieldCheck, color: '#22c55e' },
  caution: { tone: 'amber', label: 'Be careful', Icon: ShieldQuestion, color: '#f59e0b' },
  risky: { tone: 'red', label: 'Risky', Icon: ShieldAlert, color: '#ef4444' },
};

export function SafetyBadge({ safety }) {
  if (!safety) return <span className="text-zinc-600">—</span>;
  const l = LEVEL[safety.level];
  return <Badge tone={l.tone} title={safety.deductions.map((d) => `-${d.points}: ${d.reason}`).join('\n') || 'No risks observed'}>{safety.score} · {l.label}</Badge>;
}

export function SafetyCard({ safety, className = '' }) {
  if (!safety) return null;
  const l = LEVEL[safety.level];
  return (
    <Card title="Safety score" className={className} right={<span className="text-xs text-zinc-500">{safety.version}</span>}>
      <div className="flex items-center gap-4">
        <div className="relative h-20 w-20 shrink-0">
          <svg viewBox="0 0 36 36" className="h-20 w-20 -rotate-90"><circle cx="18" cy="18" r="15.5" fill="none" stroke="#27272a" strokeWidth="3" />
            <circle cx="18" cy="18" r="15.5" fill="none" stroke={l.color} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(safety.score / 100) * 97.4} 97.4`} /></svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-xl font-semibold">{safety.score}</span><span className="text-[10px] text-zinc-500">/ 100</span></div>
        </div>
        <div className="flex items-center gap-2 text-sm"><l.Icon size={18} style={{ color: l.color }} />{l.label}{safety.warn && <Badge tone="red">extension warns here</Badge>}</div>
      </div>
      <ul className="mt-3 space-y-2 text-sm">
        {safety.deductions.length ? safety.deductions.map((d) => (
          <li key={d.reason} className="flex gap-2"><span className="w-10 shrink-0 text-right font-semibold text-red-400">-{d.points}</span><span><span className="text-zinc-200">{d.reason}</span><span className="block text-xs text-zinc-500">{d.evidence}</span></span></li>
        )) : <li className="text-zinc-500">No risks observed on this site.</li>}
      </ul>
      <p className="mt-3 text-xs text-zinc-600">Starts at 100; every point lost is listed. A heuristic from what your browser observed, not a security audit.</p>
    </Card>
  );
}
