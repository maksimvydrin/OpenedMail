import { useEffect, useState } from 'react';
import {
  Folder,
  Image as ImageIcon,
  Inbox,
  Mail,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { SafeEmailFrame } from './components/SafeEmailFrame.js';

interface EmailAddress {
  name: string;
  address: string;
}

interface MailFolder {
  id: string;
  path: string;
  name: string;
  specialUse: string | null;
}

interface MailMessage {
  id: string;
  uid: number;
  flags: string[];
  subject: string;
  from: EmailAddress[];
  to: EmailAddress[];
  date: string | null;
  snippet: string;
  text: string | null;
  safeHtml: string | null;
  hasBlockedImages: boolean;
  hasAttachments: boolean;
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

function getFolderLabel(folder: MailFolder): string {
  if (folder.path.toUpperCase() === 'INBOX') return 'Входящие';
  if (folder.specialUse === '\\Sent') return 'Отправленные';
  if (folder.specialUse === '\\Drafts') return 'Черновики';
  if (folder.specialUse === '\\Trash') return 'Корзина';
  if (folder.specialUse === '\\Junk') return 'Спам';
  return folder.name;
}

export function App() {
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MailMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unblockedIds, setUnblockedIds] = useState<Record<string, boolean>>({});

  const loadFolders = async () => {
    const res = await fetch('/api/folders');
    if (!res.ok) return;
    const data: MailFolder[] = await res.json();
    setFolders(data);
    if (data.length > 0 && !selectedFolderId) {
      const inbox = data.find((f) => f.path.toUpperCase() === 'INBOX') ?? data[0]!;
      setSelectedFolderId(inbox.id);
    }
  };

  const loadMessages = async (folderId?: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const url = folderId
        ? `/api/messages?folderId=${encodeURIComponent(folderId)}`
        : '/api/messages';
      const res = await fetch(url);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Ошибка сервера: ${res.status}`);
      }
      const data: MailMessage[] = await res.json();
      setMessages(data);
      setSelectedId(data[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить письма');
    } finally {
      setLoading(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      if (!res.ok) throw new Error('Ошибка синхронизации');
      await loadFolders();
      await loadMessages(selectedFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка синхронизации');
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    void loadFolders();
  }, []);

  useEffect(() => {
    void loadMessages(selectedFolderId);
  }, [selectedFolderId]);

  const selected = messages.find((m) => m.id === selectedId) ?? null;
  const imagesAllowed = selected ? Boolean(unblockedIds[selected.id]) : false;

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800 px-4">
        <div className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Mail className="h-5 w-5 text-indigo-400" />
          <span>OpenedMail</span>
        </div>

        <button
          onClick={() => void handleSync()}
          disabled={syncing}
          className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          <span>{syncing ? 'Синхронизация...' : 'Синхронизировать'}</span>
        </button>
      </header>

      {error && (
        <div className="border-b border-red-900/50 bg-red-950/50 px-4 py-2.5 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Панель папок */}
        <nav className="w-52 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950 p-2">
          <ul className="space-y-1">
            {folders.map((folder) => {
              const active = folder.id === selectedFolderId;
              const isInbox = folder.path.toUpperCase() === 'INBOX';
              const isSent = folder.specialUse === '\\Sent';

              return (
                <li key={folder.id}>
                  <button
                    onClick={() => setSelectedFolderId(folder.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${
                      active
                        ? 'bg-zinc-800 font-medium text-white'
                        : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                    }`}
                  >
                    {isInbox ? (
                      <Inbox className="h-4 w-4 shrink-0 text-indigo-400" />
                    ) : isSent ? (
                      <Send className="h-4 w-4 shrink-0 text-zinc-400" />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0 text-zinc-500" />
                    )}
                    <span className="truncate">{getFolderLabel(folder)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Список писем */}
        <aside className="w-96 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950">
          {loading && messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Загрузка писем...</div>
          ) : messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">В этой папке писем нет</div>
          ) : (
            <ul className="divide-y divide-zinc-800/70">
              {messages.map((msg) => {
                const isSelected = msg.id === selectedId;
                const isUnread = !msg.flags.includes('\\Seen');

                return (
                  <li key={msg.id}>
                    <button
                      onClick={() => setSelectedId(msg.id)}
                      className={`w-full px-4 py-3.5 text-left transition ${
                        isSelected ? 'bg-zinc-900' : 'hover:bg-zinc-900/50'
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
                        {msg.hasAttachments && (
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        )}
                      </div>

                      {msg.snippet && (
                        <p className="mt-1 line-clamp-1 text-xs text-zinc-500">
                          {msg.snippet}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* Просмотр письма */}
        <main className="min-w-0 flex-1 overflow-y-auto bg-zinc-900/30 p-6">
          {!selected ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              Выберите письмо слева для просмотра
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-5">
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
                      setUnblockedIds((prev) => ({
                        ...prev,
                        [selected.id]: true,
                      }))
                    }
                    className="flex shrink-0 items-center gap-1.5 rounded-md bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Показать картинки</span>
                  </button>
                </div>
              )}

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