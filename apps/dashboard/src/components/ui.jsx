import { AlertTriangle, Loader2 } from 'lucide-react';

export function Page({ title, subtitle, actions, eyebrow, children }) {
  return (
    <div className="page-in mx-auto max-w-7xl px-5 py-7 md:px-8">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-400">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-zinc-400">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="space-y-5">{children}</div>
    </div>
  );
}

export function Card({ title, children, className = '', right, flush = false }) {
  return (
    <section className={`surface rounded-xl ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-5 py-3.5">
          <h2 className="text-sm font-semibold tracking-tight text-zinc-100">{title}</h2>{right}
        </header>
      )}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

const STAT_TONE = {
  zinc: ['text-zinc-50', 'bg-zinc-800 text-zinc-300'], red: ['text-red-300', 'bg-red-500/10 text-red-300'], amber: ['text-amber-200', 'bg-amber-500/10 text-amber-300'],
  green: ['text-emerald-300', 'bg-emerald-500/10 text-emerald-300'], sky: ['text-brand-300', 'bg-brand-500/10 text-brand-300'],
};
export function Stat({ label, value, hint, icon: Icon, tone = 'zinc' }) {
  const [text, chip] = STAT_TONE[tone] ?? STAT_TONE.zinc;
  return (
    <div className="surface rounded-xl p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-zinc-400">{label}</span>
        {Icon && <span className={`grid h-8 w-8 place-items-center rounded-lg ${chip}`}><Icon size={16} /></span>}
      </div>
      <div className={`mt-3 text-3xl font-semibold tracking-tight tabular-nums ${text}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

const BADGE = {
  red: 'bg-red-500/10 text-red-300 ring-red-500/30', amber: 'bg-amber-500/10 text-amber-200 ring-amber-500/30',
  green: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30', sky: 'bg-brand-500/10 text-brand-300 ring-brand-500/30',
  zinc: 'bg-zinc-500/10 text-zinc-300 ring-zinc-500/30', violet: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
};
export function Badge({ tone = 'zinc', children, title }) {
  return <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${BADGE[tone] ?? BADGE.zinc}`}>{children}</span>;
}

// Evidence labels required across the product: never present simulated or unverified data as confirmed.
export const Evidence = {
  Simulated: () => <Badge tone="violet" title="Recorded by the platform; nothing was actually sent or performed">Simulated</Badge>,
  Unverified: () => <Badge tone="amber" title="Claimed by the integrated application; not authenticated by Where is my Data?">Unverified</Badge>,
  Suspected: () => <Badge tone="amber" title="Detected by a rule; not confirmed by a person">Suspected</Badge>,
  Confirmed: () => <Badge tone="red" title="Confirmed by a named person">Confirmed</Badge>,
  Verified: () => <Badge tone="green" title="Checked by re-reading the storage after the change">Verified</Badge>,
};

export const statusTone = (s) => ({
  completed: 'green', verified: 'green', RESOLVED: 'green', granted: 'green', erased: 'green', anonymised: 'green', none_found: 'zinc',
  completed_with_exceptions: 'amber', planned: 'sky', identity_verified: 'sky', received: 'zinc', executing: 'sky', TRIAGE: 'sky', INVESTIGATING: 'sky',
  blocked: 'amber', DETECTED: 'amber', CONTAINMENT: 'amber', unverified: 'amber', failed: 'red', CONFIRMED: 'red', FALSE_POSITIVE: 'zinc', withdrawn: 'zinc',
  high: 'red', medium: 'amber', low: 'zinc',
}[s] ?? 'zinc');

export function Button({ children, variant = 'primary', icon: Icon, ...props }) {
  const v = {
    primary: 'bg-brand-500 text-white shadow-sm shadow-brand-500/20 hover:bg-brand-400',
    secondary: 'border border-zinc-700 bg-zinc-900/60 text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800',
    danger: 'bg-red-600 text-white shadow-sm shadow-red-600/20 hover:bg-red-500',
    ghost: 'text-zinc-300 hover:bg-zinc-800 hover:text-zinc-50',
  }[variant];
  return (
    <button {...props} className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${v} ${props.className ?? ''}`}>
      {Icon && <Icon size={16} />}{children}
    </button>
  );
}

export function Input(props) {
  return <input {...props} className={`w-full rounded-lg border border-zinc-700/80 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${props.className ?? ''}`} />;
}

export function Select({ children, ...props }) {
  return <select {...props} className="rounded-lg border border-zinc-700/80 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20">{children}</select>;
}

export function Loading() {
  return <div className="flex items-center justify-center gap-2 p-10 text-sm text-zinc-400"><Loader2 className="animate-spin text-brand-400" size={18} />Loading</div>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-900/70 bg-red-950/40 p-3 text-sm text-red-200">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>{error.message}{error.code ? ` (${error.code})` : ''}</span>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="rounded-lg border border-dashed border-zinc-800 p-8 text-center text-sm text-zinc-500">{children}</div>;
}

export function Table({ columns, rows, onRow, empty = 'Nothing here yet.' }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wider text-zinc-500">
          <tr>{columns.map((c) => <th key={c.key} className="border-b border-zinc-800 px-3 py-2.5 font-semibold">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={`border-b border-zinc-800/50 transition-colors last:border-0 hover:bg-zinc-800/30 ${onRow ? 'cursor-pointer' : ''}`}>
              {columns.map((c) => <td key={c.key} className="whitespace-nowrap px-3 py-2.5 align-top text-zinc-300 [&_.min-w-56]:whitespace-normal">{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '—');
