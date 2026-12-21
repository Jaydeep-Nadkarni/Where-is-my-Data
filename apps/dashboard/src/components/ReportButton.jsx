// Creates a signed evidence report (D62, feature 24) and offers the PDF download.
import { useState } from 'react';
import { FileSignature, Download } from 'lucide-react';
import { api } from '../api.js';
import { Button } from './ui.jsx';

export function ReportButton({ base, kind, refId, label = 'Signed PDF report' }) {
  const [r, setR] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const make = async () => { setBusy(true); setErr(null); try { setR(await api.post(`${base}/reports`, { kind, ref: refId })); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  if (r) return <a href={`/api/v1${base}/reports/${r.id}/pdf`} download className="inline-flex items-center gap-1.5 rounded-lg border border-brand-500/40 bg-brand-500/10 px-3 py-1.5 text-xs font-medium text-brand-200 hover:border-brand-400" title={`SHA-256 ${r.sha256}`}><Download size={13} />Download PDF</a>;
  return <span className="inline-flex items-center gap-2"><Button variant="secondary" icon={FileSignature} onClick={make} disabled={busy}>{busy ? 'Signing…' : label}</Button>{err && <span className="text-xs text-red-300">{err}</span>}</span>;
}
