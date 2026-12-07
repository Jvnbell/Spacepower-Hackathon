# Space Weather Mission Impact

This hackathon dashboard translates public NOAA Space Weather Prediction Center (SWPC) data into qualitative mission-impact assessments. Select a period on the ten-day UTC timeline to see risk, reasoning, and suggested checks for GPS/PNT, HF, SATCOM, LEO drag, spacecraft charging, and radar. The dashboard also shows current conditions, recent alerts, feed status, and an interactive globe.

## Run locally

Use Node.js 24 (the Replit runtime), pnpm, and the workspace lockfile. No API key, sign-in, or PostgreSQL connection is required for the dashboard or its API.

From the repository root:

```sh
pnpm install --frozen-lockfile
PORT=8080 pnpm --filter @workspace/api-server run dev
```

If pnpm reports `ERR_PNPM_OUTDATED_LOCKFILE` for the mockup sandbox's Zod catalog entry, check the pnpm version and workspace lockfile. For local troubleshooting only, `pnpm install --no-frozen-lockfile` allows pnpm to update the lockfile; review any generated diff before committing it.

In another terminal at the root, run the Vite dev server with a local `/api` proxy:

```sh
PORT=24426 BASE_PATH=/ pnpm --filter @workspace/space-weather exec node --input-type=module -e '
import { createServer } from "vite";
const server = await createServer({ server: { proxy: { "/api": "http://127.0.0.1:8080" } } });
await server.listen();
server.printUrls();
'
```

Open <http://localhost:24426>. The browser makes same-origin `/api` requests: the Replit router forwards them in managed deployments, and the proxy above does so locally. `pnpm --filter @workspace/space-weather run dev` alone does not proxy the API. On Replit, use the [managed workflows](replit.md#managed-workflows) instead of the local proxy.

### Configuration and checks

| Variable | Used by | Purpose |
|---|---|---|
| `PORT` | API startup, Vite dev/build/preview | Required. Run the API and UI on different ports; Replit uses `8080` and `24426`, respectively. |
| `BASE_PATH` | Vite dev/build/preview | Required. Use `/` for root hosting; this does not change the client's `/api` routes. |
| `LOG_LEVEL` | API logger | Optional; defaults to `info`. |
| `NODE_ENV` | API logger, Vite config | The API dev script sets `development`; Replit sets `production` for its deployed API. Vite's Replit-only development plugins also require `REPL_ID`. |

```sh
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/space-weather.test.ts
pnpm run typecheck
PORT=24426 BASE_PATH=/ pnpm run build
```

The build creates the API bundle at `artifacts/api-server/dist/index.mjs` and frontend static files in `artifacts/space-weather/dist/public`. Serve the frontend and the API under the same origin with `/api` routed to Express. The API needs outbound HTTPS access to the public SWPC feeds; this implementation has no disk cache or offline fixtures for normal operation.

## Architecture and data flow

```mermaid
flowchart LR
    NOAA["Public NOAA SWPC feeds"] --> Feeds["Express API: fetch, normalize, check freshness"]
    Feeds <--> Cache["Three-minute in-memory feed cache"]
    Feeds --> Snapshot["Assemble ten-day UTC snapshot"]
    Rules["Qualitative mission impact rules"] --> Snapshot
    Snapshot --> API["GET /api/space-weather: Zod-validated JSON"]
    Spec["OpenAPI spec"] --> API
    Spec --> Client["Generated React Query client"]
    API --> Client
    Client --> Dashboard["React dashboard: conditions, timeline, globe, and impacts"]
```

- `artifacts/api-server/src/lib/noaa.ts` fetches and normalizes Kp, NOAA scales, solar wind, GOES X-rays, OVATION, forecasts, outlook, and alerts. Feed failures are isolated; stale or unavailable inputs remain explicit, not replaced with fabricated values.
- `artifacts/api-server/src/lib/space-weather.ts` assembles the forecast periods and source metadata. `mission-impacts.ts` derives qualitative severity, reasoning, and suggested operator checks.
- `artifacts/space-weather/src/` renders the dashboard. It refreshes the snapshot on a three-minute interval and offers a manual refresh.

## API

| Route | Response |
|---|---|
| `GET /api/healthz` | Process health (`{"status":"ok"}`); it does not check NOAA availability. |
| `GET /api/space-weather` | Current conditions, forecast periods and impacts, alerts, OVATION data, and source freshness/status. Missing inputs are nullable; check `sources` before interpreting the snapshot. Responses have `Cache-Control: public, max-age=60`. |

The contract lives in [`lib/api-spec/openapi.yaml`](lib/api-spec/openapi.yaml). After changing it, run `pnpm --filter @workspace/api-spec run codegen` to regenerate the React client and Zod schemas.

## Interpreting the dashboard

- **Days 1–3:** three-hour Kp periods. **Days 4–10:** lower-confidence daily maximum Kp from the 27-day outlook. Radio and radiation probabilities are not deterministic R/S levels.
- OVATION is the latest short-term snapshot, not a ten-day aurora forecast. Future latitude overlays and orbit rings are illustrative, not forecasts or tracked satellites.
- The alert feed shows recent messages and still-valid timed messages. Verify cancellations and current guidance with NOAA.
- Suggested checks require operator judgment. This is not an operational warning system, a mission-specific performance forecast, or an orbital density or decay model.