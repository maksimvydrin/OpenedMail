import {
  blob,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export interface StoredAddress {
  name: string;
  address: string;
}

export const users = sqliteTable('users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const mailAccounts = sqliteTable('mail_accounts', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  emailAddress: text('email_address').notNull(),
  displayName: text('display_name'),
  provider: text('provider').notNull().default('imap'),
  imapHost: text('imap_host').notNull(),
  imapPort: integer('imap_port').notNull().default(993),
  imapSecure: integer('imap_secure', { mode: 'boolean' }).notNull().default(true),
  smtpHost: text('smtp_host').notNull(),
  smtpPort: integer('smtp_port').notNull().default(465),
  smtpSecure: integer('smtp_secure', { mode: 'boolean' }).notNull().default(true),
  encryptedSecret: text('encrypted_secret').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const folders = sqliteTable(
  'folders',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    accountId: text('account_id')
      .notNull()
      .references(() => mailAccounts.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    name: text('name').notNull(),
    specialUse: text('special_use'),
    uidValidity: integer('uid_validity'),
    lastSyncedUid: integer('last_synced_uid').notNull().default(0),
    nextUidToSearch: integer('next_uid_to_search').notNull().default(1),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex('folders_account_path_idx').on(table.accountId, table.path)]
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    accountId: text('account_id')
      .notNull()
      .references(() => mailAccounts.id, { onDelete: 'cascade' }),
    folderId: text('folder_id')
      .notNull()
      .references(() => folders.id, { onDelete: 'cascade' }),
    uid: integer('uid').notNull(),
    uidValidity: integer('uid_validity').notNull(),
    messageId: text('message_id'),
    subject: text('subject').notNull().default(''),
    fromAddresses: text('from_addresses', { mode: 'json' }).$type<StoredAddress[]>().notNull().default([]),
    toAddresses: text('to_addresses', { mode: 'json' }).$type<StoredAddress[]>().notNull().default([]),
    snippet: text('snippet').notNull().default(''),
    textBody: text('text_body'),
    safeHtml: text('safe_html'),
    hasBlockedImages: integer('has_blocked_images', { mode: 'boolean' }).notNull().default(false),
    hasAttachments: integer('has_attachments', { mode: 'boolean' }).notNull().default(false),
    flags: text('flags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    sentAt: integer('sent_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('messages_folder_uid_validity_idx').on(table.folderId, table.uidValidity, table.uid),
    index('messages_account_sent_at_idx').on(table.accountId, table.sentAt),
  ]
);

export const attachments = sqliteTable(
  'attachments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    filename: text('filename'),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    contentId: text('content_id'),
    contentDisposition: text('content_disposition').notNull().default('attachment'),
    data: blob('data'),
  },
  (table) => [index('attachments_message_id_idx').on(table.messageId)]
);

export const ATTACHMENT_CACHE_LIMIT = 10 * 1024 * 1024;
