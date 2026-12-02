export interface EmailAddress {
  name: string;
  address: string;
}

export interface MailMessage {
  id: string;
  accountId: string;
  uid: number;
  flags: string[];
  subject: string;
  from: EmailAddress[];
  to: EmailAddress[];
  date: string | null;
  snippet: string;
  hasBlockedImages: boolean;
  hasAttachments: boolean;
}

export interface MessageAttachment {
  id: number;
  filename: string | null;
  contentType: string;
  size: number;
  contentDisposition: string;
  isCached: boolean;
  canDownload: boolean;
}

export interface MessageBody {
  id: string;
  text: string | null;
  safeHtml: string | null;
  hasBlockedImages: boolean;
  attachments: MessageAttachment[];
}
