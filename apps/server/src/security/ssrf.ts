import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local + cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51) return true; // 198.51.100.0/24
  if (a === 203 && b === 0) return true; // 203.0.113.0/24
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast, reserved, broadcast

  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  // IPv4-mapped (::ffff:127.0.0.1) и IPv4-compatible (::127.0.0.1)
  const mapped = ip.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped?.[1]) {
    return isPrivateOrReservedIpv4(mapped[1]);
  }

  // IPv4, закодированный в последних 32 битах (::ffff:7f00:1)
  const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped?.[1] && hexMapped[2]) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    const v4 = `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
    return isPrivateOrReservedIpv4(v4);
  }

  // Loopback (::1), unspecified (::), link-local (fe80::/10), unique local (fc00::/7),
  // multicast (ff00::/8), IPv4-нотации вида "::1.2.3.4", NAT64 (64:ff9b::/96)
  return (
    ip === '::' ||
    ip === '::1' ||
    ip.startsWith('fe8') ||
    ip.startsWith('fe9') ||
    ip.startsWith('fea') ||
    ip.startsWith('feb') ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('ff') ||
    ip.startsWith('64:ff9b:')
  );
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();

  if (isIP(normalized) === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }

  if (isIP(normalized) === 6) {
    return isPrivateOrReservedIpv6(normalized);
  }

  // Не распознанный IP считаем небезопасным
  return true;
}

/**
 * Проверяет хост перед подключением.
 *
 * Возвращает список разрешённых адресов: его нужно передать в `connectGuard`,
 * чтобы соединение шло именно по проверенному IP (иначе DNS может ответить
 * по-другому между проверкой и подключением — DNS rebinding).
 */
export async function assertSafeMailHost(hostname: string): Promise<string[]> {
  const clean = hostname.trim().toLowerCase();
  if (!clean || clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.localhost')) {
    throw new Error(`Запрещённый адрес почтового сервера: ${hostname}`);
  }

  if (isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      throw new Error(`Внутренние IP-адреса запрещены: ${hostname}`);
    }
    return [clean];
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

  return records.map((r) => r.address);
}
