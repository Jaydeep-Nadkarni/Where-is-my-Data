import { useState } from 'react';
import { Eye, Network, ShieldCheck, Siren } from 'lucide-react';
import { Logo } from '../App.jsx';
import { api } from '../api.js';
import { Button, ErrorBox, Input } from '../components/ui.jsx';

export default function Login({ onDone }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', display_name: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === 'register') await api.post('/auth/register', f);
      await api.post('/auth/login', { email: f.email, password: f.password });
      await onDone();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-zinc-800/80 p-12 lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -left-24 top-1/3 h-96 w-96 rounded-full bg-brand-500/10 blur-3xl" />
        <div className="flex items-center gap-3"><Logo size={36} /><span className="text-lg font-semibold tracking-tight">Where is my Data?</span></div>
        <div className="my-auto max-w-md">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight text-zinc-50">See where your personal data goes, and who has it.</h1>
          <p className="mt-4 text-zinc-400">One place for the websites that track you, the companies they pass you to, the apps on your PC, and the records a shop keeps about its customers.</p>
          <ul className="mt-8 space-y-4 text-sm text-zinc-300">
            {[[Eye, 'Trackers and safety scores for every site you visit'], [Network, 'A map of where each person\'s data is stored and copied'], [Siren, 'Leak detection with notices to the people affected'], [ShieldCheck, 'Evidence first: nothing inferred is shown as fact']].map(([Icon, t]) => (
              <li key={t} className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-500/10 text-brand-300"><Icon size={16} /></span>{t}</li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-zinc-600">Demo data is synthetic. Nothing here is legal advice.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="page-in w-full max-w-sm space-y-5">
          <div className="flex items-center gap-3 lg:hidden"><Logo /><span className="font-semibold">Where is my Data?</span></div>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
            <p className="mt-1 text-sm text-zinc-400">{mode === 'login' ? 'Sign in to see where your data goes.' : 'It takes a few seconds.'}</p>
          </div>
          {mode === 'register' && <label className="block text-sm text-zinc-300">Name<Input className="mt-1.5" value={f.display_name} onChange={set('display_name')} required maxLength={100} /></label>}
          <label className="block text-sm text-zinc-300">Email<Input className="mt-1.5" type="email" autoComplete="username" value={f.email} onChange={set('email')} required /></label>
          <label className="block text-sm text-zinc-300">Password<Input className="mt-1.5" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} value={f.password} onChange={set('password')} required /></label>
          <ErrorBox error={error} />
          <Button type="submit" disabled={busy} className="w-full justify-center py-2.5">{mode === 'login' ? 'Sign in' : 'Create account'}</Button>
          <button type="button" className="w-full text-center text-sm text-zinc-400 hover:text-zinc-100" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'No account? Create one' : 'Have an account? Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
