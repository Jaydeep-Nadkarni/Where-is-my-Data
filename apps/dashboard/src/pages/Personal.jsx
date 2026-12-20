import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, MailSearch } from 'lucide-react';
import { api } from '../api.js';
import { useSession } from '../App.jsx';
import { useAsync } from '../useAsync.js';
import { Badge, Button, Card, ErrorBox, Input, Loading, Page, Stat } from '../components/ui.jsx';

// SHA-1 in the browser (Web Crypto). Only the first 5 hex characters leave this page.
async function sha1Hex(text) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export default function Personal() {
  const { base, me } = useSession();
  const web = useAsync(() => api.get(`${base}/websites?days=30`), [base], ['websites']);
  const devices = useAsync(() => api.get(`${base}/devices`), [base], ['devices']);
  const cfg = useAsync(() => api.get(`${base}/breach-check`), [base]);
  const active = devices.data?.devices.filter((d) => !d.revoked_at).length ?? 0;
  return (
    <Page title="Personal Privacy" subtitle="Where your browsing connects, and whether your details appear in publicly known breaches.">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Linked browsers" value={devices.data ? active : '…'} hint={<Link className="text-brand-400" to="/devices">Manage devices</Link>} />
        <Stat label="Sites (30 days)" value={web.data?.totals.sites ?? '…'} />
        <Stat label="Known tracker domains" value={web.data?.totals.tracker_domains ?? '…'} tone="amber" hint={<Link className="text-brand-400" to="/websites">See websites</Link>} />
        <Stat label="Tracker companies" value={web.data ? new Set(web.data.sites.flatMap((s) => s.tracker_entities)).size : '…'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <EmailCheck base={base} email={me.user.email} enabled={cfg.data?.email_check_enabled} loading={cfg.loading} provider={cfg.data?.email_provider_name} />
        <PasswordCheck base={base} />
      </div>
    </Page>
  );
}

export function EmailCheck({ base, email, enabled, loading, provider = 'Have I Been Pwned' }) {
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState({});
  const run = async () => { setState({ busy: true }); try { setState({ result: await api.post(`${base}/breach-check/email`, { consent: true }) }); } catch (e) { setState({ error: e }); } };
  const r = state.result;
  return (
    <Card title="Email in known breaches" right={<MailSearch size={16} className="text-zinc-500" />}>
      {loading ? <Loading /> : !enabled ? (
        <p className="text-sm text-zinc-400">Switched off: this needs a Have I Been Pwned API key (<code>HIBP_API_KEY</code> in <code>.env</code>, paid). The password check beside this works without it.</p>
      ) : <>
        <p className="text-sm text-zinc-400">Checks your account email, <span className="text-zinc-200">{email}</span>, against <span className="text-zinc-200">{provider}</span>{provider === 'XposedOrNot' ? ' (free public breach database, xposedornot.com)' : ''}. Your email is sent to that service for this lookup and is not stored by us.</p>
        <label className="mt-3 flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />I agree to send my email address to {provider} for this check.</label>
        <div className="mt-3"><Button disabled={!consent || state.busy} onClick={run}>{state.busy ? 'Checking…' : 'Check my email'}</Button></div>
      </>}
      <ErrorBox error={state.error} />
      {r && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center gap-2 text-sm">
            {r.breaches.length ? <Badge tone="red">Found in {r.breaches.length} breach{r.breaches.length > 1 ? 'es' : ''}</Badge> : <Badge tone="green">Not found in known breaches</Badge>}
            <Badge tone="amber" title={`Reported by ${r.source_name ?? provider}; not verified by Where is my Data?`}>Reported by {r.source_name ?? provider}</Badge>
          </div>
          {r.breaches.map((b) => (
            <div key={b.name} className="rounded border border-zinc-800 p-3 text-sm">
              <div className="flex justify-between"><span className="font-medium text-zinc-200">{b.title}</span><span className="text-zinc-500">{b.breach_date}</span></div>
              <div className="text-xs text-zinc-500">{b.domain}{b.is_verified ? '' : ` · unverified by ${r.source_name ?? provider}`}{b.password_risk ? ` · passwords: ${b.password_risk}` : ''}</div>
              <div className="mt-1 text-xs text-zinc-400">Exposed: {b.data_classes.join(', ')}</div>
            </div>
          ))}
          {!r.breaches.length && <p className="text-xs text-zinc-500">Not appearing does not mean your data was never exposed; it means it is not in the breaches {r.source_name ?? provider} has loaded.</p>}
        </div>
      )}
    </Card>
  );
}

export function PasswordCheck({ base }) {
  const [pw, setPw] = useState('');
  const [state, setState] = useState({});
  const run = async (e) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      const hash = await sha1Hex(pw);
      const body = await api.text(`${base}/breach-check/password-range/${hash.slice(0, 5)}`);
      const line = body.split(/\r?\n/).find((l) => l.split(':')[0] === hash.slice(5));
      const count = line ? Number(line.split(':')[1]) : 0;
      setPw('');
      setState({ count });
    } catch (err) { setState({ error: err }); }
  };
  return (
    <Card title="Password in known leaks" right={<KeyRound size={16} className="text-zinc-500" />}>
      <p className="text-sm text-zinc-400">Your password is hashed in this browser. Only the first 5 characters of the hash are sent (k-anonymity), so neither we nor Pwned Passwords learn the password. It is never stored.</p>
      <form onSubmit={run} className="mt-3 flex gap-2">
        <Input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password to check" />
        <Button disabled={!pw || state.busy}>{state.busy ? 'Checking…' : 'Check'}</Button>
      </form>
      <ErrorBox error={state.error} />
      {state.count !== undefined && (
        <div className="mt-3 text-sm">{state.count
          ? <><Badge tone="red">Seen {state.count.toLocaleString()} times in leaks</Badge> <span className="text-zinc-400">Do not use this password anywhere.</span></>
          : <Badge tone="green">Not found in Pwned Passwords</Badge>}</div>
      )}
    </Card>
  );
}
