FROM node:22-alpine
WORKDIR /app
# no npm dependencies: plain Node.js only
COPY package.json server.js seed.js storage.js auth.js stock.js ./
COPY server ./server
COPY scripts ./scripts
COPY public ./public
ENV PORT=3000 DATA_DIR=/app/data NODE_ENV=production
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:3000/api/health || exit 1
CMD ["node", "server.js"]
