# Hardened Node from Iron Bank; pulling it needs a registry1.dso.mil login.
FROM registry1.dso.mil/ironbank/opensource/nodejs/nodejs26:26.7.0-npm12-yarn4-slim AS web
# The image runs as the non-root node user, so build inside its home directory.
RUN mkdir /home/node/web
WORKDIR /home/node/web
COPY --chown=node:0 frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY --chown=node:0 frontend/ ./
RUN npm run build

FROM python:3.12-slim
RUN useradd --create-home --uid 10001 app
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY --from=web /home/node/web/dist frontend/dist
RUN mkdir -p backend/data/audit && chown -R app:app backend/data
USER app
WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
