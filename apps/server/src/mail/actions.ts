import { assertSafeMailHost } from '../security/ssrf.js';
import { eq } from 'drizzle-orm';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { db } from '../db/index.js';
import { folders, mailAccounts, messages } from '../db/schema.js';
import { decryptSecret } from '../security/crypto.js';
import { syncAccount } from '../sync/engine.js';

export interface SendMailInput {
  accountId: string;
  to: string;
  subject: string;
  text: string;
}

export async function sendEmail(input: SendMailInput): Promise<{ messageId: string }> {
  const account = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.id, input.accountId),
  });

  if (!account) {
    throw new Error('Почтовый аккаунт не найден');
  }

  const password = decryptSecret(account.encryptedSecret);
  await assertSafeMailHost(account.smtpHost);
  const transporter = nodemailer.createTransport({
    host: account.smtpHost,
    port: account.smtpPort,
    secure: account.smtpSecure,
    auth: {
      user: account.emailAddress,
      pass: password,
    },
  });

  const info = await transporter.sendMail({
    from: account.displayName
      ? `"${account.displayName}" <${account.emailAddress}>`
      : account.emailAddress,
    to: input.to,
    subject: input.subject,
    text: input.text,
  });

  // Сразу подтягиваем отправленное письмо из папки Sent в локальную БД
  await syncAccount(account.id).catch(() => {});

  return { messageId: info.messageId };
}

export async function markMessageAsRead(messageId: string): Promise<string[]> {
  const msg = await db.query.messages.findFirst({
    where: eq(messages.id, messageId),
  });

  if (!msg) {
    throw new Error('Письмо не найдено');
  }

  if (msg.flags.includes('\\Seen')) {
    return msg.flags;
  }

  const nextFlags = [...msg.flags, '\\Seen'];

  await db
    .update(messages)
    .set({ flags: nextFlags })
    .where(eq(messages.id, msg.id));

  const account = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.id, msg.accountId),
  });
  const folder = await db.query.folders.findFirst({
    where: eq(folders.id, msg.folderId),
  });

  if (account && folder) {
    await assertSafeMailHost(account.imapHost);
    const password = decryptSecret(account.encryptedSecret);
    const client = new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: account.imapSecure,
      auth: { user: account.emailAddress, pass: password },
      logger: false,
    });

    try {
      await client.connect();
      const lock = await client.getMailboxLock(folder.path);
      try {
        await client.messageFlagsAdd({ uid: msg.uid }, ['\\Seen'], { uid: true });
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }

  return nextFlags;
}