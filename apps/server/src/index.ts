import Fastify from 'fastify';
import { fetchRecentEmails } from './imap.js';

const app = Fastify({ logger: true });

app.get('/health', async () => {
  return { status: 'ok' };
});

app.get('/api/inbox', async (_request, reply) => {
  const host = process.env.IMAP_HOST;
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;
  const port = Number(process.env.IMAP_PORT ?? 993);

  if (!host || !user || !pass) {
    return reply.code(500).send({
      error: 'Не заданы IMAP_HOST, IMAP_USER или IMAP_PASS в файле .env',
    });
  }

  const messages = await fetchRecentEmails(
    { host, port, secure: port === 993, user, pass },
    10
  );

  // Возвращаем метаданные, очищенный HTML и список вложений без сырых байтов
  return messages.map(({ uid, flags, email }) => ({
    uid,
    flags,
    subject: email.subject,
    from: email.from,
    to: email.to,
    date: email.date,
    text: email.text,
    safeHtml: email.safeHtml,
    hasBlockedImages: email.hasBlockedImages,
    attachments: email.attachments.map((att) => ({
      filename: att.filename,
      contentType: att.contentType,
      size: att.size,
      contentId: att.contentId,
    })),
  }));
});

const start = async () => {
  try {
    await app.listen({ port: 3001, host: '127.0.0.1' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();