FROM node:20-alpine AS build
# Prisma's query engine needs OpenSSL at generate time and at run time.
RUN apk add --no-cache openssl
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY prisma ./prisma
COPY scripts ./scripts
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine
RUN apk add --no-cache openssl
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/scripts ./scripts
USER node
EXPOSE 3600
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT:-3600}/api/mdm/health >/dev/null || exit 1
# Apply migrations first (scripts/apply-migrations.js is checksummed and idempotent), then start.
CMD ["sh", "-c", "node scripts/apply-migrations.js && node dist/main.js"]
