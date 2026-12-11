# Build context: repository root (the gateway also serves the compiled web client).

# --- web client: HTML5 + TypeScript + CSS -> static files ---
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- API Gateway: Node.js + Express ---
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --omit=dev
COPY gateway/src ./src
COPY --from=web /web/index.html /web/styles.css ./public/
COPY --from=web /web/dist ./public/dist
COPY --from=web /web/vendor ./public/vendor
ENV WEB_DIR=/app/public PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://localhost:8080/health || exit 1
CMD ["node", "src/server.js"]
