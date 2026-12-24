FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/cricket/package.json packages/cricket/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
# The public address, used for link previews.
ARG SITE_URL
ENV SITE_URL=$SITE_URL
RUN npm run build && npm prune --omit=dev -w api -w @krikbuzz/cricket --include-workspace-root

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/cricket ./packages/cricket
COPY --from=build --chown=node:node /app/apps/api ./apps/api
COPY --from=build --chown=node:node /app/apps/web/out ./apps/web/out
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
