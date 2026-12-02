import { ImapFlow, type ImapFlowOptions } from 'imapflow';

export function createImapClient(options: ImapFlowOptions): ImapFlow {
  const client = new ImapFlow({
    logger: false,
    ...options,
  });

  // Предотвращаем необработанное событие 'error', роняющее процесс Node.js
  client.on('error', () => {});

  return client;
}