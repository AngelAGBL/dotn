FROM node:24-trixie-slim

WORKDIR /app
COPY backend/package*.json ./backend/
COPY frontend/package*.json ./frontend/
RUN npm ci --prefix backend && npm ci --prefix frontend
COPY backend ./backend
COPY frontend ./frontend

EXPOSE 3000 5173
CMD ["bash", "-c", "npm start --prefix backend & npm run dev --prefix frontend -- --host 0.0.0.0 & wait -n"]
