# Hardened Node from Iron Bank; pulled through the UDS Iron Bank proxy, reachable only from the pipeline network.
FROM registry.uds.orch.rad.spaceforce.mil/ib-proxy/ironbank/opensource/nodejs/nodejs26:26.7.0-npm12-yarn4-slim AS web
# The image runs as the non-root node user, so build inside its home directory.
RUN mkdir /home/node/web
WORKDIR /home/node/web
# The repo root is an npm workspace: one lockfile at the root covers the frontend.
COPY --chown=node:0 package.json package-lock.json ./
COPY --chown=node:0 frontend/package.json frontend/
RUN npm ci
COPY --chown=node:0 frontend/ frontend/
RUN npm run build

# Hardened Python from Iron Bank (RHEL UBI 9). It runs as the non-root python user (uid 1001),
# so the app lives in that user's home and packages install to its user site.
FROM registry.uds.orch.rad.spaceforce.mil/ib-proxy/ironbank/opensource/python:v3.10.21
RUN mkdir -p /home/python/app/backend/data/audit /home/python/app/frontend
WORKDIR /home/python/app
COPY --chown=1001:1001 backend/requirements.txt backend/requirements.txt
RUN python3 -m pip install --user --no-cache-dir -r backend/requirements.txt
COPY --chown=1001:1001 backend/ backend/
COPY --chown=1001:1001 --from=web /home/node/web/frontend/dist frontend/dist
WORKDIR /home/python/app/backend
EXPOSE 8000
HEALTHCHECK CMD ["python3", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health')"]
CMD ["python3", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
