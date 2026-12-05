# ---- 1) build the web app (React + Babylon.js)
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY agent/vc_agent.py agent/AGENT_README.md ./public/downloads/
RUN npm run build

# ---- 2) API + static files
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STATIC_DIR=/app/static
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ .
COPY --from=web /web/dist /app/static
RUN useradd -u 10001 -m vc && mkdir -p /app/data/netinfo && chown -R vc /app && chmod +x /app/entrypoint.sh
USER vc
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health')" || exit 1
ENTRYPOINT ["/app/entrypoint.sh"]
