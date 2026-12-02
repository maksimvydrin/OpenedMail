import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// В drizzle-orm 0.39 ещё нет встроенного pg-типа bytea.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export interface StoredAddress {
  name: string;
  address: string;
}

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const mailAccounts = pgTable('mail_accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  emailAddress: text('email_address').notNull(),
  displayName: text('display_name'),
  provider: text('provider').notNull().default('imap'),
  imapHost: text('imap_host').notNull(),
  imapPort: integer('imap_port').notNull().default(993),
  imapSecure: boolean('imap_secure').notNull().default(true),
  smtpHost: text('smtp_host').notNull(),
  smtpPort: integer('smtp_port').notNull().default(465),
  smtpSecure: boolean('smtp_secure').notNull().default(true),
  encryptedSecret: text('encrypted_secret').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const folders = pgTable(
  'folders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => mailAccounts.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    name: text('name').notNull(),
    specialUse: text('special_use'),
    uidValidity: bigint('uid_validity', { mode: 'number' }),
    lastSyncedUid: integer('last_synced_uid').notNull().default(0),
    // Курсор догрузки истории CLIENT_BACKFILL: диапазон [1, nextUidToSearch-1]
    // ещё не загружен в БД. 1 = начало диапазона не загружено.
    nextUidToSearch: integer('next_uid_to_search').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('folders_account_path_idx').on(table.accountId, table.path),
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => mailAccounts.id, { onDelete: 'cascade' }),
    folderId: uuid('folder_id')
      .notNull()
      .references(() => folders.id, { onDelete: 'cascade' }),
    uid: integer('uid').notNull(),
    uidValidity: bigint('uid_validity', { mode: 'number' }).notNull(),
    messageId: text('message_id'),
    subject: text('subject').notNull().default(''),
    fromAddresses: jsonb('from_addresses').$type<StoredAddress[]>().notNull().default([]),
    toAddresses: jsonb('to_addresses').$type<StoredAddress[]>().notNull().default([]),
    snippet: text('snippet').notNull().default(''),
    textBody: text('text_body'),
    safeHtml: text('safe_html'),
    hasBlockedImages: boolean('has_blocked_images').notNull().default(false),
    hasAttachments: boolean('has_attachments').notNull().default(false),
    flags: jsonb('flags').$type<string[]>().notNull().default([]),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('messages_folder_uid_validity_idx').on(
      table.folderId,
      table.uidValidity,
      table.uid
    ),
    index('messages_account_sent_at_idx').on(table.accountId, table.sentAt),
  ]
);

export const attachments = pgTable(
  'attachments',
  {
    id: serial('id').primaryKey(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    filename: text('filename'),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    contentId: text('content_id'),
    contentDisposition: text('content_disposition').notNull().default('attachment'),
    // Байты вложения. NULL — ещё не скачаны (или превысили лимит кеша).
    data: bytea('data'),
  },
  (table) => [index('attachments_message_id_idx').on(table.messageId)]
);

export const ATTACHMENT_CACHE_LIMIT = 10 * 1024 * 1024;
