export interface EmailAddress {
  name: string;
  address: string;
}

export interface EmailAttachment {
  filename: string | null;
  contentType: string;
  size: number;
  contentId: string | null;
  contentDisposition: string;
  content: Buffer;
}

export interface ParseOptions {
  /** Блокировать внешние картинки по умолчанию (защита от трекинг-пикселей) */
  blockExternalImages?: boolean;
}

export interface ParsedEmail {
  messageId: string | null;
  subject: string;
  from: EmailAddress[];
  to: EmailAddress[];
  cc: EmailAddress[];
  date: Date | null;
  text: string | null;
  /** Исходный HTML (только для отладки, не рендерить напрямую!) */
  rawHtml: string | null;
  /** Очищенный безопасный HTML для рендера в sandbox iframe */
  safeHtml: string | null;
  /** Были ли заблокированы внешние изображения */
  hasBlockedImages: boolean;
  attachments: EmailAttachment[];
}