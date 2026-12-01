import { useEffect, useState } from 'react';
import {
  Image as ImageIcon,
  Mail,
  Paperclip,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { SafeEmailFrame } from './components/SafeEmailFrame.js';

interface EmailAddress {
  name: string;
  address: string;
}

interface AttachmentMeta {
  filename: string | null;
  contentType: string;
  size: number;
  contentId: string | null;
}

interface InboxMessage {
  uid: number;
  flags: string[];
  subject: string;
  from: EmailAddress[];
  to: EmailAddress[];
  date: string | null;
  text: string | null;
  safeHtml: string | null;
  hasBlockedImages: boolean;
  attachments: AttachmentMeta[];
}

function formatSender(from: EmailAddress[]): string {
  const first = from[0];
  if (!first) return 'Неизвестный отправитель';
  return first.name || first.address;
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function App() {
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unblockedUids, setUnblockedUids] = useState<Record<number, boolean>>({});

  const loadInbox = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inbox');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Ошибка сервера: ${res.status}`);
      }
      const data: InboxMessage[] = await res.json();
      setMessages(data);
      if (data.length > 0 && selectedUid === null) {
        setSelectedUid(data[0]!.uid);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить почту');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInbox();
  }, []);

  const selected = messages.find((m) => m.uid === selectedUid) ?? null;
  const imagesAllowed = selected ? Boolean(unblockedUids[selected.uid]) : false;

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Верхняя панель */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800 px-4">
        <div className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Mail className="h-5 w-5 text-indigo-400" />
          <span>OpenedMail</span>
          <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs font-normal text-zinc-400">
            MVP
          </span>
        </div>

        <button
          onClick={() => void loadInbox()}
          disabled={loading}
          className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Обновить</span>
        </button>
      </header>

      {error && (
        <div className="border-b border-red-900/50 bg-red-950/50 px-4 py-2.5 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* Основная рабочая область */}
      <div className="flex min-h-0 flex-1">
        {/* Список писем */}
        <aside className="w-96 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950">
          {loading && messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Загрузка входящих...</div>
          ) : messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Входящих писем нет</div>
          ) : (
            <ul className="divide-y divide-zinc-800/70">
              {messages.map((msg) => {
                const isSelected = msg.uid === selectedUid;
                const isUnread = !msg.flags.includes('\\Seen');

                return (
                  <li key={msg.uid}>
                    <button
                      onClick={() => setSelectedUid(msg.uid)}
                      className={`w-full px-4 py-3.5 text-left transition ${
                        isSelected
                          ? 'bg-zinc-900'
                          : 'hover:bg-zinc-900/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-sm ${
                            isUnread
                              ? 'font-semibold text-white'
                              : 'font-medium text-zinc-300'
                          }`}
                        >
                          {formatSender(msg.from)}
                        </span>
                        <span className="shrink-0 text-xs text-zinc-500">
                          {formatDate(msg.date)}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-1.5">
                        <span
                          className={`truncate text-sm ${
                            isUnread ? 'text-zinc-100' : 'text-zinc-400'
                          }`}
                        >
                          {msg.subject || '(Без темы)'}
                        </span>
                        {msg.attachments.length > 0 && (
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        )}
                      </div>

                      {msg.text && (
                        <p className="mt-1 line-clamp-1 text-xs text-zinc-500">
                          {msg.text.trim()}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Просмотр выбранного письма */}
        <main className="min-w-0 flex-1 overflow-y-auto bg-zinc-900/30 p-6">
          {!selected ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              Выберите письмо слева для просмотра
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-5">
              {/* Шапка письма */}
              <div className="border-b border-zinc-800 pb-4">
                <h1 className="text-xl font-semibold text-white">
                  {selected.subject || '(Без темы)'}
                </h1>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-400">
                  <div>
                    <span className="font-medium text-zinc-200">
                      {formatSender(selected.from)}
                    </span>
                    {selected.from[0]?.address && (
                      <span className="ml-1.5 text-zinc-500">
                        &lt;{selected.from[0].address}&gt;
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {formatDate(selected.date)}
                  </div>
                </div>
              </div>

              {/* Баннер заблокированных изображений */}
              {selected.hasBlockedImages && !imagesAllowed && (
                <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-950/30 px-4 py-2.5 text-sm text-amber-200">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      Внешние изображения заблокированы для защиты от отслеживания.
                    </span>
                  </div>
                  <button
                    onClick={() =>
                      setUnblockedUids((prev) => ({
                        ...prev,
                        [selected.uid]: true,
                      }))
                    }
                    className="flex shrink-0 items-center gap-1.5 rounded-md bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Показать картинки</span>
                  </button>
                </div>
              )}

              {/* Вложения */}
              {selected.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selected.attachments.map((att, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-zinc-400" />
                      <span>{att.filename ?? 'Без имени'}</span>
                      <span className="text-zinc-500">
                        ({Math.max(1, Math.round(att.size / 1024))} КБ)
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Тело письма */}
              {selected.safeHtml ? (
                <SafeEmailFrame
                  html={selected.safeHtml}
                  showImages={imagesAllowed}
                />
              ) : (
                <pre className="whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-900 p-4 font-sans text-sm text-zinc-200">
                  {selected.text ?? '(Пустое письмо)'}
                </pre>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}