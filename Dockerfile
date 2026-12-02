FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.5 --activate
WORKDIR /app

# 1. Установка зависимостей
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY packages ./packages
RUN pnpm install --frozen-lockfile

# 2. Сборка пакетов, фронтенда и сервера
FROM deps AS builder
COPY . .
RUN pnpm --filter @openedmail/mime-pipeline build
RUN pnpm --filter @openedmail/web build
RUN pnpm --filter @openedmail/server build

# 3. Финальный образ
FROM base AS runner
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/server/package.json ./apps/server/
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/server/drizzle.config.ts ./apps/server/
COPY --from=builder /app/apps/server/src/db/schema.ts ./apps/server/src/db/
COPY --from=builder /app/apps/web/dist ./apps/web/dist

EXPOSE 8080
CMD ["sh", "-c", "pnpm --filter @openedmail/server db:push && node apps/server/dist/index.js"]
