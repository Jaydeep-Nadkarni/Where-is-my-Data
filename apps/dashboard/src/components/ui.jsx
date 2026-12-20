import { AlertTriangle, Loader2 } from 'lucide-react';

export function Page({ title, subtitle, actions, children }) {
  return (
    <div className="mx-auto max-w-7xl px-6 py-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-zinc-50">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-zinc-400">{subtitle}</p>}
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      <div className="space-y-4">{children}</div>
    </div>
  );
}

export function Card({ title, children, className = '', right }) {
  return (
    <section className={`rounded-lg border border-zinc-800 bg-zinc-900/60 ${className}`}>
      {title && (
        <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <h2 className="text-sm font-medium text-zinc-200">{title}</h2>{right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, icon: Icon, tone = 'zinc' }) {
  const tones = { zinc: 'text-zinc-50', red: 'text-red-400', amber: 'text-amber-300', green: 'text-emerald-400', sky: 'text-sky-300' };
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="flex items-center justify-between text-xs uppercase tracking-wide text-zinc-500">{label}{Icon && <Icon size={16} />}</div>
      <div className={`mt-2 text-2xl font-semibold tabular-nums ${tones[tone]}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

const BADGE = {
  red: 'bg-red-500/10 text-red-300 ring-red-500/30', amber: 'bg-amber-500/10 text-amber-200 ring-amber-500/30',
  green: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30', sky: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
  zinc: 'bg-zinc-500/10 text-zinc-300 ring-zinc-500/30', violet: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
};
export function Badge({ tone = 'zinc', children, title }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[tone]}`}>{children}</span>;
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
    primary: 'bg-zinc-100 text-zinc-900 hover:bg-white', secondary: 'border border-zinc-700 text-zinc-200 hover:bg-zinc-800',
    danger: 'bg-red-600 text-white hover:bg-red-500',
  }[variant];
  return (
    <button {...props} className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${v} ${props.className ?? ''}`}>
      {Icon && <Icon size={16} />}{children}
    </button>
  );
}

export function Input(props) {
  return <input {...props} className={`w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none ${props.className ?? ''}`} />;
}

export function Select({ children, ...props }) {
  return <select {...props} className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 focus:border-zinc-400 focus:outline-none">{children}</select>;
}

export function Loading() {
  return <div className="flex items-center gap-2 p-6 text-sm text-zinc-400"><Loader2 className="animate-spin" size={16} />Loading</div>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>{error.message}{error.code ? ` (${error.code})` : ''}</span>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="p-6 text-center text-sm text-zinc-500">{children}</div>;
}

export function Table({ columns, rows, onRow, empty = 'Nothing here yet.' }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-zinc-500">
          <tr>{columns.map((c) => <th key={c.key} className="border-b border-zinc-800 px-3 py-2 font-medium">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} className={`border-b border-zinc-800/60 ${onRow ? 'cursor-pointer hover:bg-zinc-800/40' : ''}`}>
              {columns.map((c) => <td key={c.key} className="whitespace-nowrap px-3 py-2 align-top text-zinc-300 [&_.min-w-56]:whitespace-normal">{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '—');
