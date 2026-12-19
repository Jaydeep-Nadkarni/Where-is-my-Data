import { useState } from 'react';
import { Database } from 'lucide-react';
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
    <div className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg border border-zinc-800 bg-zinc-900/60 p-6">
        <div className="flex items-center gap-2 text-lg font-semibold"><Database size={20} />Where is my Data?</div>
        <p className="text-sm text-zinc-400">{mode === 'login' ? 'Sign in to your workspace.' : 'Create an account. A personal workspace is created for you.'}</p>
        {mode === 'register' && <label className="block text-sm">Name<Input className="mt-1" value={f.display_name} onChange={set('display_name')} required maxLength={100} /></label>}
        <label className="block text-sm">Email<Input className="mt-1" type="email" autoComplete="username" value={f.email} onChange={set('email')} required /></label>
        <label className="block text-sm">Password<Input className="mt-1" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} value={f.password} onChange={set('password')} required /></label>
        <ErrorBox error={error} />
        <Button type="submit" disabled={busy} className="w-full justify-center">{mode === 'login' ? 'Sign in' : 'Create account'}</Button>
        <button type="button" className="w-full text-center text-xs text-zinc-400 hover:text-zinc-200" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'No account? Create one' : 'Have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}
