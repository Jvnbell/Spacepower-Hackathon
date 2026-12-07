# Spacepower-Hackathon: Space Weather Mission Impact

An unclassified hackathon dashboard that translates public NOAA SWPC space-weather data into explainable, qualitative mission-impact screening on an interactive 3D Earth, over a ten-day horizon. The use case it answers is in [`Use Case # 1`](./Use%20Case%20%23%201).

> Hackathon decision support, not an operational warning system. Every impact is screening guidance that needs operator verification.

## Branches

- `main` — the shared branch. The Replit app is merged here from `replit` on request.
- `replit` — where the Replit-built pnpm/TypeScript app is developed.

## What it does

Three modes run through the same impact rules and drag model, so results are directly comparable:

- **Live** — ten-day timeline: days 1–3 in 3-hour periods from the NOAA Kp forecast; days 4–10 as daily periods from the 27-day outlook, labelled lower confidence.
- **Replay** — re-runs archived observed Kp/ap and F10.7 (CelesTrak SW-All.csv, 1957–present) through the mission rules. Curated events: Starlink Group 4-7 loss (Feb 2022), Gannon storm (May 2024), Halloween storms (Oct 2003), St. Patrick's Day storm (Mar 2015), or any custom window up to 14 days. Each replay computes a key finding; for Starlink 2022 the 210 km deployment orbit is flagged DEGRADED drag 15.2 h before launch while NOAA's headline level was still G0, and hindsight courses of action show what the options were.
- **What-if** — operator-entered Kp, F10.7, R, S and optional electron flux; impacts and fleet exposure update immediately. Not a forecast.
- **Launch planning** (in Live) — real upcoming launches from Launch Library 2 on a launch board, screened for the first 72 h after deployment against the forecast. Pick a launch to get ranked courses of action (COAs), each with actions and tradeoffs: proceed as planned, the earliest slip that brings drag risk down to Watch, the lowest raised insertion that does, or proceed with drag mitigations (low-drag attitude, orbit raising within 24 h). Insertion altitude, ballistic coefficient (Cd·A/m) and exposure hours are editable. Launches past the forecast horizon and non-LEO launches are labelled, not scored. Objects launched in the last 30 days (CelesTrak) are screened for the next 72 h against today's drag, using each object's observed decay rate. Launch markers appear on the timeline.

Across all modes:

- **Conditions** — observed Kp, NOAA G/S/R, solar wind speed/Bz/density (real-time L1, active spacecraft), GOES flare class, Kyoto Dst (latest and 24 h minimum), F10.7, ≥10 MeV protons, ≥2 MeV electrons (GEO charging alert at 1,000 pfu), GloTEC peak TEC and GPS L1 delay.
- **Mission impacts per period** — six areas rated green / yellow / orange / red / unknown, each with a summary, recommended action and the NOAA-scale reasoning: GPS / PNT accuracy, HF communications, SATCOM / UHF scintillation, LEO drag / tracking custody, spacecraft charging / single-event upsets, radar / space domain awareness.
- **Thermosphere drag model** — NRLMSIS 2.1, the Naval Research Laboratory's standard empirical atmosphere, driven by F10.7, its 81-day mean and ap. `artifacts/api-server/scripts/generate_nrlmsis_table.py` runs the official NRL code (pymsis) offline and writes an orbit-averaged density table (altitude 120–1000 km × F10.7 × 81-day F10.7 × ap, averaged over longitude/local time, latitude ±60° and season); the server interpolates it, with no Python at runtime. Interpolation stays within 2% of direct pymsis values. Gives density increase vs quiet (ap 7), along-track error after 24 h, decay rate and orbital lifetime at 250/400/550 km, per satellite and per COA. A screening estimate, not orbit determination.
- **Real satellites on the 3D globe** — ~110 public CelesTrak element sets (stations, GPS, weather, Starlink sample, GEO) propagated client-side with SGP4 and coloured by their exposure for the selected period; click for details. GloTEC TEC and OVATION aurora layers, day/night terminator.
- **Fleet exposure** — satellites ranked by severity, with driver (drag, PNT, charging/SATCOM) and drag numbers.
- **Operator decisions** — approve/reject each recommendation or COA with operator name and note; stored in an append-only PostgreSQL log. Decisions are recorded, never executed.
- **Mission brief** — copyable plain-text UNCLASSIFIED brief for the current mode and period, including the selected launch's COAs (or the replay's hindsight COAs).
- **Alerts feed and source health** — NOAA messages from the last 24 h plus unexpired warnings; every feed shown as available, stale or unavailable. Missing data shows N/A or Unknown, never a nominal value.

