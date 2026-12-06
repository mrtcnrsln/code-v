FROM node:22-alpine

# git for the Git panel
RUN apk add --no-cache git

WORKDIR /app

# Dependencies first (cached layer). Optional deps (ldapts for LDAP) are kept.
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi && npm cache clean --force

COPY server/ ./server/
COPY client/ ./client/

# Run as the unprivileged "node" user (uid 1000). The mounted ./workspace must
# be writable by uid 1000 (or set `user:` in docker-compose.yml).
RUN mkdir -p /app/data /workspace && chown -R node:node /app/data /workspace
USER node

VOLUME ["/workspace", "/app/data"]

ENV PORT=3030 \
    WORKSPACE=/workspace \
    NODE_ENV=production \
    MODE=server

EXPOSE 3030

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3030/api/info || exit 1

# The server handles SIGTERM itself (writes pending edits, then exits), also as PID 1.
STOPSIGNAL SIGTERM
CMD ["node", "server/index.js", "--mode", "server"]
