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
- This dashboard does not require a database, API key or sign-in. `HACKATHON_API_KEY` (see User preferences) is stored for the dataset catalog but not used by the code yet.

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

- NOAA feeds are fetched server-side only, with no API key, and cached for three minutes; concurrent requests share one in-flight fetch.
- A stale or unavailable feed is reported in `sources` and its values are null; stale data is never shown as current.
- Days 1–3 use the 3-hour Kp forecast; days 4–10 use the 27-day outlook's daily maximum Kp and are labelled lower confidence.
- S/R levels are shown only for the current period or where NOAA's scales give them; NOAA probabilities stay probabilities.
- Impact ratings are qualitative rules on NOAA G/S/R scales (`mission-impacts.ts`), each with its reasoning in `why`.

## Product

- Current conditions header: Kp, G/S/R, solar-wind speed and Bz, GOES flare class.
- Ten-day timeline; selecting a period updates the globe and impact panel.
- Six mission-impact areas (GPS/PNT, HF, SATCOM/UHF, LEO drag/custody, charging/SEU, radar/SDA) with severity, action and reasoning.
- 3D globe with terminator, OVATION aurora snapshot and schematic risk markers and orbit rings.
- Recent NOAA alerts and per-feed source health, with a partial-data banner.

## User preferences

- GitHub repo `Jvnbell/Spacepower-Hackathon`: push changes ONLY to the `replit` branch. Never push to `main` or other branches.
- Hackathon dataset catalog API key is stored as the `HACKATHON_API_KEY` secret (sent as `X-API-Key` header to `https://spacepower.hackathon.maximus.com/api/datasets/?event_id=1`). Never hardcode it.

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