## Data sources

All public and free, fetched server-side with no API key:

- NOAA SWPC (`https://services.swpc.noaa.gov`, cached 3 minutes): planetary Kp, 3-day Kp forecast, NOAA scales, alerts, real-time solar wind plasma and magnetic field, GOES X-rays, protons and electrons, OVATION aurora, 27-day outlook, Kyoto Dst, F10.7 flux, GloTEC.
- CelesTrak (cached on disk because CelesTrak refuses repeat downloads within 2 hours): GP element sets and the last-30-days launch group (3 h), SW-All.csv space weather history (24 h).
- Launch Library 2 by The Space Devs (`https://ll.thespacedevs.com/2.3.0`, free tier about 15 requests/hour): upcoming and previous launches, cached on disk for 1 h. LL2 does not publish insertion altitudes, so each launch uses an assumed orbit by type (VLEO 250 km, LEO 400 km, SSO/polar 500 km, Starlink 280 km; unknown orbits 400 km, marked low confidence), which the operator can override.

Probabilities NOAA publishes for S and R events are shown as probabilities; they are never turned into forecast S/R levels.

## API

Served under `/api` (spec: `lib/api-spec/openapi.yaml`):

| Endpoint | Returns |
| --- | --- |
| `GET /api/space-weather` | Current conditions, ten-day periods with impacts and drag profile, TEC, fleet exposure, alerts, aurora, source status and disclaimer |
| `GET /api/satellites` | Sample fleet with orbital regime and OMM elements |
| `GET /api/replay/events` | Curated storms and archive date range |
| `GET /api/replay?event=…` or `?start=YYYY-MM-DD&days=N` | Replay periods, impacts, exposure, key finding and limitations |
| `POST /api/whatif` | Impacts and exposure for `{kp, f107, r, s, electronFlux?}` |
| `GET /api/launches` | Launch board (upcoming launches with 72 h drag screen), recently launched objects, launch feed health, forecast coverage |
| `GET /api/launches/coa?id=…&altKm=&ballistic=&exposureH=` | Ranked courses of action for one upcoming launch |
| `GET` / `POST /api/decisions` | Operator decision log |
| `GET /api/healthz` | `{ "status": "ok" }` |

## Run locally

Use Node.js 24 (the Replit runtime), pnpm and the workspace lockfile. No API key or sign-in is needed. PostgreSQL is needed only for the operator decision log (`DATABASE_URL`); everything else works without it.

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/db run push   # once, creates the decisions table (needs DATABASE_URL)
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

Open <http://localhost:24426>. The browser makes same-origin `/api` requests: the Replit router forwards them in managed deployments, and the proxy above does so locally. `pnpm --filter @workspace/space-weather run dev` alone does not proxy the API. On Replit, use the managed workflows `artifacts/api-server: API Server` and `artifacts/space-weather: web` instead.

### Configuration and checks

| Variable | Used by | Purpose |
|---|---|---|
| `PORT` | API startup, Vite dev/build/preview | Required. Run the API and UI on different ports; Replit uses `8080` and `24426`, respectively. |
| `BASE_PATH` | Vite dev/build/preview | Required. Use `/` for root hosting; this does not change the client's `/api` routes. |
| `DATABASE_URL` | API decision log | Needed only for `GET`/`POST /api/decisions`. |
| `LOG_LEVEL` | API logger | Optional; defaults to `info`. |
| `NODE_ENV` | API logger, Vite config | The API dev script sets `development`; Replit sets `production` for its deployed API. Vite's Replit-only development plugins also require `REPL_ID`. |

```sh
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/*.test.ts
pnpm run typecheck
PORT=24426 BASE_PATH=/ pnpm run build
pnpm --filter @workspace/api-spec run codegen   # after editing openapi.yaml
```

The build creates the API bundle at `artifacts/api-server/dist/index.mjs` and frontend static files in `artifacts/space-weather/dist/public`. Serve the frontend and the API under the same origin with `/api` routed to Express. The API needs outbound HTTPS access to the public NOAA SWPC and CelesTrak feeds. CelesTrak responses are kept in an on-disk cache and reused if a refresh fails; NOAA feeds have no offline fixtures.

## Architecture and data flow

