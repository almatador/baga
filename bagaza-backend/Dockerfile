# ── Build ────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json prisma.config.js ./
COPY prisma ./prisma
COPY scripts ./scripts
RUN DATABASE_URL="mysql://build:build@127.0.0.1:3306/build_only" npx prisma generate

COPY src ./src
COPY public ./public
RUN npm run build

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN apk add --no-cache openssl tini

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm rebuild @prisma/engines prisma bcrypt && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.js ./prisma.config.js
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY scripts ./scripts
RUN DATABASE_URL="mysql://build:build@127.0.0.1:3306/build_only" npx prisma generate && mkdir -p uploads

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "dist/server.js"]
