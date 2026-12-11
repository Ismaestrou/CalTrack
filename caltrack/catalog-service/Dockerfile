# Product Catalog Service: Node.js
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV PORT=4001
USER node
EXPOSE 4001
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://localhost:4001/health || exit 1
CMD ["node", "src/server.js"]
