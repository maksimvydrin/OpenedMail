import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  createSession,
  getAuthenticatedUser,
  hashPassword,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from './auth/service.js';
import { db } from './db/index.js';
import {
  ATTACHMENT_CACHE_LIMIT,
  attachments,
  folders,
  mailAccounts,
  messages,
  sessions,
  users,
} from './db/schema.js';
import { markMessageAsRead, sendEmail } from './mail/actions.js';
import { AttachmentTooLargeError, loadAttachmentForUser } from './mail/attachments.js';
import { createSafeImapClient } from './mail/imap.js';
import { encryptSecret } from './security/crypto.js';
import { assertSafeMailHost } from './security/ssrf.js';
import { loadOlderMessages, syncAccount } from './sync/engine.js';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';

const isProduction = process.env.NODE_ENV === 'production';

const app = Fastify({
  logger: true,
  // Защита от DNS rebinding: dev-сервер Vite проксирует API с хоста 127.0.0.1
  trustProxy: false,
});
await app.register(cookie);
await app.register(rateLimit, {
  global: false,
  // По умолчанию считаем по IP клиента
  max: 20,
  timeWindow: '1 minute',
});

const authSchema = z.object({
  email: z.string().email('Некорректный email'),
  password: z.string().min(8, 'Пароль должен быть не короче 8 символов').max(200),
});

const addAccountSchema = z.object({
  emailAddress: z.string().email('Некорректный email ящика').max(320),
  displayName: z.string().max(100).optional(),
  imapHost: z.string().min(3).max(255),
  // Порт без шифрования превращает сервер в сканер сети — только IMAPS/SMTPS
  imapPort: z.literal(993, { errorMap: () => ({ message: 'IMAP поддерживается только через 993 (IMAPS)' }) }).default(993),
  smtpHost: z.string().min(3).max(255),
  smtpPort: z.literal(465, { errorMap: () => ({ message: 'SMTP поддерживается только через 465 (SMTPS)' }) }).default(465),
  password: z.string().min(1, 'Введите пароль приложения'),
});

const loadOlderSchema = z.object({
  folderId: z.string().uuid(),
  count: z.number().int().min(1).max(200).default(50),
});

const sendMailSchema = z.object({
  accountId: z.string().uuid(),
  to: z.string().email('Некорректный email получателя').max(320),
  subject: z.string().max(500).default(''),
  text: z.string().min(1, 'Текст письма не может быть пустым').max(500_000),
});

function buildAttachmentDisposition(filename: string | null): string {
  const rawName = (filename ?? 'attachment').replace(/[\r\n]/g, ' ').trim() || 'attachment';
  const name = Array.from(rawName).slice(0, 255).join('');
  const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\/]/g, '_');
  const encodedName = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
}

function safeContentType(value: string): string {
  const contentType = value.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim();
  return contentType.includes('/') ? contentType : 'application/octet-stream';
}

async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    reply.code(401).send({ error: 'Требуется авторизация' });
    return null;
  }
  return user;
}

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProduction) {
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return payload;
});

app.get('/health', async () => ({ status: 'ok' }));

// --- Авторизация ---
app.get('/api/auth/me', async (request) => {
  const user = await getAuthenticatedUser(request);
  return user ? { id: user.id, email: user.email } : null;
});

app.post(
  '/api/auth/register',
  { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } },
  async (request, reply) => {
  const parsed = authSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.issues[0]?.message });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) {
    return reply.code(409).send({ error: 'Пользователь с таким email уже существует' });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const [created] = await db.insert(users).values({ email, passwordHash }).returning();

  await createSession(created!.id, reply);
  return { id: created!.id, email: created!.email };
  }
);

app.post(
  '/api/auth/login',
  {
    config: {
      // Сбрасываем счётчик только при успешном входе, иначе перебор пароля
      rateLimit: { max: 10, timeWindow: '1 minute', skipSuccessfulRequests: true },
    },
  },
  async (request, reply) => {
  const parsed = authSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.issues[0]?.message });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return reply.code(401).send({ error: 'Неверный email или пароль' });
  }

  await createSession(user.id, reply);
  return { id: user.id, email: user.email };
  }
);

app.post('/api/auth/logout', async (request, reply) => {
  const sid = request.cookies?.[SESSION_COOKIE_NAME];
  if (sid) {
    await db.delete(sessions).where(eq(sessions.id, sid));
  }
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  return { ok: true };
});

// --- Почтовые аккаунты ---
app.get('/api/accounts', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const list = await db.query.mailAccounts.findMany({
    where: eq(mailAccounts.userId, user.id),
  });

  return list.map((a) => ({
    id: a.id,
    emailAddress: a.emailAddress,
    displayName: a.displayName,
  }));
});

