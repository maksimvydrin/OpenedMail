import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();

  // IPv6 loopback, link-local, unique local, IPv4-mapped
  if (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd')
  ) {
    return true;
  }

  const v4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  const parts = v4.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;

  return false;
}

export async function assertSafeMailHost(hostname: string): Promise<void> {
  const clean = hostname.trim().toLowerCase();
  if (!clean || clean === 'localhost' || clean.endsWith('.local')) {
    throw new Error(`Запрещённый адрес почтового сервера: ${hostname}`);
  }

  if (isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      throw new Error(`Внутренние IP-адреса запрещены: ${hostname}`);
    }
    return;
  }

  const records = await lookup(clean, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new Error(`Не удалось разрешить DNS для хоста: ${hostname}`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`Хост ${hostname} указывает на внутренний IP (${record.address})`);
    }
  }
}