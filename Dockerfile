FROM node:24-slim
WORKDIR /app
COPY app.json package.json ./
COPY server ./server
COPY web ./web
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=3000 DATABASE_FILE=/data/forecastbridge.db BACKUP_DIR=/data/backups
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
