# syntax=docker/dockerfile:1
# agent-pov in a container: the page is built once, the server runs TypeScript directly on Node 24.
#   docker compose up --build     (see compose.yml), then open the link the server prints
FROM node:24.22-alpine AS web
WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
# the sounds (most of the size) in a layer of their own, ahead of the code: a code change leaves it, and its
# build cache, as it is. The build only reads them for their content hashes; the page loads them from /media.
COPY web/assets/audio ./web/assets/audio
# the page imports the shared contracts from src/, so both go in
COPY package.json tsconfig.json ./
COPY src ./src
COPY --exclude=assets/audio web ./web
RUN cd web && npx vite build

FROM node:24.22-alpine
WORKDIR /app
ENV NODE_ENV=production POV_IN_CONTAINER=1
# the sounds first (a layer that only changes with them), then the server (no runtime dependencies: its
# source is all it needs) and the built page
COPY web/assets/audio ./web/assets/audio
COPY package.json ./
COPY src ./src
COPY --from=web /app/web/dist ./web/dist
# optional: ffmpeg turns a WebM recording into MP4 (Save as a video) for browsers that can't record MP4
# themselves; ~130 MB, so it is left out unless asked for: docker build --build-arg WITH_FFMPEG=1 .
ARG WITH_FFMPEG=0
RUN if [ "$WITH_FFMPEG" = 1 ]; then apk add --no-cache ffmpeg; fi
USER node
EXPOSE 4310
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4310/api/health || exit 1
# inside a container it listens on all of the container's own interfaces; compose publishes it on loopback only
CMD ["node", "src/server/main.ts", "--host", "0.0.0.0"]
