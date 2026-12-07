# Space Weather Mission Impact

An unclassified hackathon dashboard translating public NOAA SWPC space-weather forecasts into explainable mission-impact screening on a 3D Earth.

## Run & Operate

- API managed workflow: `artifacts/api-server: API Server`
- Frontend managed workflow: `artifacts/space-weather: web`
- `pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/space-weather.test.ts` — NOAA normalization, thresholds, partial-data, cache, NRLMSIS table accuracy, COA engine and Starlink 2022 / Gannon 2024 replay tests
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- No API key or sign-in required. PostgreSQL stores only the operator decision log.
- The artifact router serves `/` from the web service (port `24426`, `BASE_PATH=/`) and `/api` from Express (port `8080`). The API deployment uses `/api/healthz` for its startup check. See the [README](README.md#run-locally) for standalone setup and local proxying.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- UI: React, Vite, React Query, Three.js, satellite.js (SGP4)
- API build: esbuild (ES module bundle)

## Where things live

- `artifacts/space-weather/src/` — dashboard, 3D globe, timeline and impact panels.
- `artifacts/api-server/src/lib/noaa.ts` — fixed public NOAA feeds, normalization and three-minute cache.
- `artifacts/api-server/src/lib/mission-impacts.ts` — explainable qualitative mission screening.
- `artifacts/api-server/src/lib/space-weather.ts` — ten-day snapshot assembly.
- `artifacts/api-server/src/lib/thermosphere.ts` — interpolates the NRLMSIS 2.1 table (`src/data/nrlmsis21-table.json`) for drag screening.
- `artifacts/api-server/scripts/generate_nrlmsis_table.py` — rebuilds the table with pymsis (`pip install pymsis`, then run it; offline only).
- `artifacts/api-server/src/lib/launches.ts` / `coa.ts` — Launch Library 2 + CelesTrak last-30-days feeds, launch board, COA engine, recent-object screening.
- `artifacts/api-server/src/lib/satellites.ts` / `exposure.ts` — CelesTrak sample fleet and per-satellite exposure per period.
- `artifacts/api-server/src/lib/history.ts` / `whatif.ts` — historical replay (CelesTrak SW-All.csv) and what-if scenarios.
- `lib/db/src/schema/decisions.ts` — append-only operator decision log.
- `lib/api-spec/openapi.yaml` — API source of truth; regenerate clients after edits.

## Architecture decisions

- NOAA feeds are fetched server-side only, with no API key, and cached for three minutes; concurrent requests share one in-flight fetch.
- A stale or unavailable feed is reported in `sources` and its values are null; stale data is never shown as current.
- Days 1–3 use the 3-hour Kp forecast; days 4–10 use the 27-day outlook's daily maximum Kp and are labelled lower confidence.
- S/R levels are shown only for the current period or where NOAA's scales give them; NOAA probabilities stay probabilities.
- Impact ratings are qualitative rules on NOAA G/S/R scales (`mission-impacts.ts`), each with its reasoning in `why`.
- Kp→G uses thirds: each whole Kp covers its −/o/+ values (5− = 4.67 is G1), except 9− (8.67) is G4; only 9o is G5. API and frontend mappings must stay identical.
- Live, replay and what-if all go through the same `missionImpacts` + `fleetExposure` engine so results are comparable.
- Drag uses orbit-averaged NRLMSIS 2.1 density from a precomputed table (no Python at runtime). Severity scores 24 h along-track error (1/5/25 km), capped by density increase vs quiet ap 7; prototype thresholds.
- Launch COAs: proceed / earliest slip to Watch / lowest raise (+10 km steps to +250 km) / mitigate (half Cd·A/m, 24 h exposure); recommend by severity then cost. Beyond-horizon, non-LEO and missing-Kp launches are labelled, never scored green. LL2 is cached 1 h (free tier ~15 req/h).
- CelesTrak refuses repeat downloads within 2 h, so CelesTrak responses are cached on disk (3 h for GP, 24 h for SW-All.csv) and reused when a refresh fails.
- Replay uses only observed/interpolated archive rows (never PRD/PRM predictions) and scores today's sample fleet.

## Product

- Three modes: Live (10-day NOAA outlook), Replay (curated historic storms or any archived date range), What-if (operator-entered Kp/F10.7/R/S).
- Conditions header: Kp, G/S/R, solar wind speed/Bz/density, flare class, Dst, F10.7, ≥10 MeV protons, ≥2 MeV electrons, GloTEC peak TEC and L1 delay.
- Launch board, launch COA panel (editable insertion/Cd·A/m/exposure), recently launched objects risk list, timeline launch markers; Starlink 2022 replay shows hindsight COAs.
- Six mission-impact areas (GPS/PNT, HF, SATCOM/UHF, LEO drag/custody, charging/SEU, radar/SDA) with severity, action, reasoning and modeled drag numbers.
- 3D globe: ~110 real satellites (SGP4 from CelesTrak) coloured by exposure, GloTEC and OVATION layers, terminator, risk overlays.
- Fleet exposure ranking, drag profile by altitude, operator approve/reject log (recorded, not executed), copyable UNCLASSIFIED mission brief.
- NOAA alerts and per-feed source health, with a partial-data banner.

## User preferences

- GitHub repo `Jvnbell/Spacepower-Hackathon`: push work to the `replit` branch. Merge `replit` into `main` only when the user explicitly asks; never push to other branches.
- Hackathon dataset catalog API key is stored as the `HACKATHON_API_KEY` secret (sent as `X-API-Key` header to `https://spacepower.hackathon.maximus.com/api/datasets/?event_id=1`). Never hardcode it.

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- [Architecture and data flow](README.md#architecture-and-data-flow), [API](README.md#api) and [interpreting the dashboard](README.md#interpreting-the-dashboard)

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
