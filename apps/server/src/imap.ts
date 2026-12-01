import { ImapFlow } from 'imapflow';
import { parseMimeEmail, type ParsedEmail } from '@openedmail/mime-pipeline';

export interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}

export interface FetchedMessage {
  uid: number;
  flags: string[];
  email: ParsedEmail;
}

export async function fetchRecentEmails(
  config: ImapConfig,
  limit = 10
): Promise<FetchedMessage[]> {
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    logger: false,
  });

  await client.connect();
  const results: FetchedMessage[] = [];

  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      if (!client.mailbox || typeof client.mailbox === 'boolean') {
        return [];
      }

      const total = client.mailbox.exists;
      if (total === 0) {
        return [];
      }

      const startSeq = Math.max(1, total - limit + 1);
      const range = `${startSeq}:*`;

      for await (const msg of client.fetch(range, {
        uid: true,
        flags: true,
        source: true,
      })) {
        if (!msg.source) continue;

        const email = await parseMimeEmail(msg.source);
        results.push({
          uid: msg.uid,
          flags: Array.from(msg.flags ?? []),
          email,
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }

  return results.reverse();
}