FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
COPY sql ./sql
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
