# ============================================================
# Webyne IronWatch Backend - Multi-stage Dockerfile
# Build from the repo root:  docker build -f apps/backend/Dockerfile .
# ============================================================

# NestJS 12 is ESM-only and is loaded through require(esm), which needs Node >= 22.12
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache libc6-compat openssl python3 make g++

# Install workspace dependencies first so this layer is cached across source edits.
# Every workspace manifest is copied because package-lock.json references all of them.
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/shared/package.json ./packages/shared/
COPY packages/ui/package.json ./packages/ui/
RUN npm ci --no-audit --no-fund

COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/backend ./apps/backend

WORKDIR /app/apps/backend
RUN npx prisma generate && npm run build

# ============================================================
FROM node:22-alpine AS runner
WORKDIR /app

# ipmitool for IPMI, iputils for ICMP discovery, curl for the healthcheck
RUN apk add --no-cache ipmitool iputils openssl ca-certificates curl dumb-init

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 --ingroup nodejs nestjs

# Keep the monorepo layout so hoisted packages in /app/node_modules resolve
COPY --from=builder --chown=nestjs:nodejs /app/package.json ./package.json
# The first-start seed (prisma/seed.ts, run by ts-node) extends this config
COPY --from=builder --chown=nestjs:nodejs /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/packages/shared ./packages/shared
COPY --from=builder --chown=nestjs:nodejs /app/apps/backend ./apps/backend

WORKDIR /app/apps/backend
RUN mkdir -p uploads logs recordings && chown -R nestjs:nodejs uploads logs recordings \
    && chmod +x docker-entrypoint.sh

USER nestjs

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 \
    CMD curl -fs http://localhost:4000/api/v1/health || exit 1

ENTRYPOINT ["/usr/bin/dumb-init", "--", "./docker-entrypoint.sh"]
CMD ["node", "dist/src/main.js"]