```mermaid
flowchart LR
    NOAA["Public NOAA SWPC feeds"] --> Feeds["Express API: fetch, normalize, check freshness"]
    CT["CelesTrak: GP elements, last-30-days, SW-All history"] --> Feeds
    LL2["Launch Library 2: launches"] --> Feeds
    Feeds <--> Cache["3-minute memory cache + CelesTrak disk cache"]
    Feeds --> Engine["Mission impact rules + NRLMSIS 2.1 drag + fleet exposure + launch COAs"]
    Engine --> Live["GET /api/space-weather (live)"]
    Engine --> Replay["GET /api/replay (history)"]
    Engine --> WhatIf["POST /api/whatif"]
    Engine --> Launch["GET /api/launches, /api/launches/coa"]
    DB[("PostgreSQL decision log")] <--> Dec["GET/POST /api/decisions"]
    Spec["OpenAPI spec"] --> Client["Generated React Query client"]
    Live --> Client
    Replay --> Client
    WhatIf --> Client
    Launch --> Client
    Dec --> Client
    Client --> Dashboard["React dashboard: modes, globe with SGP4 satellites, timeline, impacts, fleet, decisions, brief"]
```

- `artifacts/api-server/src/lib/noaa.ts` fetches and normalizes the NOAA feeds. Feed failures are isolated; stale or unavailable inputs remain explicit, not replaced with fabricated values.
- `space-weather.ts` assembles the live ten-day periods; `history.ts` and `whatif.ts` build replay and what-if periods. All three use `mission-impacts.ts` (severity, reasoning, suggested checks), `thermosphere.ts` (NRLMSIS 2.1 drag) and `exposure.ts` (per-satellite exposure), so results are comparable. `launches.ts` loads the launch feeds and `coa.ts` scores courses of action with the same drag model.
- `artifacts/space-weather/src/` renders the dashboard, propagates satellites with SGP4 in the browser, and refreshes the live snapshot every three minutes.

## Interpreting the dashboard

- **Days 1–3:** three-hour Kp periods. **Days 4–10:** lower-confidence daily maximum Kp from the 27-day outlook. Radio and radiation probabilities are not deterministic R/S levels.
- **G scale from Kp:** each whole Kp value covers its minus, neutral and plus thirds, so Kp 5− (4.67) is G1 and 6− is G2; NOAA assigns 9− to G4, and only 9o is G5.
- **Replay** is hindsight on archived observations applied to today's sample fleet; the Starlink 2022 orbit is a synthetic 210 km shell. **What-if** results are not forecasts.
- **Drag numbers** use orbit-averaged NRLMSIS 2.1 density: a screening estimate. Verify with orbit determination.
- **Drag severity** scores the 24 h unmodeled along-track error (1 / 5 / 25 km for Watch / Degraded / Severe), capped by the density increase over quiet (under 5% is nominal). Prototype thresholds.
- **Launch COAs** use the worst 9-hour mean ap in the exposure window. A COA is recommended by lowest severity, then lowest cost (proceed, mitigate, slip ≤24 h, raise insertion, slip >24 h). Windows that reach days 4–10 are marked lower confidence; a window with missing Kp is not assessed.
- OVATION is the latest short-term snapshot, not a ten-day aurora forecast.
- The alert feed shows recent messages and still-valid timed messages. Verify cancellations and current guidance with NOAA.
- Suggested checks and approve/reject decisions require operator judgment; decisions are recorded, never executed. This is not an operational warning system.

## Secrets

No API key or sign-in is needed. PostgreSQL (`DATABASE_URL`) stores only the operator decision log; run `pnpm --filter @workspace/db run push` once to create the table. The hackathon dataset catalog key is kept as the `HACKATHON_API_KEY` secret (sent as the `X-API-Key` header to `https://spacepower.hackathon.maximus.com/api/datasets/?event_id=1`); the current code does not call the catalog yet. Never hardcode it.

## Layout

| Path | Contents |
| --- | --- |
| `artifacts/space-weather/` | React + Vite dashboard: modes, globe with SGP4 satellites, timeline, impacts, fleet, decisions, brief |
| `artifacts/api-server/` | Express 5 API: NOAA/CelesTrak fetch and cache, NRLMSIS 2.1 table and generator, exposure, replay, what-if, launches and COAs, decisions, tests |
| `artifacts/mockup-sandbox/` | Replit component preview server |
| `lib/api-spec/` | OpenAPI spec and Orval config |
| `lib/api-client-react/`, `lib/api-zod/` | Generated React Query hooks and Zod schemas |
| `lib/db/` | Drizzle/PostgreSQL schema (operator decision log) |
| `replit.md` | Notes for the Replit agent |
