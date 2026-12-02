import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile('../../.env');
} catch {}

const url = process.env.DATABASE_URL ?? 'file:./openedmail.db';
const isSqlite = url.startsWith('file:') || url.startsWith('sqlite:');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: isSqlite ? 'sqlite' : 'postgresql',
  dbCredentials: {
    url,
  },
});
