# One image for both the web app (Cloud Run service) and the crawler (Cloud Run job).
# The Playwright base image ships Chromium; its version must match "playwright" in package.json.
FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
COPY sql ./sql
USER pwuser
EXPOSE 8080
CMD ["node", "src/server.js"]
