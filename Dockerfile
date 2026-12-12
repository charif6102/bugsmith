# The Bugsmith website: React site + Node.js gateway + the Python AI engine ("Fix my code", live runs).
# Build: docker build -t bugsmith-web .     Run: see docker-compose.yml
FROM node:22-bookworm-slim AS site
WORKDIR /src/web2
COPY web2/package.json web2/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web2 ./
COPY gateway /src/gateway
COPY results /src/results
RUN npx tsc -b && npx vite build && node ../gateway/server.mjs build-static dist/data

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 tini \
    && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10001 --create-home bugsmith
WORKDIR /app
COPY bugsmith bugsmith
COPY benchmark benchmark
COPY gateway gateway
COPY results results
COPY --from=site /src/web2/dist web2/dist
RUN mkdir -p fix_runs bugsmith_runs && chown -R bugsmith:bugsmith fix_runs bugsmith_runs results
ENV HOST=0.0.0.0 PORT=4280 PYTHON=python3 NODE_ENV=production
USER bugsmith
EXPOSE 4280
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:4280/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["tini", "--"]
CMD ["node", "gateway/server.mjs"]
