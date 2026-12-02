import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import Database from 'better-sqlite3';
import * as schema from './schema.js';

let db: BetterSQLite3Database<typeof schema>;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL не задан в переменных окружения');
}

if (connectionString.startsWith('file:') || connectionString.startsWith('sqlite:')) {
  // SQLite для Fly.io / локальной разработки
  const filePath = connectionString.replace(/^(file:|sqlite:)/, '');
  const client = new Database(filePath);
  client.pragma('journal_mode = WAL');
  db = drizzle(client, { schema });
} else {
  // PostgreSQL для локального Docker — используем тот же API через pg адаптер
  // Примечание: типы будут SQLite, но в runtime это будет работать с Postgres
  const { drizzle: drizzlePg } = await import('drizzle-orm/postgres-js');
  const postgres = (await import('postgres')).default;
  const client = postgres(connectionString);
  db = drizzlePg(client, { schema }) as unknown as BetterSQLite3Database<typeof schema>;
}

export { db };
