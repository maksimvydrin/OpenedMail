import { assertSafeMailHost } from '../security/ssrf.js';
import { and, eq } from 'drizzle-orm';
import { ImapFlow } from 'imapflow';
import { parseMimeEmail } from '@openedmail/mime-pipeline';
import { db } from '../db/index.js';
import { attachments, folders, mailAccounts, messages } from '../db/schema.js';
import { decryptSecret } from '../security/crypto.js';

const INITIAL_SYNC_LIMIT = 30;

export async function syncAccount(accountId: string): Promise<{ syncedMessages: number }> {
  const account = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.id, accountId),
  });

  if (!account) {
    throw new Error('Почтовый аккаунт не найден');
  }

  const password = decryptSecret(account.encryptedSecret);
  await assertSafeMailHost(account.imapHost);
  const client = new ImapFlow({
    host: account.imapHost,
    port: account.imapPort,
    secure: account.imapSecure,
    auth: {
      user: account.emailAddress,
      pass: password,
    },
    logger: false,
  });

  await client.connect();
  let totalSynced = 0;

  try {
    // 1. Синхронизируем список папок ящика
    const remoteMailboxes = await client.list();

    for (const box of remoteMailboxes) {
      if (box.flags.has('\\Noselect')) continue;

      await db
        .insert(folders)
        .values({
          accountId: account.id,
          path: box.path,
          name: box.name,
          specialUse: box.specialUse ?? null,
        })
        .onConflictDoUpdate({
          target: [folders.accountId, folders.path],
          set: {
            name: box.name,
            specialUse: box.specialUse ?? null,
            updatedAt: new Date(),
          },
        });
    }

    // 2. Синхронизируем входящие (INBOX) и основные папки
    const accountFolders = await db.query.folders.findMany({
      where: eq(folders.accountId, account.id),
    });

    const targetFolders = accountFolders.filter(
      (f) => f.path.toUpperCase() === 'INBOX' || f.specialUse === '\\Sent'
    );

    for (const folder of targetFolders) {
      const synced = await syncFolder(client, account.id, folder);
      totalSynced += synced;
    }
  } finally {
    await client.logout();
  }

  return { syncedMessages: totalSynced };
}

async function syncFolder(
  client: ImapFlow,
  accountId: string,
  folder: typeof folders.$inferSelect
): Promise<number> {
  const lock = await client.getMailboxLock(folder.path);
  let count = 0;

  try {
    if (!client.mailbox || typeof client.mailbox === 'boolean') {
      return 0;
    }

    const remoteUidValidity = Number(client.mailbox.uidValidity);
    const totalExists = client.mailbox.exists;

    // Если сервер сбросил UIDVALIDITY, очищаем устаревший кэш папки
    let lastSyncedUid = folder.lastSyncedUid;
    if (folder.uidValidity !== null && folder.uidValidity !== remoteUidValidity) {
      await db.delete(messages).where(eq(messages.folderId, folder.id));
      lastSyncedUid = 0;
    }

    if (totalExists === 0) {
      await db
        .update(folders)
        .set({ uidValidity: remoteUidValidity, lastSyncedUid: 0, updatedAt: new Date() })
        .where(eq(folders.id, folder.id));
      return 0;
    }

    // При первой синхронизации берём последние INITIAL_SYNC_LIMIT писем,
    // при последующих — только письма с UID больше lastSyncedUid
    const isInitial = lastSyncedUid === 0;
    const range = isInitial
      ? `${Math.max(1, totalExists - INITIAL_SYNC_LIMIT + 1)}:*`
      : `${lastSyncedUid + 1}:*`;

    let maxUid = lastSyncedUid;

    for await (const msg of client.fetch(
      range,
      { uid: true, flags: true, source: true },
      { uid: !isInitial }
    )) {
      if (msg.uid <= lastSyncedUid || !msg.source) continue;

      const parsed = await parseMimeEmail(msg.source);
      const snippet = (parsed.text ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);

      const [inserted] = await db
        .insert(messages)
        .values({
          accountId,
          folderId: folder.id,
          uid: msg.uid,
          uidValidity: remoteUidValidity,
          messageId: parsed.messageId,
          subject: parsed.subject,
          fromAddresses: parsed.from,
          toAddresses: parsed.to,
          snippet,
          textBody: parsed.text,
          safeHtml: parsed.safeHtml,
          hasBlockedImages: parsed.hasBlockedImages,
          hasAttachments: parsed.attachments.length > 0,
          flags: Array.from(msg.flags ?? []),
          sentAt: parsed.date,
        })
        .onConflictDoNothing()
        .returning({ id: messages.id });

      if (inserted && parsed.attachments.length > 0) {
        await db.insert(attachments).values(
          parsed.attachments.map((att) => ({
            messageId: inserted.id,
            filename: att.filename,
            contentType: att.contentType,
            size: att.size,
            contentId: att.contentId,
            contentDisposition: att.contentDisposition,
          }))
        );
      }

      if (msg.uid > maxUid) {
        maxUid = msg.uid;
      }
      count++;
    }

    await db
      .update(folders)
      .set({
        uidValidity: remoteUidValidity,
        lastSyncedUid: maxUid,
        updatedAt: new Date(),
      })
      .where(and(eq(folders.id, folder.id), eq(folders.accountId, accountId)));
  } finally {
    lock.release();
  }

  return count;
}