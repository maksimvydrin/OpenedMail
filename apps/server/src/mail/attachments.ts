import { and, eq } from 'drizzle-orm';
import type { ImapFlow } from 'imapflow';
import { parseMimeEmail, type EmailAttachment } from '@openedmail/mime-pipeline';
import { db } from '../db/index.js';
import {
  ATTACHMENT_CACHE_LIMIT,
  attachments,
  folders,
  mailAccounts,
  messages,
} from '../db/schema.js';
import { decryptSecret } from '../security/crypto.js';
import { createSafeImapClient } from './imap.js';

export class AttachmentTooLargeError extends Error {
  constructor() {
    super('Вложение слишком большое для загрузки');
    this.name = 'AttachmentTooLargeError';
  }
}

export interface LoadedAttachment {
  filename: string | null;
  contentType: string;
  data: Uint8Array;
}

interface AttachmentRecord {
  id: number;
  filename: string | null;
  contentType: string;
  size: number;
  contentId: string | null;
  data: Uint8Array | Buffer | null;
  messageUid: number;
  messageUidValidity: number;
  folderPath: string;
  emailAddress: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  encryptedSecret: string;
}

function findMatchingAttachment(
  candidates: EmailAttachment[],
  record: Pick<AttachmentRecord, 'filename' | 'size' | 'contentId' | 'contentType'>
): EmailAttachment | undefined {
  if (record.contentId) {
    const byContentId = candidates.find((att) => att.contentId === record.contentId);
    if (byContentId) return byContentId;
  }

  const byNameAndSize = candidates.find(
    (att) => att.filename === record.filename && att.size === record.size
  );
  if (byNameAndSize) return byNameAndSize;

  return candidates.find(
    (att) => att.contentType === record.contentType && att.size === record.size
  );
}

const CONNECT_ATTEMPTS = 3;
const CONNECT_RETRY_DELAY_MS = 1000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableConnectError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const details = err as Error & { authenticationFailed?: boolean; code?: string };
  if (details.authenticationFailed || details.code === 'AUTHENTICATIONFAILED') {
    return false;
  }
  return true;
}

/**
 * Создаёт IMAP-клиент и подключается с несколькими попытками.
 *
 * Yandex IMAP иногда обрывает соединение сразу после TLS-рукопожатия
 * с BYE-причиной вида «problems with connection» / «Too many connections»,
 * поэтому один неудачный коннект не должен превращаться в ошибку скачивания.
 */
async function connectAttachmentClient(record: AttachmentRecord): Promise<ImapFlow> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt += 1) {
    let client: ImapFlow | undefined;
    try {
      client = await createSafeImapClient({
        host: record.imapHost,
        port: record.imapPort,
        secure: record.imapSecure,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        auth: {
          user: record.emailAddress,
          pass: decryptSecret(record.encryptedSecret),
        },
      });

      await client.connect();
      return client;
    } catch (err) {
      lastError = err;
      try {
        client?.close();
      } catch {
        // соединение могло уже закрыться само
      }
      if (attempt === CONNECT_ATTEMPTS || !isRetryableConnectError(err)) break;
      await delay(CONNECT_RETRY_DELAY_MS * attempt);
    }
  }

  throw lastError ?? new Error('Не удалось подключиться к почтовому серверу');
}

/**
 * Возвращает вложение из кеша. Если для старого письма байты ещё не сохранены,
 * повторно скачивает исходное письмо по IMAP и кеширует найденное вложение.
 */
export async function loadAttachmentForUser(
  attachmentId: number,
  userId: string
): Promise<LoadedAttachment | null> {
  const [record] = await db
    .select({
      id: attachments.id,
      filename: attachments.filename,
      contentType: attachments.contentType,
      size: attachments.size,
      contentId: attachments.contentId,
      data: attachments.data,
      messageUid: messages.uid,
      messageUidValidity: messages.uidValidity,
      folderPath: folders.path,
      emailAddress: mailAccounts.emailAddress,
      imapHost: mailAccounts.imapHost,
      imapPort: mailAccounts.imapPort,
      imapSecure: mailAccounts.imapSecure,
      encryptedSecret: mailAccounts.encryptedSecret,
    })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .innerJoin(folders, eq(folders.id, messages.folderId))
    .innerJoin(mailAccounts, eq(mailAccounts.id, messages.accountId))
    .where(and(eq(attachments.id, attachmentId), eq(mailAccounts.userId, userId)));

  if (!record) return null;
  const cachedData = record.data as Uint8Array | Buffer | null;
  if (cachedData) {
    return {
      filename: record.filename,
      contentType: record.contentType,
      data: cachedData,
    };
  }
  if (record.size > ATTACHMENT_CACHE_LIMIT) {
    throw new AttachmentTooLargeError();
  }

  const client = await connectAttachmentClient(record as AttachmentRecord);
  try {
    const lock = await client.getMailboxLock(record.folderPath);
    try {
      if (!client.mailbox || typeof client.mailbox === 'boolean') return null;
      if (Number(client.mailbox.uidValidity) !== record.messageUidValidity) return null;

      const message = await client.fetchOne(
        String(record.messageUid),
        { uid: true, source: true },
        { uid: true }
      );
      if (!message || !message.source) return null;

      const parsed = await parseMimeEmail(message.source);
      const matched = findMatchingAttachment(parsed.attachments, record);
      if (!matched) return null;
      if (matched.content.length > ATTACHMENT_CACHE_LIMIT) {
        throw new AttachmentTooLargeError();
      }

      await db.update(attachments).set({ data: matched.content }).where(eq(attachments.id, record.id));

      return {
        filename: matched.filename ?? record.filename,
        contentType: matched.contentType,
        data: matched.content,
      };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}
