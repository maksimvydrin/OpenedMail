import { desc, eq } from 'drizzle-orm';
import Fastify from 'fastify';
import { ensureDefaultAccount } from './accounts/bootstrap.js';
import { db } from './db/index.js';
import { attachments, folders, mailAccounts, messages } from './db/schema.js';
import { syncAccount } from './sync/engine.js';

const app = Fastify({ logger: true });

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

app.get<{ Querystring: { folderId?: string } }>(
  '/api/messages',
  async (request, reply) => {
    const account = await db.query.mailAccounts.findFirst();
    if (!account) {
      return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
    }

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

    const list = await db.query.messages.findMany({
      where: eq(messages.folderId, folderId),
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

app.post('/api/sync', async (_request, reply) => {
  const account = await db.query.mailAccounts.findFirst();
  if (!account) {
    return reply.code(404).send({ error: 'Почтовый аккаунт не настроен' });
  }

  const result = await syncAccount(account.id);
  return result;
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