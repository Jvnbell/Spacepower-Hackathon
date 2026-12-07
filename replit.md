# Space Weather Mission Impact

An unclassified hackathon dashboard translating public NOAA SWPC space-weather forecasts into explainable mission-impact screening on a 3D Earth.

## Run & Operate

- API managed workflow: `artifacts/api-server: API Server`
- Frontend managed workflow: `artifacts/space-weather: web`
- `pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/space-weather.test.ts` — NOAA normalization, thresholds, partial-data and cache tests
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- This dashboard does not require a database, API key or sign-in.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/space-weather/src/` — dashboard, 3D globe, timeline and impact panels.
- `artifacts/api-server/src/lib/noaa.ts` — fixed public NOAA feeds, normalization and three-minute cache.
- `artifacts/api-server/src/lib/mission-impacts.ts` — explainable qualitative mission screening.
- `artifacts/api-server/src/lib/space-weather.ts` — ten-day snapshot assembly.
- `lib/api-spec/openapi.yaml` — API source of truth; regenerate clients after edits.

## Architecture decisions

_Populate as you build — non-obvious choices a reader couldn't infer from the code (3-5 bullets)._

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

- GitHub repo `Jvnbell/Spacepower-Hackathon`: push changes ONLY to the `replit` branch. Never push to `main` or other branches.
- Hackathon dataset catalog API key is stored as the `HACKATHON_API_KEY` secret (sent as `X-API-Key` header to `https://spacepower.hackathon.maximus.com/api/datasets/?event_id=1`). Never hardcode it.

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
