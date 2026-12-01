import { simpleParser, type AddressObject } from 'mailparser';
import { sanitizeEmailHtml } from './sanitize.js';
import type { EmailAddress, ParsedEmail, ParseOptions } from './types.js';

function mapAddresses(
  addr: AddressObject | AddressObject[] | undefined
): EmailAddress[] {
  if (!addr) return [];
  const list = Array.isArray(addr) ? addr : [addr];
  return list.flatMap((group) =>
    group.value.map((item) => ({
      name: item.name ?? '',
      address: item.address ?? '',
    }))
  );
}

export async function parseMimeEmail(
  raw: Buffer,
  options: ParseOptions = {}
): Promise<ParsedEmail> {
  const { blockExternalImages = true } = options;
  const parsed = await simpleParser(raw);

  const rawHtml = typeof parsed.html === 'string' ? parsed.html : null;
  let safeHtml: string | null = null;
  let hasBlockedImages = false;

  if (rawHtml !== null) {
    const sanitized = sanitizeEmailHtml(rawHtml, blockExternalImages);
    safeHtml = sanitized.html;
    hasBlockedImages = sanitized.hasBlockedImages;
  }

  return {
    messageId: parsed.messageId ?? null,
    subject: parsed.subject ?? '',
    from: mapAddresses(parsed.from),
    to: mapAddresses(parsed.to),
    cc: mapAddresses(parsed.cc),
    date: parsed.date ?? null,
    text: parsed.text ?? null,
    rawHtml,
    safeHtml,
    hasBlockedImages,
    attachments: parsed.attachments.map((att) => ({
      filename: att.filename ?? null,
      contentType: att.contentType,
      size: att.size,
      contentId: att.cid ?? null,
      contentDisposition: att.contentDisposition ?? 'attachment',
      content: att.content,
    })),
  };
}