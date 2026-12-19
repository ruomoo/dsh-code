# Dockerfile sample (note: name carries the .dockerfile suffix).
FROM node:24-alpine
WORKDIR /app
COPY . .
RUN npm ci --omit=dev
CMD ["node", "server.js"]
