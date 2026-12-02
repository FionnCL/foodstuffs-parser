# Runs the product-matching CLI and its full test suite with no local Node or pnpm needed.
#   docker build -t talio-match .
#   docker run --rm talio-match                      # match the 2026-10-02 snapshot -> JSON on stdout
#   docker run --rm --entrypoint pnpm talio-match check   # typecheck + lint + tests with the coverage gate
FROM node:24-bookworm-slim

# pnpm comes from corepack, pinned by package.json's "packageManager"; the cache lives outside root's home so
# the unprivileged user below can use it.
ENV COREPACK_HOME=/usr/local/share/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

WORKDIR /app
RUN chown node:node /app
USER node

# Dependencies first, so code changes don't invalidate the install layer.
COPY --chown=node:node package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY --chown=node:node . .

ENTRYPOINT ["node", "src/bin.ts"]
