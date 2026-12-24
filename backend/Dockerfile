FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

FROM node:22-slim
# yfinance is the free price source that covers Tel Aviv
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/yf && /opt/yf/bin/pip install --no-cache-dir -q yfinance==1.9.0
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
# the server has 1 GB: a full nightly run peaks near 460 MB with this limit
ENV NODE_OPTIONS=--max-old-space-size=640
EXPOSE 3001
CMD ["npx", "tsx", "src/server.ts"]
