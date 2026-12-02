import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Folder,
  Image as ImageIcon,
  Inbox,
  Layers,
  Loader2,
  LogOut,
  Mail,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AddAccountModal } from './components/AddAccountModal.js';
import { AuthScreen } from './components/AuthScreen.js';
import { SafeEmailFrame } from './components/SafeEmailFrame.js';
import type {
  EmailAddress,
  MailMessage,
  MessageAttachment,
  MessageBody,
} from './components/types.js';

interface UserInfo {
  id: string;
  email: string;
}

interface MailAccount {
  id: string;
  emailAddress: string;
  displayName: string | null;
}

interface MailFolder {
  id: string;
  accountId: string;
  path: string;
  name: string;
  specialUse: string | null;
}

interface MessagesResponse {
  messages: MailMessage[];
  hasMore: boolean;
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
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
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [unifiedMode, setUnifiedMode] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);

  const [messages, setMessages] = useState<MailMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Тело открытого письма грузится отдельно и кешируется в памяти
  const [bodies, setBodies] = useState<Record<string, MessageBody>>({});
  const [bodyLoading, setBodyLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unblockedIds, setUnblockedIds] = useState<Record<string, boolean>>({});
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<number | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const readingPaneRef = useRef<HTMLElement>(null);
  const listedOnceRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Модалки
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [fromAccountId, setFromAccountId] = useState('');
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          setUser(data);
        }
      } finally {
        setAuthChecked(true);
      }
    })();
  }, []);

  const loadWorkspace = async () => {
    const [accRes, fldRes] = await Promise.all([
      fetch('/api/accounts'),
      fetch('/api/folders'),
    ]);
    if (accRes.ok) {
      const accData: MailAccount[] = await accRes.json();
      setAccounts(accData);
      if (accData.length > 0 && !fromAccountId) {
        setFromAccountId(accData[0]!.id);
      }
    }
    if (fldRes.ok) {
      const fldData: MailFolder[] = await fldRes.json();
      setFolders(fldData);
    }
  };

  const buildListParams = (offset: number) => {
    const params = new URLSearchParams();
    if (offset > 0) params.set('offset', String(offset));
    if (searchQuery.trim()) {
      params.set('q', searchQuery.trim());
    } else if (unifiedMode) {
      params.set('unified', 'true');
    } else if (selectedFolderId) {
      params.set('folderId', selectedFolderId);
    }
    return params;
  };

  // keepSelection — обновление уже открытого списка (sync/отправка):
  // не сбрасываем выбранное письмо
  const loadMessages = async (keepSelection = false) => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/messages?${buildListParams(0).toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Ошибка сервера: ${res.status}`);
      }
      const data: MessagesResponse = await res.json();
      setMessages(data.messages);
      setHasMore(data.hasMore);
      listedOnceRef.current = true;
      const stillPresent =
        keepSelection && data.messages.some((m) => m.id === selectedId)
          ? selectedId
          : null;
      setSelectedId(stillPresent ?? data.messages[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить письма');
    } finally {
      setLoading(false);
    }
  };

  // Подгружает следующую страницу писем с сервера (бесконечная лента)
  const loadMore = async () => {
    if (loadingMore || !hasMore || loading) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/messages?${buildListParams(messages.length).toString()}`);
      if (!res.ok) return;
      const data: MessagesResponse = await res.json();
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...data.messages.filter((m) => !seen.has(m.id))];
      });
      setHasMore(data.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (user) {
      void loadWorkspace();
    }
  }, [user]);

  // Новый вид (папка/поиск/входящие) — сбрасываем ленту и скролл
  useEffect(() => {
    if (!user) return;
    listedOnceRef.current = false;
    const timer = setTimeout(() => {
      void loadMessages();
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, unifiedMode, selectedFolderId, searchQuery]);

  // Сбрасываем прокрутку панели чтения при смене письма
  useEffect(() => {
    readingPaneRef.current?.scrollTo({ top: 0 });
    setAttachmentError(null);
  }, [selectedId]);

  // Лениво догружаем тело выбранного письма
  useEffect(() => {
    if (!selectedId || bodies[selectedId]) return;
    let cancelled = false;
    const id = selectedId;
    setBodyLoading(true);
    void fetch(`/api/messages/${id}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Не удалось загрузить письмо');
        const body: MessageBody = await res.json();
        if (!cancelled) setBodies((prev) => ({ ...prev, [id]: body }));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Ошибка загрузки письма');
      })
      .finally(() => {
        if (!cancelled) setBodyLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Бесконечная лента: подгружаем ещё при приближении к низу списка
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && listedOnceRef.current) {
          void loadMore();
        }
      },
      { rootMargin: '300px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMore, messages.length, loadingMore]);

  // Догрузка более старой истории с почтового сервера в кеш
  const loadOlderHistory = async () => {
    setError(null);
    setLoadingOlder(true);
    try {
      const targeted = !unifiedMode && !searchQuery.trim() ? selectedFolderId : null;
      if (targeted) {
        const res = await fetch('/api/folders/load-older', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folderId: targeted, count: 50 }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? 'Не удалось загрузить историю');
        }
      } else {
        // В едином входящем / поиске догружаем «Входящие» всех ящиков
        const inboxes = folders.filter((f) => f.path.toUpperCase() === 'INBOX');
        for (const inbox of inboxes) {
          await fetch('/api/folders/load-older', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folderId: inbox.id, count: 50 }),
          }).catch(() => {});
        }
      }
      await loadMessages(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки истории');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSelectMessage = async (msg: MailMessage) => {
    setSelectedId(msg.id);
    if (!msg.flags.includes('\\Seen')) {
      setMessages((prev) =>
        prev.map((item) =>
          item.id === msg.id ? { ...item, flags: [...item.flags, '\\Seen'] } : item
        )
      );
      await fetch(`/api/messages/${msg.id}/read`, { method: 'POST' }).catch(() => {});
    }
  };

  const handleDownloadAttachment = async (attachment: MessageAttachment) => {
    setAttachmentError(null);
    setDownloadingAttachmentId(attachment.id);
    try {
      const res = await fetch(`/api/attachments/${attachment.id}`);
      if (!res.ok) {
        const data: { error?: string } = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Не удалось скачать вложение (${res.status})`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.filename || 'attachment';
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Даём браузеру время начать скачивание перед освобождением blob-URL
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      // Байты уже сохранены на сервере — обновляем признак кеша без перезагрузки
      if (selectedId) {
        setBodies((prev) => {
          const current = prev[selectedId];
          if (!current) return prev;
          return {
            ...prev,
            [selectedId]: {
              ...current,
              attachments: current.attachments.map((item) =>
                item.id === attachment.id ? { ...item, isCached: true } : item
              ),
            },
          };
        });
      }
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : 'Не удалось скачать вложение'
      );
    } finally {
      setDownloadingAttachmentId(null);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      if (!res.ok) throw new Error('Ошибка синхронизации');
      await loadWorkspace();
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка синхронизации');
    } finally {
      setSyncing(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromAccountId) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: fromAccountId, to, subject, text: bodyText }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'Ошибка отправки письма');
      }
      setComposerOpen(false);
      setTo('');
      setSubject('');
      setBodyText('');
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка отправки письма');
    } finally {
      setSending(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setAccounts([]);
    setFolders([]);
    setMessages([]);
  };

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-500">
        Загрузка...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onSuccess={(u) => setUser(u)} />;
  }

  const selected = messages.find((m) => m.id === selectedId) ?? null;
  const body = selectedId ? bodies[selectedId] : undefined;
  const imagesAllowed = selectedId ? Boolean(unblockedIds[selectedId]) : false;
  const accountMap = new Map(accounts.map((a) => [a.id, a.emailAddress]));

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Верхняя панель */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-zinc-800 px-4">
        <div className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Mail className="h-5 w-5 text-indigo-400" />
          <span>OpenedMail</span>
        </div>

        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск по всем ящикам..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pr-3 pl-9 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleSync()}
            disabled={syncing}
            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Синхронизация...' : 'Обновить'}</span>
          </button>

          <button
            onClick={() => void handleLogout()}
            title={`Выйти (${user.email})`}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {error && (
        <div className="border-b border-red-900/50 bg-red-950/50 px-4 py-2.5 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Боковая панель аккаунтов и папок */}
        <nav className="w-60 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950 p-3">
          <button
            onClick={() => setComposerOpen(true)}
            disabled={accounts.length === 0}
            className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <PenSquare className="h-4 w-4" />
            <span>Написать</span>
          </button>

          {/* Единый входящий */}
          <button
            onClick={() => {
              setSearchQuery('');
              setUnifiedMode(true);
              setSelectedFolderId(null);
            }}
            className={`mb-4 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${
              unifiedMode && !searchQuery.trim()
                ? 'bg-zinc-800 font-medium text-white'
                : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
            }`}
          >
            <Layers className="h-4 w-4 shrink-0 text-indigo-400" />
            <span>Единый входящий</span>
          </button>

          {/* Список подключённых ящиков */}
          <div className="space-y-4">
            {accounts.map((acc) => {
              const accFolders = folders.filter((f) => f.accountId === acc.id);
              return (
                <div key={acc.id}>
                  <div className="mb-1 truncate px-2 text-xs font-semibold tracking-wider text-zinc-500 uppercase">
                    {acc.emailAddress}
                  </div>
                  <ul className="space-y-0.5">
                    {accFolders.map((folder) => {
                      const active =
                        !unifiedMode &&
                        !searchQuery.trim() &&
                        folder.id === selectedFolderId;
                      const isInbox = folder.path.toUpperCase() === 'INBOX';
                      const isSent = folder.specialUse === '\\Sent';

                      return (
                        <li key={folder.id}>
                          <button
                            onClick={() => {
                              setSearchQuery('');
                              setUnifiedMode(false);
                              setSelectedFolderId(folder.id);
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-sm transition ${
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
                </div>
              );
            })}
          </div>

          <button
            onClick={() => setAddAccountOpen(true)}
            className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-zinc-800 px-3 py-2 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Добавить ящик</span>
          </button>
        </nav>

        {/* Список писем */}
        <aside className="w-96 shrink-0 overflow-y-auto border-r border-zinc-800 bg-zinc-950">
          {accounts.length === 0 ? (
            <div className="p-6 text-center text-sm text-zinc-500">
              <p className="mb-3">У вас пока нет подключённых почтовых ящиков.</p>
              <button
                onClick={() => setAddAccountOpen(true)}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Подключить первый ящик
              </button>
            </div>
          ) : loading && messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Загрузка писем...</div>
          ) : messages.length === 0 ? (
            <div className="p-6 text-sm text-zinc-500">Писем не найдено</div>
          ) : (
            <ul className="divide-y divide-zinc-800/70">
              {messages.map((msg) => {
                const isSelected = msg.id === selectedId;
                const isUnread = !msg.flags.includes('\\Seen');

                return (
                  <li key={msg.id}>
                    <button
                      onClick={() => void handleSelectMessage(msg)}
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
                        {isUnread && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-500" />
                        )}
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

                      {unifiedMode && accounts.length > 1 && (
                        <div className="mt-1 text-[11px] text-indigo-400/80">
                          {accountMap.get(msg.accountId)}
                        </div>
                      )}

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
          {accounts.length > 0 && (
            <div ref={sentinelRef} className="space-y-3 px-4 py-4">
              {hasMore && (
                <div className="text-center text-xs text-zinc-500">
                  {loadingMore ? 'Загрузка...' : ''}
                </div>
              )}
              {!hasMore && messages.length > 0 && (
                <button
                  onClick={() => void loadOlderHistory()}
                  disabled={loadingOlder}
                  className="w-full rounded-lg border border-dashed border-zinc-800 px-3 py-2 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-50"
                >
                  {loadingOlder
                    ? 'Скачиваем историю с сервера...'
                    : 'Загрузить более старые письма с сервера'}
                </button>
              )}
            </div>
          )}
        </aside>

        {/* Просмотр письма */}
        <main ref={readingPaneRef} className="min-w-0 flex-1 overflow-y-auto bg-zinc-900/30 p-6">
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

              {body?.hasBlockedImages && !imagesAllowed && (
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

              {!body ? (
                <div className="p-6 text-sm text-zinc-500">
                  {bodyLoading ? 'Загрузка письма...' : 'Не удалось загрузить письмо'}
                </div>
              ) : (
                <>
                  {body.safeHtml ? (
                    <SafeEmailFrame html={body.safeHtml} showImages={imagesAllowed} />
                  ) : (
                    <pre className="whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-900 p-4 font-sans text-sm text-zinc-200">
                      {body.text ?? '(Пустое письмо)'}
                    </pre>
                  )}

                  {body.attachments.length > 0 && (
                    <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
                      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-zinc-200">
                        <Paperclip className="h-4 w-4 text-zinc-400" />
                        <span>Вложения ({body.attachments.length})</span>
                      </h2>
                      {attachmentError && (
                        <div className="mb-3 rounded-md border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                          {attachmentError}
                        </div>
                      )}
                      <ul className="space-y-2">
                        {body.attachments.map((attachment) => (
                          <li
                            key={attachment.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-sm text-zinc-200">
                                {attachment.filename || 'Без имени'}
                              </div>
                              <div className="text-xs text-zinc-500">
                                {formatFileSize(attachment.size)}
                              </div>
                            </div>
                            {attachment.canDownload ? (
                              <button
                                type="button"
                                onClick={() => void handleDownloadAttachment(attachment)}
                                disabled={downloadingAttachmentId === attachment.id}
                                title={
                                  attachment.isCached
                                    ? undefined
                                    : 'Будет загружено с почтового сервера'
                                }
                                className="flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 transition hover:bg-zinc-700 disabled:cursor-wait disabled:opacity-60"
                              >
                                {downloadingAttachmentId === attachment.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Download className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {downloadingAttachmentId === attachment.id
                                    ? 'Загрузка...'
                                    : 'Скачать'}
                                </span>
                              </button>
                            ) : (
                              <span
                                className="shrink-0 text-xs text-zinc-500"
                                title="Вложение слишком большое для скачивания"
                              >
                                Слишком большое
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Модальное окно подключения ящика */}
      {addAccountOpen && (
        <AddAccountModal
          onClose={() => setAddAccountOpen(false)}
          onAdded={() => {
            void loadWorkspace();
            void loadMessages();
          }}
        />
      )}

      {/* Модальное окно отправки письма */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={(e) => void handleSend(e)}
            className="w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-semibold text-white">Новое письмо</h2>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4">
              {accounts.length > 1 && (
                <select
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      От: {acc.emailAddress}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="email"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="Кому (email)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Тема"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <textarea
                required
                rows={8}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder="Текст сообщения..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-800 px-4 py-3">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-lg border border-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={sending}
                className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sending ? 'Отправка...' : 'Отправить'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}