FROM node:22-alpine AS ui
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build
FROM python:3.12-slim
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY --from=ui /src/dist ./dist
ENV DATABASE_URL=sqlite:////tmp/kopa-preview.db KOPA_DEMO=1
CMD ["sh","-c","uvicorn app.preview:app --host 0.0.0.0 --port ${PORT:-8000}"]
