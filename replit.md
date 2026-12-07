# Space Weather Mission Impact

An unclassified hackathon dashboard translating public NOAA SWPC space-weather forecasts into explainable mission-impact screening on a 3D Earth.

## Managed workflows

- API managed workflow: `artifacts/api-server: API Server`
- Frontend managed workflow: `artifacts/space-weather: web`

The artifact router serves `/` from the web service (port `24426`, `BASE_PATH=/`) and `/api` from Express (port `8080`). The API deployment uses `/api/healthz` for its startup check, and the web deployment serves `artifacts/space-weather/dist/public`. This dashboard does not require a database, API key, or sign-in. See the [README](README.md#run-locally) for standalone setup, local proxying, and test and build commands.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- UI: React, Vite, React Query, Three.js
- Validation: Zod (`zod/v4`)
- API codegen: Orval (from OpenAPI spec)
- API build: esbuild (ES module bundle)
- `lib/db` is separate PostgreSQL/Drizzle workspace tooling; the dashboard does not use it.

## Where things live

- `artifacts/space-weather/src/` — dashboard, 3D globe, timeline and impact panels.
- `artifacts/api-server/src/lib/noaa.ts` — fixed public NOAA feeds, normalization and three-minute cache.
- `artifacts/api-server/src/lib/mission-impacts.ts` — explainable qualitative mission screening.
- `artifacts/api-server/src/lib/space-weather.ts` — ten-day snapshot assembly.
- `lib/api-spec/openapi.yaml` — API source of truth; regenerate clients after edits.

## Pointers

- [Architecture and data flow](README.md#architecture-and-data-flow), [API](README.md#api), and [forecast interpretation](README.md#interpreting-the-dashboard)
- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
