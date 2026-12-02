import cookie from '@fastify/cookie';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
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
import { folders, mailAccounts, messages, sessions, users } from './db/schema.js';
import { markMessageAsRead, sendEmail } from './mail/actions.js';
import { createImapClient } from './mail/imap.js';
import { encryptSecret } from './security/crypto.js';
import { assertSafeMailHost } from './security/ssrf.js';
import { syncAccount } from './sync/engine.js';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';

const app = Fastify({ logger: true });
await app.register(cookie);

const authSchema = z.object({
  email: z.string().email('Некорректный email'),
  password: z.string().min(6, 'Пароль должен быть не короче 6 символов'),
});

const addAccountSchema = z.object({
  emailAddress: z.string().email('Некорректный email ящика'),
  displayName: z.string().max(100).optional(),
  imapHost: z.string().min(3),
  imapPort: z.number().int().min(1).max(65535).default(993),
  smtpHost: z.string().min(3),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  password: z.string().min(1, 'Введите пароль приложения'),
});

const sendMailSchema = z.object({
  accountId: z.string().uuid(),
  to: z.string().email('Некорректный email получателя'),
  subject: z.string().max(500).default(''),
  text: z.string().min(1, 'Текст письма не может быть пустым'),
});

async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    reply.code(401).send({ error: 'Требуется авторизация' });
    return null;
  }
  return user;
}

app.get('/health', async () => ({ status: 'ok' }));

// --- Авторизация ---
app.get('/api/auth/me', async (request) => {
  const user = await getAuthenticatedUser(request);
  return user ? { id: user.id, email: user.email } : null;
});

app.post('/api/auth/register', async (request, reply) => {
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
});

app.post('/api/auth/login', async (request, reply) => {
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
});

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
    imapHost: a.imapHost,
    smtpHost: a.smtpHost,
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
    const probe = createImapClient({
      host: data.imapHost,
      port: data.imapPort,
      secure: data.imapPort === 993,
      auth: { user: data.emailAddress, pass: cleanPassword },
    });
    await probe.connect();
    await probe.logout();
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
    return reply.code(500).send({
      error: err instanceof Error ? err.message : 'Ошибка при сохранении или синхронизации ящика',
    });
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

app.get<{ Querystring: { folderId?: string; accountId?: string; unified?: string; q?: string } }>(
  '/api/messages',
  async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const accounts = await db.query.mailAccounts.findMany({
      where: eq(mailAccounts.userId, user.id),
    });
    if (accounts.length === 0) return [];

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
      if (inboxIds.length === 0) return [];
      conditions.push(inArray(messages.folderId, inboxIds));
    } else if (request.query.folderId) {
      conditions.push(eq(messages.folderId, request.query.folderId));
    } else {
      return [];
    }

    const list = await db.query.messages.findMany({
      where: and(...conditions),
      orderBy: [desc(messages.sentAt), desc(messages.uid)],
      limit: 50,
    });

    return list.map((m) => ({
      id: m.id,
      accountId: m.accountId,
      uid: m.uid,
      flags: m.flags,
      subject: m.subject,
      from: m.fromAddresses,
      to: m.toAddresses,
      date: m.sentAt,
      snippet: m.snippet,
      text: m.textBody,
      safeHtml: m.safeHtml,
      hasBlockedImages: m.hasBlockedImages,
      hasAttachments: m.hasAttachments,
    }));
  }
);

app.post<{ Params: { id: string } }>(
  '/api/messages/:id/read',
  async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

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

  const result = await sendEmail(parsed.data);
  return result;
});

app.post('/api/sync', async (request, reply) => {
  const user = await requireUser(request, reply);
  if (!user) return;

  const accounts = await db.query.mailAccounts.findMany({
    where: eq(mailAccounts.userId, user.id),
  });

  let syncedMessages = 0;
  for (const acc of accounts) {
    const res = await syncAccount(acc.id);
    syncedMessages += res.syncedMessages;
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