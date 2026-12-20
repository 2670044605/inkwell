# syntax=docker/dockerfile:1
# 墨井 Inkwell — one image, one container.
#
# Build:  docker build -t inkwell .
# Run:    docker run -p 3000:3000 inkwell
#
# Node 22 runs the TypeScript server natively, so the image needs no build
# step for the server half; Vite bakes the client into ./public at build time.

FROM node:22-alpine AS build
WORKDIR /app

# Install dependencies first so the layer is cached across code changes.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY shared ./shared
COPY src ./src
RUN npm run build


FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=build /app/public ./public
COPY server ./server
COPY shared ./shared

# The server holds no state and writes nothing: no volumes, no data dir.
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.ts"]
