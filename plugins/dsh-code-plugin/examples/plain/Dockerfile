# Dockerfile sample (no extension).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 8080
CMD ["node", "server.js"]
