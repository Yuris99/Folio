FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend-build

WORKDIR /build

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html styles.css tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.mts ./
COPY src ./src
COPY public ./public
COPY scripts/build-notices.cjs ./scripts/

RUN npm run build

FROM node:22-alpine

WORKDIR /app

ARG FOLIO_RELEASE=unknown

ENV NODE_ENV=production \
    PORT=4173 \
    FOLIO_DATA_DIR=/data \
    FOLIO_RELEASE=${FOLIO_RELEASE}

COPY --chown=node:node package.json server.js ./
COPY --chown=node:node lib ./lib
COPY --from=frontend-build --chown=node:node /build/dist ./dist
COPY --chown=root:root docker-entrypoint.sh /usr/local/bin/folio-entrypoint

RUN apk add --no-cache su-exec \
    && chmod 755 /usr/local/bin/folio-entrypoint \
    && mkdir -p /data \
    && chown node:node /data

USER root

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4173/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

ENTRYPOINT ["folio-entrypoint"]
CMD ["node", "server.js"]
