import { useState } from 'react';
import { Mail } from 'lucide-react';

interface UserInfo {
  id: string;
  email: string;
}

interface AuthScreenProps {
  onSuccess: (user: UserInfo) => void;
}

export function AuthScreen({ onSuccess }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? 'Ошибка авторизации');
      }

      onSuccess(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка авторизации');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-4 text-zinc-100">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-black/40">
        <div className="mb-6 flex items-center justify-center gap-2.5 text-lg font-semibold">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand shadow-lg shadow-brand/25">
            <Mail className="h-5 w-5 text-white" />
          </span>
          <span>OpenedMail</span>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-full bg-surface p-1 text-sm">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded-full py-1.5 font-medium transition ${
              mode === 'login'
                ? 'bg-raised text-zinc-50 shadow-sm'
                : 'text-muted hover:text-zinc-200'
            }`}
          >
            Вход
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`rounded-full py-1.5 font-medium transition ${
              mode === 'register'
                ? 'bg-raised text-zinc-50 shadow-sm'
                : 'text-muted hover:text-zinc-200'
            }`}
          >
            Регистрация
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email аккаунта OpenedMail"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Пароль (минимум 8 символов)"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
          />

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-brand py-2 text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-50"
          >
            {loading
              ? 'Подождите...'
              : mode === 'login'
                ? 'Войти'
                : 'Создать аккаунт'}
          </button>
        </form>
      </div>
    </div>
  );
}