app.post('/api/accounts', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const parsed = addAccountSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.issues[0]?.message });
  }

  const data = parsed.data;
  const cleanPassword = data.password.trim();

  try {
    await assertSafeMailHost(data.imapHost);
    await assertSafeMailHost(data.smtpHost);

    // Проверяем подключение по IMAP перед сохранением
    const probe = await createSafeImapClient({
      host: data.imapHost,
      port: data.imapPort,
      secure: data.imapPort === 993,
      auth: { user: data.emailAddress, pass: cleanPassword },
    });
    try {
      await probe.connect();
    } finally {
      await probe.logout().catch(() => {});
    }
  } catch (err: unknown) {
    const isAuthError =
      typeof err === 'object' &&
      err !== null &&
      'authenticationFailed' in err &&
      Boolean((err as { authenticationFailed?: boolean }).authenticationFailed);

    return reply.code(400).send({
      error: isAuthError
        ? 'Неверный логин или пароль приложения (или в настройках ящика отключён IMAP)'
        : err instanceof Error
          ? err.message
          : 'Не удалось подключиться к почтовому серверу',
    });
  }

  try {
    const [created] = await db
      .insert(mailAccounts)
      .values({
        userId: user.id,
        emailAddress: data.emailAddress,
        displayName: data.displayName || data.emailAddress,
        imapHost: data.imapHost,
        imapPort: data.imapPort,
        imapSecure: data.imapPort === 993,
        smtpHost: data.smtpHost,
        smtpPort: data.smtpPort,
        smtpSecure: data.smtpPort === 465,
        encryptedSecret: encryptSecret(cleanPassword),
      })
      .returning();

    await syncAccount(created!.id);

    return {
      id: created!.id,
      emailAddress: created!.emailAddress,
      displayName: created!.displayName,
    };
  } catch (err) {
    app.log.error(err);
    return reply.code(500).send({ error: 'Ошибка при сохранении или синхронизации ящика' });
  }
});

// --- Папки и письма (с изоляцией по пользователю) ---
app.get('/api/folders', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const accounts = await db.query.mailAccounts.findMany({
    where: eq(mailAccounts.userId, user.id),
  });
  if (accounts.length === 0) return [];

  return db.query.folders.findMany({
    where: inArray(folders.accountId, accounts.map((a) => a.id)),
  });
});

app.get<{
  Querystring: {
    folderId?: string;
    accountId?: string;
    unified?: string;
    q?: string;
    offset?: string;
  };
}>(
  '/api/messages',
  async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const accounts = await db.query.mailAccounts.findMany({
      where: eq(mailAccounts.userId, user.id),
    });
    if (accounts.length === 0) return { messages: [], hasMore: false };

    const userAccountIds = accounts.map((a) => a.id);
    const search = request.query.q?.trim();
    const conditions = [inArray(messages.accountId, userAccountIds)];

    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(messages.subject, pattern),
          ilike(messages.snippet, pattern),
          sql`${messages.fromAddresses}::text ILIKE ${pattern}`
        )!
      );
    } else if (request.query.unified === 'true') {
      const userFolders = await db.query.folders.findMany({
        where: inArray(folders.accountId, userAccountIds),
      });
      const inboxIds = userFolders
        .filter((f) => f.path.toUpperCase() === 'INBOX')
        .map((f) => f.id);
      if (inboxIds.length === 0) return { messages: [], hasMore: false };
      conditions.push(inArray(messages.folderId, inboxIds));
    } else if (request.query.folderId) {
      const folderId = request.query.folderId;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(folderId)) {
        return reply.code(400).send({ error: 'Некорректный идентификатор папки' });
      }
      const ownFolder = await db.query.folders.findFirst({
        where: and(eq(folders.id, folderId), inArray(folders.accountId, userAccountIds)),
      });
      if (!ownFolder) return reply.code(403).send({ error: 'Доступ запрещён' });
      conditions.push(eq(messages.folderId, folderId));
    } else {
      return { messages: [], hasMore: false };
    }

    const offset = Math.max(0, Number(request.query.offset) || 0);
    const limit = 50;

    // Тела писем в список не отдаём — они грузятся по /api/messages/:id
    const list = await db.query.messages.findMany({
      where: and(...conditions),
      orderBy: [desc(messages.sentAt), desc(messages.uid)],
      limit: limit + 1,
      offset,
    });

    const hasMore = list.length > limit;
    return {
      messages: list.slice(0, limit).map((m) => ({
        id: m.id,
        accountId: m.accountId,
        uid: m.uid,
        flags: m.flags,
        subject: m.subject,
        from: m.fromAddresses,
        to: m.toAddresses,
        date: m.sentAt,
        snippet: m.snippet,
        hasBlockedImages: m.hasBlockedImages,
        hasAttachments: m.hasAttachments,
      })),
      hasMore,
    };
  }
);

