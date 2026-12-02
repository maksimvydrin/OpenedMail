import { and, asc, eq } from 'drizzle-orm';
import type { ImapFlow } from 'imapflow';
import { parseMimeEmail } from '@openedmail/mime-pipeline';
import { db } from '../db/index.js';
import {
  ATTACHMENT_CACHE_LIMIT,
  attachments,
  folders,
  mailAccounts,
  messages,
} from '../db/schema.js';
import { decryptSecret } from '../security/crypto.js';
import { createSafeImapClient } from '../mail/imap.js';

const INITIAL_SYNC_LIMIT = 30;

type Folder = typeof folders.$inferSelect;

export async function syncAccount(accountId: string): Promise<{ syncedMessages: number }> {
  const account = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.id, accountId),
  });

  if (!account) {
    throw new Error('Почтовый аккаунт не найден');
  }

  const client = await openClient(account);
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

// Догружает более старые письма папки: предыдущие `count` штук, которые
// старше самого старого закешированного UID. Требует, чтобы папка уже была
// синхронизирована хотя бы один раз.
export async function loadOlderMessages(
  accountId: string,
  folderId: string,
  count: number
): Promise<{ fetched: number; hasMore: boolean }> {
  const account = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.id, accountId),
  });
  if (!account) {
    throw new Error('Почтовый аккаунт не найден');
  }

  const folder = await db.query.folders.findFirst({
    where: and(eq(folders.id, folderId), eq(folders.accountId, accountId)),
  });
  if (!folder) {
    throw new Error('Папка не найдена');
  }

  const client = await openClient(account);
  await client.connect();

  try {
    return await backfillFolder(client, accountId, folder, count);
  } finally {
    await client.logout().catch(() => {});
  }
}

async function openClient(account: typeof mailAccounts.$inferSelect): Promise<ImapFlow> {
  return createSafeImapClient({
    host: account.imapHost,
    port: account.imapPort,
    secure: account.imapSecure,
    auth: {
      user: account.emailAddress,
      pass: decryptSecret(account.encryptedSecret),
    },
  });
}

const BACKFILL_BATCH = 25;

async function backfillFolder(
  client: ImapFlow,
  accountId: string,
  folder: Folder,
  count: number
): Promise<{ fetched: number; hasMore: boolean }> {
  const lock = await client.getMailboxLock(folder.path);
  let fetched = 0;

  try {
    if (!client.mailbox || typeof client.mailbox === 'boolean') {
      return { fetched: 0, hasMore: false };
    }

    const mailbox = client.mailbox;
    const remoteUidValidity = Number(mailbox.uidValidity);

    if (folder.uidValidity !== null && folder.uidValidity !== remoteUidValidity) {
      return { fetched: 0, hasMore: false };
    }

    // Самый старый UID, который уже есть в БД
    const oldest = await db.query.messages.findFirst({
      where: eq(messages.folderId, folder.id),
      orderBy: [asc(messages.uid)],
      columns: { uid: true },
    });

    if (!oldest || oldest.uid <= 1) {
      return { fetched: 0, hasMore: false };
    }

    // nextUidToSearch начинается с 1 и сдвигается вверх после каждой пачки,
    // чтобы повторный запрос за «следующей» пачкой не тянул то же самое.
    await db
      .update(folders)
      .set({ nextUidToSearch: 1 })
      .where(eq(folders.id, folder.id));

    const imported = await importUidRange(
      client,
      accountId,
      folder,
      remoteUidValidity,
      [1, oldest.uid - 1],
      count
    );
    fetched = imported.count;

    const newNext = imported.count > 0 ? imported.lowestSyncedUid : oldest.uid;
    await db
      .update(folders)
      .set({ nextUidToSearch: newNext, updatedAt: new Date() })
      .where(eq(folders.id, folder.id));

    return { fetched, hasMore: imported.count > 0 && newNext > 1 };
  } finally {
    lock.release();
  }
}

// Тянет письма из указанного диапазона UID от новых к старым, порциями
// по BACKFILL_BATCH, чтобы не держать в памяти слишком много MIME целиком.
async function importUidRange(
  client: ImapFlow,
  accountId: string,
  folder: Folder,
  uidValidity: number,
  range: [number, number],
  count: number
): Promise<{ count: number; lowestSyncedUid: number }> {
  const [rangeStart, rangeEnd] = range;
  let lowestSyncedUid = rangeEnd + 1;
  let total = 0;

  for (let hi = rangeEnd; hi >= rangeStart && total < count; hi -= BACKFILL_BATCH) {
    const lo = Math.max(rangeStart, hi - BACKFILL_BATCH + 1);
    for await (const msg of client.fetch(
      `${lo}:${hi}`,
      { uid: true, flags: true, source: true },
      { uid: true }
    )) {
      if (!msg.source) continue;
      await storeMessage(accountId, folder.id, uidValidity, msg);
      if (msg.uid < lowestSyncedUid) lowestSyncedUid = msg.uid;
      total++;
      if (total >= count) break;
    }
  }

  return { count: total, lowestSyncedUid };
}

async function syncFolder(
  client: ImapFlow,
  accountId: string,
  folder: Folder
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

      await storeMessage(accountId, folder.id, remoteUidValidity, msg);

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

interface FetchedMessage {
  uid: number;
  flags?: Set<string> | string[];
  source?: Buffer;
}

async function storeMessage(
  accountId: string,
  folderId: string,
  uidValidity: number,
  msg: FetchedMessage
): Promise<void> {
  if (!msg.source) return;

  const parsed = await parseMimeEmail(msg.source);
  const snippet = (parsed.text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  const [inserted] = await db
    .insert(messages)
    .values({
      accountId,
      folderId,
      uid: msg.uid,
      uidValidity,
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
        // Кешируем только небольшие вложения, чтобы не раздувать БД.
        data: att.content.length <= ATTACHMENT_CACHE_LIMIT ? att.content : null,
      }))
    );
  }
}