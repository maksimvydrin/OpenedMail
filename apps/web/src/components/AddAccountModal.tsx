import { useState } from 'react';
import { X } from 'lucide-react';

interface AddAccountModalProps {
  onClose: () => void;
  onAdded: () => void;
}

const PRESETS = [
  {
    label: 'Яндекс',
    imapHost: 'imap.yandex.ru',
    smtpHost: 'smtp.yandex.ru',
    hint: 'В Яндекс 360/Почте: Настройки → Приложение и пароли → пароли для внешних приложений. Включите IMAP.',
  },
  {
    label: 'Mail.ru',
    imapHost: 'imap.mail.ru',
    smtpHost: 'smtp.mail.ru',
    hint: 'Mail.ru: Настройки → Безопасность → Пароли для внешних приложений. Включите доступ по IMAP.',
  },
  {
    label: 'Gmail',
    imapHost: 'imap.gmail.com',
    smtpHost: 'smtp.gmail.com',
    hint: 'Gmail: включите 2FA, затем создайте «Пароль приложения» на myaccount.google.com/apppasswords. Включите IMAP в настройках Gmail → Пересылка и POP/IMAP.',
  },
  {
    label: 'Другое',
    imapHost: '',
    smtpHost: '',
    hint: 'Обычный вход по логину/паролю работать не будет — приложению нужен пароль приложения. IMAPS:993, SMTPS:465.',
  },
] as const;

type Preset = (typeof PRESETS)[number];

export function AddAccountModal({ onClose, onAdded }: AddAccountModalProps) {
  const [emailAddress, setEmailAddress] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [preset, setPreset] = useState<Preset>(PRESETS[0]);
  const [imapHost, setImapHost] = useState<string>(PRESETS[0].imapHost);
  const [imapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState<string>(PRESETS[0].smtpHost);
  const [smtpPort] = useState(465);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emailAddress,
          displayName: displayName || undefined,
          imapHost,
          imapPort: Number(imapPort),
          smtpHost,
          smtpPort: Number(smtpPort),
          password,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? 'Не удалось подключить ящик');
      }

      onAdded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка подключения');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl shadow-black/50"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-50">Подключить почтовый ящик</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-muted transition hover:bg-raised hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setPreset(p);
                  setImapHost(p.imapHost);
                  setSmtpHost(p.smtpHost);
                }}
                className={`rounded-full border px-2.5 py-1 text-xs transition ${
                  preset.label === p.label
                    ? 'border-brand-soft/50 bg-brand/15 text-brand-soft'
                    : 'border-line bg-raised text-zinc-300 hover:bg-hover'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-muted">
            {preset.hint}
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          <input
            type="email"
            required
            value={emailAddress}
            onChange={(e) => setEmailAddress(e.target.value)}
            placeholder="Адрес почты (user@yandex.ru)"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
          />

          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Имя отправителя (необязательно)"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
          />

          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Пароль приложения IMAP/SMTP"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
          />

          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={imapHost}
              onChange={(e) => setImapHost(e.target.value)}
              placeholder="IMAP хост"
              className="col-span-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
            />
            <input
              type="text"
              readOnly
              tabIndex={-1}
              value={imapPort}
              aria-label="IMAP порт"
              className="rounded-lg border border-line bg-raised/60 px-3 py-2 text-sm text-muted"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={smtpHost}
              onChange={(e) => setSmtpHost(e.target.value)}
              placeholder="SMTP хост"
              className="col-span-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-zinc-100 focus:border-brand-soft/50 focus:ring-2 focus:ring-brand/25 focus:outline-none"
            />
            <input
              type="text"
              readOnly
              tabIndex={-1}
              value={smtpPort}
              aria-label="SMTP порт"
              className="rounded-lg border border-line bg-raised/60 px-3 py-2 text-sm text-muted"
            />
          </div>
          <p className="text-[11px] text-muted">
            Только защищённые соединения: IMAPS 993 / SMTPS 465.
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-3 py-1.5 text-sm text-zinc-300 transition hover:bg-raised"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={loading}
            className="rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-50"
          >
            {loading ? 'Проверка...' : 'Подключить'}
          </button>
        </div>
      </form>
    </div>
  );
}