FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./frontend/
COPY backend/ ./backend/
COPY sql/ ./sql/
COPY shared/ ./shared/
COPY ai_service/ ./ai_service/
COPY assets/ ./assets/
COPY vendor/ ./vendor/
COPY index.html room.js room.css walk.js manage.js room-builder.html device-pair.html tsconfig.json vite.config.ts ./

RUN npm run build

ENV HOST=0.0.0.0
ENV PORT=8768
EXPOSE 8768

CMD ["node", "backend/server.ts", "--host", "0.0.0.0", "--port", "8768"]
