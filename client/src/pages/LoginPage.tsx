import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth';
import { ErrorBanner, Field } from '../components/ui';

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={submit}>
        <div className="brand brand-large">
          <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
            <rect x="4" y="14" width="10" height="14" rx="2" fill="currentColor" />
            <rect x="18" y="6" width="10" height="22" rx="2" fill="currentColor" />
          </svg>
          StockLedger
        </div>
        <p className="muted">Sign in to record and review stock movements.</p>
        <ErrorBanner error={error} />
        <Field label="Email">
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password">
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
