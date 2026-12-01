import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { mailAccounts, users } from '../db/schema.js';
import { encryptSecret } from '../security/crypto.js';

export async function ensureDefaultAccount(): Promise<string | null> {
  const imapHost = process.env.IMAP_HOST;
  const imapUser = process.env.IMAP_USER;
  const imapPass = process.env.IMAP_PASS;
  const imapPort = Number(process.env.IMAP_PORT ?? 993);

  if (!imapHost || !imapUser || !imapPass) {
    return null;
  }

  let user = await db.query.users.findFirst({
    where: eq(users.email, imapUser),
  });

  if (!user) {
    const [createdUser] = await db
      .insert(users)
      .values({
        email: imapUser,
        passwordHash: 'local-dev-account',
      })
      .returning();
    user = createdUser!;
  }

  const existingAccount = await db.query.mailAccounts.findFirst({
    where: eq(mailAccounts.userId, user.id),
  });

  if (existingAccount) {
    return existingAccount.id;
  }

  const smtpHost = imapHost.replace(/^imap\./, 'smtp.');

  const [createdAccount] = await db
    .insert(mailAccounts)
    .values({
      userId: user.id,
      emailAddress: imapUser,
      displayName: imapUser,
      provider: 'imap',
      imapHost,
      imapPort,
      imapSecure: imapPort === 993,
      smtpHost,
      smtpPort: 465,
      smtpSecure: true,
      encryptedSecret: encryptSecret(imapPass),
    })
    .returning();

  return createdAccount!.id;
}