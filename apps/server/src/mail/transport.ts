import nodemailer from 'nodemailer';
import { assertSafeMailHost } from '../security/ssrf.js';

/**
 * Опции SMTP-транспорта с защитой от SSRF и DNS rebinding.
 *
 * И nodemailer, и imapflow резолвят хост сами при подключении, поэтому
 * проверенного через `assertSafeMailHost` адреса недостаточно: хост нужно
 * заменить на проверенный IP, а `servername` оставить исходным — иначе SNI
 * и проверка сертификата не сойдутся.
 */
export async function safeSmtpOptions(options: {
  host: string;
  port: number;
  secure: boolean;
}) {
  const [address] = await assertSafeMailHost(options.host);
  return {
    host: address!,
    port: options.port,
    secure: options.secure,
    servername: options.host,
    tls: { rejectUnauthorized: true, servername: options.host },
  };
}

export async function createSafeSmtpTransport(options: {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
}) {
  const transportOptions = await safeSmtpOptions(options);
  return nodemailer.createTransport({ ...transportOptions, auth: options.auth });
}