// Тело письма грузится по требованию — список отдаёт только метаданные
app.get<{ Params: { id: string } }>('/api/messages/:id', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  if (!z.string().uuid().safeParse(request.params.id).success) {
    return reply.code(400).send({ error: 'Некорректный идентификатор письма' });
  }

  const [msg] = await db
    .select({
      id: messages.id,
      text: messages.textBody,
      safeHtml: messages.safeHtml,
      hasBlockedImages: messages.hasBlockedImages,
    })
    .from(messages)
    .innerJoin(mailAccounts, eq(mailAccounts.id, messages.accountId))
    .where(and(eq(messages.id, request.params.id), eq(mailAccounts.userId, user.id)));

  if (!msg) return reply.code(404).send({ error: 'Письмо не найдено' });

  const attachmentList = await db
    .select({
      id: attachments.id,
      filename: attachments.filename,
      contentType: attachments.contentType,
      size: attachments.size,
      contentDisposition: attachments.contentDisposition,
      isCached: sql<boolean>`${attachments.data} is not null`,
    })
    .from(attachments)
    .where(eq(attachments.messageId, msg.id))
    .orderBy(asc(attachments.id));

  return {
    ...msg,
    attachments: attachmentList.map((attachment) => ({
      ...attachment,
      canDownload: attachment.isCached || attachment.size <= ATTACHMENT_CACHE_LIMIT,
    })),
  };
});

// Скачивание вложения с проверкой, что письмо принадлежит текущему пользователю
app.get<{ Params: { id: string } }>('/api/attachments/:id', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const parsedId = z.coerce.number().int().positive().safeParse(request.params.id);
  if (!parsedId.success) {
    return reply.code(400).send({ error: 'Некорректный идентификатор вложения' });
  }

  try {
    const attachment = await loadAttachmentForUser(parsedId.data, user.id);
    if (!attachment) return reply.code(404).send({ error: 'Вложение не найдено' });

    reply.header('Content-Type', safeContentType(attachment.contentType));
    reply.header('Content-Disposition', buildAttachmentDisposition(attachment.filename));
    reply.header('Content-Length', attachment.data.length);
    reply.header('Cache-Control', 'private, no-store');
    return reply.send(attachment.data);
  } catch (err) {
    if (err instanceof AttachmentTooLargeError) {
      return reply.code(413).send({ error: 'Вложение слишком большое для скачивания' });
    }
    app.log.error(err);
    return reply.code(502).send({ error: 'Не удалось загрузить вложение с почтового сервера' });
  }
});

// Догрузка более старой истории папки с IMAP в кеш
app.post<{ Body: { folderId?: string; count?: number } }>(
  '/api/folders/load-older',
  async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const parsed = loadOlderSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message });
    }

    const folder = await db.query.folders.findFirst({
      where: eq(folders.id, parsed.data.folderId),
      with: {},
    });
    if (!folder) return reply.code(404).send({ error: 'Папка не найдена' });

    const owner = await db.query.mailAccounts.findFirst({
      where: and(eq(mailAccounts.id, folder.accountId), eq(mailAccounts.userId, user.id)),
    });
    if (!owner) return reply.code(403).send({ error: 'Доступ запрещён' });

    try {
      return await loadOlderMessages(folder.accountId, folder.id, parsed.data.count);
    } catch (err) {
      app.log.error(err);
      return reply.code(502).send({ error: 'Не удалось загрузить историю' });
    }
  }
);

app.post<{ Params: { id: string } }>(
  '/api/messages/:id/read',
  async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    if (!z.string().uuid().safeParse(request.params.id).success) {
      return reply.code(400).send({ error: 'Некорректный идентификатор письма' });
    }
    const msg = await db.query.messages.findFirst({
      where: eq(messages.id, request.params.id),
    });
    if (!msg) return reply.code(404).send({ error: 'Письмо не найдено' });

    const ownerAccount = await db.query.mailAccounts.findFirst({
      where: and(eq(mailAccounts.id, msg.accountId), eq(mailAccounts.userId, user.id)),
    });
    if (!ownerAccount) return reply.code(403).send({ error: 'Доступ запрещён' });

    const flags = await markMessageAsRead(msg.id);
    return { flags };
  }
);

app.post('/api/messages/send', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const parsed = sendMailSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.issues[0]?.message });
  }

  const ownerAccount = await db.query.mailAccounts.findFirst({
    where: and(
      eq(mailAccounts.id, parsed.data.accountId),
      eq(mailAccounts.userId, user.id)
    ),
  });
  if (!ownerAccount) {
    return reply.code(403).send({ error: 'Аккаунт не принадлежит пользователю' });
  }

  try {
    return await sendEmail(parsed.data);
  } catch (err) {
    app.log.error(err);
    return reply.code(502).send({ error: 'Не удалось отправить письмо' });
  }
});

app.post('/api/sync', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const accounts = await db.query.mailAccounts.findMany({
    where: eq(mailAccounts.userId, user.id),
  });

  let syncedMessages = 0;
  for (const acc of accounts) {
    try {
      const res = await syncAccount(acc.id);
      syncedMessages += res.syncedMessages;
    } catch (err) {
      app.log.error({ err, accountId: acc.id }, 'sync failed');
    }
  }
  return { syncedMessages };
});
const __dirname = dirname(fileURLToPath(import.meta.url));
const webDistPath = resolve(__dirname, '../../web/dist');

if (existsSync(webDistPath)) {
  await app.register(fastifyStatic, {
    root: webDistPath,
    prefix: '/',
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'Маршрут не найден' });
    }
    return reply.sendFile('index.html');
  });
}

const start = async () => {
  try {
    await app.listen({
      port: Number(process.env.PORT) || 3001,
      host: process.env.HOST || '127.0.0.1',
    });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();