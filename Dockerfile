FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210 \
    DATA_PATH=/app/data/reading-data.json \
    TZ=Asia/Shanghai

COPY package.json ./
COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

VOLUME ["/app/data"]

EXPOSE 3210

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3210) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.mjs"]
