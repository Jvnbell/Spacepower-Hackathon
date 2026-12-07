# Spacepower-Hackathon: Space Weather Mission Impact

An unclassified hackathon dashboard that translates public NOAA SWPC space-weather data into explainable, qualitative mission-impact screening on an interactive 3D Earth, over a ten-day horizon. The use case it answers is in [`Use Case # 1`](./Use%20Case%20%23%201).

> Hackathon decision support, not an operational warning system. Every impact is screening guidance that needs operator verification.

## Branches

- `replit` — this branch: the Replit-built pnpm/TypeScript app described below. All Replit changes are pushed here only, never to `main`.
- `main` — owned by teammates.

## What it does

- **Current conditions** — observed Kp, current NOAA G/S/R scales, solar-wind speed and Bz, and the latest GOES X-ray flux class.
- **Ten-day timeline** — days 1–3 in 3-hour periods from the NOAA Kp forecast; days 4–10 as daily periods from the 27-day outlook, labelled lower confidence.
- **Mission impacts per period** — six areas rated green / yellow / orange / red / unknown, each with a summary, recommended action and the NOAA-scale reasoning:
  GPS / PNT accuracy, HF communications, SATCOM / UHF scintillation, LEO drag / tracking custody, spacecraft charging / single-event upsets, radar / space domain awareness.
- **3D globe** — day/night terminator, latest OVATION aurora snapshot, and schematic risk markers and orbit rings (illustrative, not tracked satellites).
- **Alerts feed** — NOAA messages from the last 24 hours plus warnings whose `Valid To` time has not passed.
- **Source health** — each NOAA feed is shown as available, stale or unavailable; missing data shows N/A or Unknown, never a nominal value.

## Data sources

Nine free public NOAA SWPC products from `https://services.swpc.noaa.gov`, fetched server-side with no API key and cached for three minutes (`artifacts/api-server/src/lib/noaa.ts`): planetary Kp, 3-day Kp forecast, NOAA scales, alerts, solar-wind plasma and magnetic field, GOES X-rays, OVATION aurora, and the 27-day outlook.

Probabilities NOAA publishes for S and R events are shown as probabilities; they are never turned into forecast S/R levels.

## API

Served under `/api` (spec: `lib/api-spec/openapi.yaml`):

| Endpoint | Returns |
| --- | --- |
| `GET /api/space-weather` | Current conditions, ten-day periods with impacts, alerts, aurora, source status and disclaimer |
| `GET /api/healthz` | `{ "status": "ok" }` |

## Run locally

Requires Node.js 24 and pnpm.

```bash
pnpm install
pnpm --filter @workspace/api-server run dev     # API on $PORT (8080 on Replit)
pnpm --filter @workspace/space-weather run dev  # dashboard; needs PORT and BASE_PATH set
```

On Replit these run as the `artifacts/api-server: API Server` and `artifacts/space-weather: web` workflows.

Checks:

```bash
pnpm --filter @workspace/scripts exec tsx --test ../artifacts/api-server/src/lib/space-weather.test.ts
pnpm run typecheck
pnpm run build
pnpm --filter @workspace/api-spec run codegen   # after editing openapi.yaml
```

## Secrets

The dashboard needs no database, API key or sign-in. The hackathon dataset catalog key is kept as the `HACKATHON_API_KEY` secret (sent as the `X-API-Key` header to `https://spacepower.hackathon.maximus.com/api/datasets/?event_id=1`); the current code does not call the catalog yet. Never hardcode it.

## Layout

| Path | Contents |
| --- | --- |
| `artifacts/space-weather/` | React + Vite dashboard: globe, timeline, impact panel, alerts, sources |
| `artifacts/api-server/` | Express 5 API: NOAA fetch/cache, snapshot assembly, impact rules, tests |
| `artifacts/mockup-sandbox/` | Replit component preview server |
| `lib/api-spec/` | OpenAPI spec and Orval config |
| `lib/api-client-react/`, `lib/api-zod/` | Generated React Query hooks and Zod schemas |
| `lib/db/` | Drizzle/PostgreSQL package (not used by the dashboard) |
| `replit.md` | Notes for the Replit agent |
