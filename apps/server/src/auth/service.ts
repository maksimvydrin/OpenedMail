import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { eq, gt, and } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../db/index.js';
import { sessions, users } from '../db/schema.js';

const scryptAsync = promisify(scrypt);
export const SESSION_COOKIE_NAME = 'openedmail_sid';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return timingSafeEqual(derived, keyBuf);
}

export async function createSession(userId: string, reply: FastifyReply): Promise<void> {
  const sessionId = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    expiresAt,
  });

  reply.setCookie(SESSION_COOKIE_NAME, sessionId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires: expiresAt,
  });
}

export async function getAuthenticatedUser(request: FastifyRequest) {
  const sid = request.cookies?.[SESSION_COOKIE_NAME];
  if (!sid) return null;

  const session = await db.query.sessions.findFirst({
    where: and(eq(sessions.id, sid), gt(sessions.expiresAt, new Date())),
  });

  if (!session) return null;

  return db.query.users.findFirst({
    where: eq(users.id, session.userId),
  });
}