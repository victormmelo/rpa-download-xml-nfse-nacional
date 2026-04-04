# Manter a tag alinhada à versão de `playwright` em package.json / package-lock.json.
# https://playwright.dev/docs/docker
FROM mcr.microsoft.com/playwright:v1.58.2-jammy

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY prisma ./prisma/
COPY src ./src/

RUN npx prisma generate && npm run build && npm prune --omit=dev

EXPOSE 3000

ENV NODE_ENV=production
CMD ["node", "dist/server.js"]
