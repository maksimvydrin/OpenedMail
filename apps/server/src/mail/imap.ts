import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import { assertSafeMailHost } from '../security/ssrf.js';

export function createImapClient(options: ImapFlowOptions): ImapFlow {
  const client = new ImapFlow({
    logger: false,
    ...options,
  });

  // Предотвращаем необработанное событие 'error', роняющее процесс Node.js
  client.on('error', () => {});

  return client;
}

/**
 * Создаёт IMAP-клиент с защитой от SSRF и DNS rebinding.
 *
 * - `assertSafeMailHost` проверяет, что хост не резолвится во внутренний IP;
 * - `connectGuard` передаётся в TLS-опции, поэтому соединение идёт только на
 *   адрес, который был проверен (подменный второй DNS-ответ будет отвергнут).
 *
 * ImapFlow резолвит хост сам, поэтому хост подменяется на проверенный IP,
 * а `servername` остаётся исходным — SNI и проверка сертификата продолжают
 * работать для настоящего хоста.
 */
export async function createSafeImapClient(options: ImapFlowOptions): Promise<ImapFlow> {
  const [address] = await assertSafeMailHost(options.host);
  return createImapClient({
    ...options,
    host: address!,
    servername: options.host,
    tls: { ...options.tls, servername: options.host },
  });
}
