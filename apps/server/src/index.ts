import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import Fastify from 'fastify';
import { z } from 'zod';
import { ensureDefaultAccount } from './accounts/bootstrap.js';
import { db } from './db/index.js';
import { attachments, folders, mailAccounts, messages } from './db/schema.js';
import { markMessageAsRead, sendEmail } from './mail/actions.js';
import { syncAccount } from './sync/engine.js';

const app = Fastify({ logger: true });

const sendMailSchema = z.object({
  to: z.string().email('Некорректный email получателя'),
  subject: z.string().max(500).default(''),
  text: z.string().min(1, 'Текст письма не может быть пустым'),
});

app.get('/health', async () => ({ status: 'ok' }));

app.get('/api/folders', async (_request, reply) => {
  const account = await db.query.mailAccounts.findFirst();
  if (!account) {
    return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
  }

  return db.query.folders.findMany({
    where: eq(folders.accountId, account.id),
  });
});

app.get<{ Querystring: { folderId?: string; q?: string } }>(
  '/api/messages',
  async (request, reply) => {
    const account = await db.query.mailAccounts.findFirst();
    if (!account) {
      return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
    }

    const search = request.query.q?.trim();
    const conditions = [eq(messages.accountId, account.id)];

    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(messages.subject, pattern),
          ilike(messages.snippet, pattern),
          sql`${messages.fromAddresses}::text ILIKE ${pattern}`
        )!
      );
    } else {
      let folderId = request.query.folderId;
      if (!folderId) {
        const allFolders = await db.query.folders.findMany({
          where: eq(folders.accountId, account.id),
        });
        const inbox =
          allFolders.find((f) => f.path.toUpperCase() === 'INBOX') ?? allFolders[0];
        if (!inbox) return [];
        folderId = inbox.id;
      }
      conditions.push(eq(messages.folderId, folderId));
    }

    const list = await db.query.messages.findMany({
      where: and(...conditions),
      orderBy: [desc(messages.sentAt), desc(messages.uid)],
      limit: 50,
    });

    return list.map((m) => ({
      id: m.id,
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

app.get<{ Params: { id: string } }>(
  '/api/messages/:id/attachments',
  async (request) => {
    return db.query.attachments.findMany({
      where: eq(attachments.messageId, request.params.id),
    });
  }
);

app.post<{ Params: { id: string } }>(
  '/api/messages/:id/read',
  async (request, reply) => {
    try {
      const flags = await markMessageAsRead(request.params.id);
      return { flags };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Не удалось обновить статус',
      });
    }
  }
);

app.post('/api/messages/send', async (request, reply) => {
  const account = await db.query.mailAccounts.findFirst();
  if (!account) {
    return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
  }

  const parsed = sendMailSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: parsed.error.issues[0]?.message ?? 'Некорректные данные письма',
    });
  }

  try {
    const result = await sendEmail({
      accountId: account.id,
      ...parsed.data,
    });
    return result;
  } catch (err) {
    app.log.error(err);
    return reply.code(500).send({
      error: err instanceof Error ? err.message : 'Не удалось отправить письмо',
    });
  }
});

app.post('/api/sync', async (_request, reply) => {
  const account = await db.query.mailAccounts.findFirst();
  if (!account) {
    return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
  }

  return syncAccount(account.id);
});

const start = async () => {
  try {
    const accountId = await ensureDefaultAccount();
    if (accountId) {
      app.log.info('Запуск первичной синхронизации почтового ящика...');
      const res = await syncAccount(accountId);
      app.log.info(`Синхронизировано новых писем: ${res.syncedMessages}`);
    }

    await app.listen({ port: 3001, host: '127.0.0.1' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();