import { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  Archive,
  ArrowLeft,
  Download,
  FileText,
  Folder,
  Image as ImageIcon,
  Inbox,
  Layers,
  Loader2,
  LogOut,
  Mail,
  Menu,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Trash2,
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

function formatListDate(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatFullDate(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function getFolderLabel(folder: MailFolder): string {
  if (folder.path.toUpperCase() === 'INBOX') return 'Входящие';
  if (folder.specialUse === '\\Sent') return 'Отправленные';
  if (folder.specialUse === '\\Drafts') return 'Черновики';
  if (folder.specialUse === '\\Trash') return 'Корзина';
  if (folder.specialUse === '\\Junk') return 'Спам';
  return folder.name;
}

function FolderIcon({ folder, className = 'h-[18px] w-[18px]' }: { folder: MailFolder; className?: string }) {
  const special = folder.specialUse;
  if (folder.path.toUpperCase() === 'INBOX') return <Inbox className={className} />;
  if (special === '\\Sent') return <Send className={className} />;
  if (special === '\\Drafts') return <FileText className={className} />;
  if (special === '\\Trash') return <Trash2 className={className} />;
  if (special === '\\Junk') return <AlertOctagon className={className} />;
  if (special === '\\Archive') return <Archive className={className} />;
  return <Folder className={className} />;
}

function AttachmentIcon({ contentType }: { contentType: string }) {
  const className = 'h-5 w-5';
  if (contentType.startsWith('image/')) return <ImageIcon className={className} />;
  if (contentType === 'application/pdf') return <FileText className={className} />;
  return <Paperclip className={className} />;
}

const AVATAR_COLORS = [
  '#1a73e8',
  '#188038',
  '#d93025',
  '#e37400',
  '#9334e6',
  '#0b8043',
  '#c5221f',
  '#1967d2',
];

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

function Avatar({ label, small = false }: { label: string; small?: boolean }) {
  const initial = Array.from(label.trim())[0]?.toUpperCase() ?? '?';
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-medium text-white ${
        small ? 'h-8 w-8 text-xs' : 'h-10 w-10 text-sm'
      }`}
      style={{ backgroundColor: avatarColor(label) }}
    >
      {initial}
    </span>
  );
}

function buildReplySubject(subject: string): string {
  if (!subject.trim()) return 'Re:';
  return /^re:/i.test(subject.trim()) ? subject : `Re: ${subject}`;
}

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
}

export function App() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [unifiedMode, setUnifiedMode] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);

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
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Модалки
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerReply, setComposerReply] = useState(false);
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
      const list = Array.isArray(accData) ? accData : [];
      setAccounts(list);
      if (list.length > 0) {
        setFromAccountId((current) => current || list[0]!.id);
      }
    }
    if (fldRes.ok) {
      const fldData: MailFolder[] = await fldRes.json();
      setFolders(Array.isArray(fldData) ? fldData : []);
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
      const list = Array.isArray(data.messages) ? data.messages : [];
      setMessages(list);
      setHasMore(data.hasMore ?? false);
      listedOnceRef.current = true;
      const stillPresent =
        keepSelection && list.some((m) => m.id === selectedId)
          ? selectedId
          : null;
      // На узких экранах не открываем письмо автоматически: сначала показываем список
      setSelectedId(stillPresent ?? (isDesktopViewport() ? list[0]?.id ?? null : null));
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
      const list = Array.isArray(data.messages) ? data.messages : [];
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...list.filter((m) => !seen.has(m.id))];
      });
      setHasMore(data.hasMore ?? false);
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

  // Если выбранное письмо пропало из текущего списка (смена ящика, папки,
  // поиска), на десктопе сразу открываем первое письмо — панель не пустует.
  useEffect(() => {
    if (!user || !isDesktopViewport()) return;
    if (selectedId && messages.some((message) => message.id === selectedId)) return;
    if (messages.length > 0) {
      setSelectedId(messages[0]!.id);
    } else if (selectedId) {
      setSelectedId(null);
    }
  }, [messages, selectedId, user]);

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

  // Быстрый поиск: Ctrl/Cmd+K или «/» — как в Gmail
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable === true;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === '/' && !typing && !composerOpen) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (event.key === 'Escape') {
        // Сначала закрываем верхний слой интерфейса, и только потом
        // трогаем поиск/выбранное письмо.
        if (composerOpen) {
          setComposerOpen(false);
          return;
        }
        if (addAccountOpen) {
          setAddAccountOpen(false);
          return;
        }
        if (navOpen) {
          setNavOpen(false);
          return;
        }
        if (document.activeElement === searchInputRef.current) {
          if (searchQuery) {
            setSearchQuery('');
          } else {
            searchInputRef.current?.blur();
          }
          return;
        }
        // На телефоне Escape закрывает письмо и возвращает к списку.
        // На десктопе открытое письмо не сбрасываем.
        if (selectedId && !isDesktopViewport()) {
          setSelectedId(null);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [addAccountOpen, composerOpen, navOpen, searchQuery, selectedId]);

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

  const openComposer = () => {
    setComposerReply(false);
    setTo('');
    setSubject('');
    setBodyText('');
    setFromAccountId((current) => current || accounts[0]?.id || '');
    setComposerOpen(true);
  };

  const openReply = (msg: MailMessage) => {
    setComposerReply(true);
    setFromAccountId(msg.accountId);
    setTo(msg.from[0]?.address ?? '');
    setSubject(buildReplySubject(msg.subject || ''));
    setBodyText('');
    setComposerOpen(true);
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
      setComposerReply(false);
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
    setNavOpen(false);
    setComposerOpen(false);
  };

  if (!authChecked) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-surface text-sm text-muted">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand shadow-lg shadow-brand/25">
          <Mail className="h-6 w-6 text-white" />
        </span>
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Загрузка почты...
        </span>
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
  const selectedFolder = folders.find((f) => f.id === selectedFolderId) ?? null;
  const listTitle = searchQuery.trim()
    ? 'Поиск'
    : unifiedMode
      ? 'Единый входящий'
      : selectedFolder
        ? getFolderLabel(selectedFolder)
        : 'Почта';
  const countLabel = `${messages.length} ${plural(messages.length, 'письмо', 'письма', 'писем')}`;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-surface text-zinc-100">
      {/* Верхняя панель */}
      <header className="z-20 flex h-16 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 sm:gap-4 sm:px-4">
        <button
          type="button"
          onClick={() => setNavOpen(true)}
          className="rounded-full p-2 text-zinc-300 transition hover:bg-raised lg:hidden"
          aria-label="Открыть меню"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex shrink-0 items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand shadow-lg shadow-brand/25">
            <Mail className="h-5 w-5 text-white" />
          </span>
          <span className="hidden text-lg font-medium tracking-tight text-zinc-100 sm:block">
            OpenedMail
          </span>
        </div>

        <div className="mx-auto min-w-0 w-full max-w-2xl">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск в почте"
              className="h-11 w-full rounded-full border border-transparent bg-raised pr-20 pl-11 text-sm text-zinc-100 placeholder:text-muted/80 transition focus:border-brand-soft/30 focus:bg-panel focus:ring-2 focus:ring-brand/25 focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-muted transition hover:bg-hover hover:text-zinc-100"
                aria-label="Очистить поиск"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-4 hidden -translate-y-1/2 rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] text-muted sm:block">
                Ctrl K
              </kbd>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            className="ml-1 hidden items-center gap-2 rounded-full bg-raised py-1 pr-3 pl-1 sm:flex"
            title={user.email}
          >
            <Avatar label={user.email} small />
            <span className="hidden max-w-[140px] truncate text-xs text-muted xl:block">
              {user.email}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            title={`Выйти (${user.email})`}
            className="rounded-full p-2 text-muted transition hover:bg-raised hover:text-zinc-100"
          >
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      {error && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded-full p-1 transition hover:bg-red-500/15"
            aria-label="Закрыть сообщение об ошибке"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {navOpen && (
          <button
            type="button"
            aria-label="Закрыть меню"
            onClick={() => setNavOpen(false)}
            className="absolute inset-0 z-30 bg-black/60 lg:hidden"
          />
        )}

        {/* Боковая панель аккаунтов и папок */}
        <nav
          className={`absolute inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col overflow-y-auto border-r border-line bg-panel p-3 transition-transform duration-200 lg:static lg:translate-x-0 ${
            navOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <button
            onClick={() => {
              setNavOpen(false);
              openComposer();
            }}
            disabled={accounts.length === 0}
            className="mb-5 flex w-full items-center gap-3 rounded-2xl bg-brand px-5 py-3.5 text-sm font-medium text-white shadow-lg shadow-brand/20 transition hover:bg-brand-hover disabled:opacity-50"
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
              setNavOpen(false);
            }}
            className={`mb-4 flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-left text-[13px] transition ${
              unifiedMode && !searchQuery.trim()
                ? 'bg-brand/15 font-medium text-brand-soft'
                : 'text-zinc-300 hover:bg-raised'
            }`}
          >
            <Layers className="h-[18px] w-[18px] shrink-0" />
            <span className="truncate">Единый входящий</span>
          </button>

          {/* Список подключённых ящиков */}
          <div className="space-y-4">
            {accounts.map((acc) => {
              const accFolders = folders.filter((f) => f.accountId === acc.id);
              const inbox = accFolders.find((f) => f.path.toUpperCase() === 'INBOX');
              const accountActive =
                !unifiedMode &&
                !searchQuery.trim() &&
                accFolders.some((f) => f.id === selectedFolderId);
              return (
                <div key={acc.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!inbox) return;
                      setSearchQuery('');
                      setUnifiedMode(false);
                      setSelectedFolderId(inbox.id);
                      setNavOpen(false);
                    }}
                    title="Открыть входящие этого ящика"
                    className={`mb-1.5 flex w-full items-center gap-2 rounded-full px-3 py-1 text-left transition hover:bg-raised ${
                      accountActive ? 'text-brand-soft' : 'text-muted'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-soft/80" />
                    <span className="truncate text-[11px] font-medium tracking-wide uppercase">
                      {acc.emailAddress}
                    </span>
                  </button>
                  <ul className="space-y-0.5">
                    {accFolders.map((folder) => {
                      const active =
                        !unifiedMode &&
                        !searchQuery.trim() &&
                        folder.id === selectedFolderId;

                      return (
                        <li key={folder.id}>
                          <button
                            onClick={() => {
                              setSearchQuery('');
                              setUnifiedMode(false);
                              setSelectedFolderId(folder.id);
                              setNavOpen(false);
                            }}
                            className={`flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-left text-[13px] transition ${
                              active
                                ? 'bg-brand/15 font-medium text-brand-soft'
                                : 'text-zinc-300 hover:bg-raised'
                            }`}
                          >
                            <FolderIcon
                              folder={folder}
                              className={`h-[18px] w-[18px] shrink-0 ${
                                active ? 'text-brand-soft' : 'text-muted'
                              }`}
                            />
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
            onClick={() => {
              setNavOpen(false);
              setAddAccountOpen(true);
            }}
            className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-line px-3 py-2 text-xs text-muted transition hover:border-muted/50 hover:text-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Добавить ящик</span>
          </button>

          <div className="mt-auto flex items-center justify-between gap-2 px-3 pt-6 text-[11px] text-muted/70">
            <span>Быстрый поиск</span>
            <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 text-[10px]">
              Ctrl K
            </kbd>
          </div>
        </nav>

        {/* Список писем */}
        <aside className="flex w-full shrink-0 flex-col border-r border-line bg-surface sm:w-[360px] xl:w-[420px]">
          <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-medium text-zinc-100">{listTitle}</h1>
              {messages.length > 0 && (
                <p className="truncate text-[11px] text-muted">{countLabel}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              title="Синхронизировать почту"
              className="rounded-full p-2 text-muted transition hover:bg-raised hover:text-zinc-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-[18px] w-[18px] ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {loading && messages.length > 0 && (
            <div className="h-0.5 shrink-0 animate-pulse bg-brand" />
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {accounts.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-panel">
                  <Mail className="h-7 w-7 text-muted" />
                </div>
                <p className="text-sm text-zinc-300">Пока нет подключённых ящиков</p>
                <button
                  onClick={() => setAddAccountOpen(true)}
                  className="rounded-full bg-brand px-4 py-2 text-xs font-medium text-white transition hover:bg-brand-hover"
                >
                  Подключить первый ящик
                </button>
              </div>
            ) : loading && messages.length === 0 ? (
              <div>
                {Array.from({ length: 7 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex animate-pulse gap-3 border-b border-line/60 px-4 py-3"
                  >
                    <div className="h-10 w-10 shrink-0 rounded-full bg-raised" />
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-3 w-1/3 rounded bg-raised" />
                      <div className="h-3 w-4/5 rounded bg-raised" />
                    </div>
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-panel">
                  <Inbox className="h-7 w-7 text-muted" />
                </div>
                <p className="text-sm text-zinc-300">
                  {searchQuery.trim() ? 'Ничего не найдено' : 'Писем нет'}
                </p>
                <p className="text-xs text-muted">
                  {searchQuery.trim()
                    ? 'Попробуйте изменить запрос'
                    : 'Новые письма появятся здесь после синхронизации'}
                </p>
              </div>
            ) : (
              <ul>
                {messages.map((msg) => {
                  const isSelected = msg.id === selectedId;
                  const isUnread = !msg.flags.includes('\\Seen');

                  return (
                    <li key={msg.id}>
                      <button
                        onClick={() => void handleSelectMessage(msg)}
                        className={`group relative flex w-full gap-3 border-b border-line/60 px-4 py-3 text-left transition ${
                          isSelected ? 'bg-brand/10' : 'hover:bg-raised/70'
                        }`}
                      >
                        {isSelected && (
                          <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-brand-soft" />
                        )}
                        <Avatar label={formatSender(msg.from)} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <span
                              className={`flex min-w-0 items-center gap-1.5 truncate text-[13px] ${
                                isUnread
                                  ? 'font-semibold text-zinc-50'
                                  : 'font-medium text-zinc-300'
                              }`}
                            >
                              {isUnread && (
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-soft" />
                              )}
                              <span className="truncate">{formatSender(msg.from)}</span>
                            </span>
                            <span className="shrink-0 text-[11px] text-muted">
                              {formatListDate(msg.date)}
                            </span>
                          </div>

                          <div
                            className={`mt-0.5 flex items-center gap-1.5 truncate text-[13px] ${
                              isUnread ? 'text-zinc-100' : 'text-zinc-300'
                            }`}
                          >
                            <span className="truncate">
                              {msg.subject || '(Без темы)'}
                              {msg.snippet && (
                                <span className="font-normal text-muted">
                                  {' '}
                                  — {msg.snippet}
                                </span>
                              )}
                            </span>
                            {msg.hasAttachments && (
                              <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted" />
                            )}
                          </div>

                          {unifiedMode && accounts.length > 1 && (
                            <div className="mt-1 truncate text-[11px] text-brand-soft/80">
                              {accountMap.get(msg.accountId)}
                            </div>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {accounts.length > 0 && (
              <div ref={sentinelRef} className="space-y-3 px-4 py-4">
                {hasMore && (
                  <div className="flex items-center justify-center py-1 text-xs text-muted">
                    {loadingMore ? (
                      <span className="flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Загрузка...
                      </span>
                    ) : null}
                  </div>
                )}
                {!hasMore && messages.length > 0 && (
                  <button
                    onClick={() => void loadOlderHistory()}
                    disabled={loadingOlder}
                    className="w-full rounded-full border border-dashed border-line px-3 py-2 text-xs text-muted transition hover:border-muted/50 hover:text-zinc-200 disabled:opacity-50"
                  >
                    {loadingOlder
                      ? 'Скачиваем историю с сервера...'
                      : 'Загрузить более старые письма'}
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Просмотр письма */}
        <main
          ref={readingPaneRef}
          className={`min-w-0 flex-1 overflow-y-auto bg-surface ${
            selected ? 'absolute inset-0 z-10 md:static md:z-auto' : 'hidden md:block'
          }`}
        >
          {!selected ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-panel">
                <Mail className="h-8 w-8 text-muted" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-200">Выберите письмо</p>
                <p className="mt-1 text-xs text-muted">
                  Откройте письмо из списка, чтобы прочитать его здесь
                </p>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl px-5 py-6 sm:px-8">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="mb-4 flex items-center gap-1.5 rounded-full px-2 py-1 text-sm text-muted transition hover:bg-raised hover:text-zinc-100 md:hidden"
              >
                <ArrowLeft className="h-4 w-4" />
                К списку
              </button>

              <div className="flex items-start justify-between gap-4 border-b border-line pb-5">
                <div className="min-w-0">
                  <h2 className="text-xl font-medium break-words text-zinc-50 sm:text-2xl">
                    {selected.subject || '(Без темы)'}
                  </h2>

                  <div className="mt-4 flex items-start gap-3">
                    <Avatar label={formatSender(selected.from)} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-medium text-zinc-100">
                          {formatSender(selected.from)}
                        </span>
                        {selected.from[0]?.address && (
                          <span className="text-xs text-muted">
                            &lt;{selected.from[0].address}&gt;
                          </span>
                        )}
                      </div>
                      {(selected.to ?? []).length > 0 && (
                        <div className="mt-0.5 truncate text-xs text-muted">
                          Кому: {(selected.to ?? []).map((address) => address.address).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  <span className="text-xs whitespace-nowrap text-muted">
                    {formatFullDate(selected.date)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openReply(selected)}
                    title="Ответить"
                    className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-raised hover:text-zinc-100"
                  >
                    <Reply className="h-4 w-4" />
                    <span className="hidden sm:inline">Ответить</span>
                  </button>
                </div>
              </div>

              <div className="mt-5 space-y-4">
                {body?.hasBlockedImages && !imagesAllowed && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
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
                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Показать картинки</span>
                    </button>
                  </div>
                )}

                {!body ? (
                  <div className="flex items-center gap-2 rounded-xl border border-line bg-panel px-5 py-10 text-sm text-muted">
                    {bodyLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Загрузка письма...
                      </>
                    ) : (
                      'Не удалось загрузить письмо'
                    )}
                  </div>
                ) : (
                  <>
                    {body.safeHtml ? (
                      <div className="overflow-hidden rounded-xl border border-line bg-white shadow-sm">
                        <SafeEmailFrame html={body.safeHtml} showImages={imagesAllowed} />
                      </div>
                    ) : (
                      <pre className="rounded-xl border border-line bg-panel p-5 font-sans text-sm leading-relaxed whitespace-pre-wrap text-zinc-200">
                        {body.text ?? '(Пустое письмо)'}
                      </pre>
                    )}

                    {body.attachments.length > 0 && (
                      <section className="pt-2">
                        <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-zinc-200">
                          <Paperclip className="h-4 w-4 text-muted" />
                          <span>
                            Вложения ({body.attachments.length})
                          </span>
                        </h3>
                        {attachmentError && (
                          <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                            {attachmentError}
                          </div>
                        )}
                        <ul className="grid gap-2 sm:grid-cols-2">
                          {body.attachments.map((attachment) => (
                            <li
                              key={attachment.id}
                              className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3"
                            >
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-raised text-brand-soft">
                                <AttachmentIcon contentType={attachment.contentType} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm text-zinc-200">
                                  {attachment.filename || 'Без имени'}
                                </div>
                                <div className="text-xs text-muted">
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
                                      ? 'Скачать'
                                      : 'Будет загружено с почтового сервера'
                                  }
                                  className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-raised px-2.5 py-1.5 text-xs text-zinc-200 transition hover:bg-hover disabled:cursor-wait disabled:opacity-60"
                                >
                                  {downloadingAttachmentId === attachment.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Download className="h-3.5 w-3.5" />
                                  )}
                                  <span className="hidden sm:inline">
                                    {downloadingAttachmentId === attachment.id
                                      ? 'Загрузка...'
                                      : 'Скачать'}
                                  </span>
                                </button>
                              ) : (
                                <span
                                  className="shrink-0 text-xs text-muted"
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

      {/* Окно написания письма в стиле Gmail */}
      {composerOpen && (
        <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-x-auto sm:right-6 sm:w-[540px]">
          <form
            onSubmit={(e) => void handleSend(e)}
            className="flex max-h-[85vh] flex-col overflow-hidden rounded-t-2xl border border-line bg-panel shadow-2xl shadow-black/50"
          >
            <div className="flex shrink-0 items-center justify-between rounded-t-2xl bg-raised px-4 py-2.5">
              <h2 className="text-sm font-medium text-zinc-100">
                {composerReply ? 'Ответ' : 'Новое письмо'}
              </h2>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="rounded-full p-1 text-muted transition hover:bg-hover hover:text-zinc-100"
                aria-label="Закрыть окно письма"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {accounts.length > 1 ? (
                <select
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(e.target.value)}
                  className="w-full border-b border-line bg-transparent px-4 py-2.5 text-sm text-zinc-200 focus:outline-none"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id} className="bg-panel">
                      От: {acc.emailAddress}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="truncate border-b border-line px-4 py-2.5 text-xs text-muted">
                  От: {accounts[0]?.emailAddress ?? '—'}
                </div>
              )}

              <input
                type="email"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="Кому"
                autoFocus={!composerReply}
                className="w-full border-b border-line bg-transparent px-4 py-2.5 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/40 focus:outline-none"
              />
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Тема"
                className="w-full border-b border-line bg-transparent px-4 py-2.5 text-sm text-zinc-100 placeholder:text-muted/70 focus:border-brand-soft/40 focus:outline-none"
              />
              <textarea
                required
                rows={10}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                autoFocus={composerReply}
                placeholder="Текст письма..."
                className="min-h-[180px] w-full resize-none bg-transparent px-4 py-3 text-sm leading-relaxed text-zinc-100 placeholder:text-muted/70 focus:outline-none"
              />
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-4 py-2.5">
              <span className="text-[11px] text-muted/70">Ctrl+Enter — отправить</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="rounded-full px-3 py-1.5 text-sm text-zinc-300 transition hover:bg-raised"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={sending}
                  className="flex items-center gap-2 rounded-full bg-brand px-4 py-1.5 text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>{sending ? 'Отправка...' : 'Отправить'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
