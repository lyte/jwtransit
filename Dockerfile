# syntax=docker/dockerfile:1

FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/lyte/jwtransit" \
      org.opencontainers.image.title="JWTransit" \
      org.opencontainers.image.description="Upload a JW Library playlist at home, set its song or name, and download it at the Kingdom Hall."

WORKDIR /app
ENV NODE_ENV=production \
    NODE_OPTIONS=--experimental-sqlite \
    DATA_DIR=/data \
    PORT=7797

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
RUN mkdir -p /data

VOLUME /data
EXPOSE 7797

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7797)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
