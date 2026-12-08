<p align="center"><img src="frontend/public/swim-patch.svg" alt="SWIM: Space Weather Impact Modeling patch" width="220"></p>

# Spacepower-Hackathon: Space Weather Impact Modeling

Turns NOAA space weather observations and forecasts into mission impact assessments and launch planning options, with reasoning and an operator approve/reject step.

Use case: **Space Weather Mission Impact**. *Space weather events can degrade satellite communications, navigation services, sensor performance, and orbital prediction accuracy. Develop capabilities that translate space weather observations and forecasts into actionable mission-impact assessments, enabling operators to anticipate disruptions, mitigate risks, and proactively adjust operations.*

| Use-case verb | Feature |
|---|---|
| Observations | Live NOAA SWPC feeds: Kp, GOES X-ray, protons, electrons, F10.7, DSCOVR/ACE solar wind |
| Forecasts | NOAA 3-day Kp forecast and R/S/G outlook; risk re-assessed at the forecast peak |
| Translate | Rules engine (NOAA Space Weather Scales) plus NRLMSIS 2.1 thermosphere physics for low-orbit assets |
| Mitigate / adjust | Recommended action and reasoning per mission line, approve/reject with an audit log |
| Anticipate | Launch COAs, historical replay (curated storms or custom archive windows), and a what-if mode |

## Run

Docker (single container, serves UI and API on http://localhost:8000):

```bash
docker compose up --build
```

To use local snapshots instead of contacting NOAA, Launch Library 2, or CelesTrak, start the app with `OFFLINE=1 docker compose up`. Build or load the image before disconnecting; the build itself needs dependencies.

The operator brief is deterministic by default. To enable the optional local Ollama service:

```bash
docker compose --profile llm up -d ollama
docker compose --profile llm exec ollama ollama pull llama3.2:3b
LLM_BASE_URL=http://ollama:11434/v1 LLM_MODEL=llama3.2:3b docker compose --profile llm up --build -d
```

With `LLM_BASE_URL` set, **Generate brief** uses the configured OpenAI-compatible endpoint. Set `LLM_MODEL` for that endpoint and `LLM_API_KEY` if it requires authentication. If no endpoint is configured, or the endpoint is unreachable or does not answer within `LLM_TIMEOUT_S` (default 180 seconds), the app uses its deterministic brief. `OFFLINE=1` does not disable requests to a configured LLM endpoint.

For development, start the API from the repository root (the Docker build uses Python 3.12):

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
(cd backend && ../.venv/bin/uvicorn app.main:app --reload --port 8000)
```

In another terminal, from the root, start Vite at http://localhost:5173. It proxies `/api` to port 8000. Use Node.js 20.19 or later on the 20.x line, or Node.js 22.12 or later.

```bash
(cd frontend && npm ci && npm run dev)
```

Run the backend tests from the root with `(cd backend && ../.venv/bin/python -m pytest -q)`.

### Feed configuration

The backend accepts these environment variables. The stock Compose file passes `OFFLINE` through to the `app` service; to set a custom base URL in Docker, add it to the service environment with a Compose override.

| Variable | Default | Purpose |
|---|---|---|
| `OFFLINE` | `0` | Set to `1` to use disk snapshots without fetching public feeds |
| `SWPC_BASE_URL` | `https://services.swpc.noaa.gov` | NOAA observations, forecasts, outlook, alerts, Kyoto Dst, and GloTEC |
| `LL2_BASE_URL` | `https://ll.thespacedevs.com/2.3.0` | Launch Library 2 upcoming and recent schedules |
| `CELESTRAK_BASE_URL` | `https://celestrak.org` | Recently launched object elements and the `SpaceData/SW-All.csv` history archive |

## Architecture and data flow

```mermaid
flowchart LR
    NOAA["NOAA SWPC observations, forecasts, alerts, Kyoto Dst, and GloTEC"] --> Feeds["NOAA feed loader and disk snapshots"]
    LaunchData["Launch Library 2 and CelesTrak"] --> LaunchFeeds["Launch feed loader and disk snapshots"]
    Feeds --> Rules["Mission impact rules and NRLMSIS drag model"]
    Feeds --> Planner["Launch COA planner and recent-object screening"]
    LaunchFeeds --> Planner
    Replay["GFZ replay fixtures"] --> Rules
    Replay --> Planner
    History["CelesTrak SW-All.csv archive and local snapshot"] -->|Custom and preset replays| Rules
    Catalog["Public TLE catalog"] --> Rules
    UI["React / Cesium dashboard"] -->|What-if inputs| Rules
    UI -->|Launch selection and overrides| Planner
    Planner -->|Options and object risks| UI
    Rules -->|Assessments| UI
    Rules --> Brief["Deterministic brief or optional LLM"]
    Brief --> UI
    UI -->|Operator approve / reject| Decisions["Decisions API"]
    Decisions --> Audit["Append-only JSONL audit log"]
    Audit -->|Recent decisions via API| UI
```

The same mission rules assess live conditions, historical replay, and what-if inputs. At the live forecast peak, the API substitutes forecast Kp and derived ap while keeping the other weather inputs from the current assessment. Dst and GloTEC provide context only: neither changes severity, and neither is forecast or simulated for forecast-peak or what-if assessments. The launch planner uses the drag model to compare launch windows and insertion options independently of mission severity. Brief generation summarizes the mission assessment; it does not change the severity rules. Decisions record the operator's response and do not execute recommendations.

The audit log defaults to `backend/data/audit/decisions.jsonl`; `AUDIT_LOG` can override the path in the backend process. Docker Compose stores the default path in its named `audit` volume, so decisions survive container replacement as long as the volume is retained.

## Historical replay

Choose a curated GFZ event (Starlink 2022 or Gannon 2024) or a CelesTrak preset from the **Historical replay** menu. To build your own replay, choose **Start (UTC)** and **Days** (1–14) under **Replay any past storm**, then select **Load**. The archive starts in 1957; the end date depends on the local archive. Every day in the chosen window must have usable historical data. The app uses three-hourly Kp/ap and daily F10.7 from observed or interpolated rows, not predicted rows.

CelesTrak presets and custom replays mark the peak Kp and show overall mission risk without a deployment asset. The deployment-specific drag flag and launch COA replay require a scenario with a deployment asset, such as Starlink 2022.

## Mission risk (combined COLA and space weather)

The app opens on **Mission risk**. Pick a satellite on orbit or an upcoming launch; the banner names the selected mission, shows one combined rating (HIGH, MEDIUM, LOW, NONE/NEGLIGIBLE, or NOT ASSESSED) and says in plain language what was found and why. **Details** holds the approach table, methods and thresholds.

- **Combined risk** is the higher of two checks: other objects and space weather. A check with no data reads NOT ASSESSED, never NONE.
- **Other objects, satellites:** the [CelesTrak SOCRATES](https://celestrak.org/SOCRATES/) 7-day close-approach list (miss distance and maximum probability) when it is reachable or cached. Otherwise the app propagates the satellite against the CelesTrak active-satellite catalog with SGP4 for 72 h. That fallback gives miss distance only, no collision probability, and does not include debris or rocket bodies. Docked and formation-flying objects (relative speed under 10 m/s) are ignored.
- **Other objects, launches:** no orbit exists before launch, so no intersect is predicted. The app counts active satellites crossing the assumed insertion altitude within 25 km. This crowding rating is capped at MEDIUM.
- **Space weather:** satellites use the existing mission lines now and at the 3-day forecast peak; launches use the NRLMSIS drag check over the first 72 h on orbit. NOMINAL/WATCH/ELEVATED/HIGH-or-SEVERE map to NONE/LOW/MEDIUM/HIGH.
- **Globe:** shown by default under the Details button, with a Hide globe control. For a satellite it draws the next orbit from the public TLE and a dot where each predicted close approach happens, colored by that approach's level. For a launch it draws the launch site and an illustrative first orbit at the assumed altitude and inclination, shaded as the band where crowding is checked; the real trajectory is not published.
- **Thresholds** (in `backend/app/cola.py` and `backend/app/missions.py`) are prototype screening values. This is not a substitute for official conjunction data messages or a launch provider's collision-avoidance screening.

SOCRATES and the active catalog are cached in `backend/data/cola_cache/` and refreshed at most every 2 hours, the shortest interval CelesTrak allows for repeat downloads. The bundled snapshot is dated; the Details panel and `/api/sources` show its download time.

## Launch COAs

**Launch COAs** opens by default with the Starlink Group 4-7 replay selected. Choose an upcoming launch to see its Kp exposure timeline, ranked options, and assumptions. For applicable upcoming launches, you can override insertion altitude, exposure time before orbit raising (default 72 h), and ballistic coefficient. Approve or reject a feasible option to record the decision in the audit log.

- **COA-1:** proceed as planned. **COA-2:** search in 3-hour steps, up to seven days and within the forecast horizon, for the first window at WATCH or below. **COA-3:** look for a higher insertion altitude that reaches WATCH or below without changing the launch time. **COA-4:** proceed assuming a low-drag attitude halves the ballistic coefficient, with orbit raising within 24 h. The planner ranks feasible options by lowest modeled severity, then by a fixed cost order.
- **Drag assessment:** the planner uses the worst rolling mean of up to three 3-hour ap values in the exposure window. NRLMSIS 2.1 estimates density relative to quiet conditions, and the planner scores it with 24-hour unmodeled along-track error. Launch-day NOAA radio blackout and radiation probabilities, when available, are shown separately and do not affect the drag ranking.
- **Forecast coverage:** the 3-day NOAA Kp forecast is extended with daily values from the 27-day NOAA outlook at lower confidence. The planner does not score launches whose exposure window falls outside the available series or whose orbit is classified as not having extended low-altitude exposure. The Starlink COA replay uses archived GFZ observations as a hindsight forecast, not a forecast available before launch.
- **Recently launched objects:** CelesTrak GP elements for objects launched in the last 30 days are grouped by international launch designator and matched to Launch Library 2 recent launches. For the lowest tracked object in a group below 700 km perigee, the planner scales TLE-derived decay by the forecast-to-current density ratio when the next 72 h are covered. This is a custody and decay screening estimate, not a precise reentry prediction.


### Go/No-Go briefing and mission phases

Each launch, including the Starlink replay, opens with a space weather Go/No-Go call. The **Go/No-Go** column in the launch table shows the same call.

- **Commit criteria:** navigation and tracking (forecast G-scale, plus R3+ flares), range comms and telemetry (R-scale, G3+ scintillation, NOAA R1–R2/R3+ odds), avionics single-event upsets (S-scale, NOAA S1+ odds), insertion-orbit drag (the COA-1 drag evaluation), and spacecraft charging for GTO, GEO, MEO and HEO missions (≥2 MeV electrons). GO covers NOMINAL and WATCH, CAUTION is ELEVATED, and NO-GO is HIGH or worse. These thresholds are planning defaults, not a range's published launch commit criteria.
- **Checkpoints:** L-24h, L-3h and L-0. For upcoming launches every checkpoint shows the call projected from the current data. In the Starlink replay each checkpoint uses archived Kp up to that time, held constant afterward: GO at L-24h and NO-GO at L-3h.
- **Phases:** ascent (T+0 to 10 min), separation and first contact (to T+2 h), early orbit and checkout (to the end of the exposure window), and orbit raising (48 h after that, showing the drag if raising slips). Transfer orbits replace the last two phases with transfer and checkout. Each phase lists its hazards, worst driver and action.
- GOES X-ray and proton readings count for 24 h, and NOAA daily odds cover only the 3-day outlook. Outside those limits, the affected criteria show NOT ASSESSED.

## Mission lines

| Mission | Driver | Model |
|---|---|---|
| PNT (GPS) | Kp / G scale, X-ray flux / R scale | NOAA Space Weather Scales |
| HF communications | X-ray flux (R scale), protons (polar cap absorption), Kp | NOAA Space Weather Scales |
| SATCOM / GEO health | >=2 MeV electrons (charging), Kp (scintillation, surface charging), protons (S scale) | NOAA alert thresholds and Space Weather Scales |
| Sensors / payload health | Protons (S scale), electrons | NOAA Space Weather Scales |
| Orbit prediction & custody | ap, F10.7 to thermospheric density per asset altitude | NRLMSIS 2.1 (`pymsis`), circular-orbit decay, along-track error growth |
| Human spaceflight | Protons (S scale) | NOAA Space Weather Scales |

Severity levels: NOMINAL, WATCH, ELEVATED, HIGH, SEVERE.

## Demo script (3 minutes)

1. **Launch COAs → Starlink Group 4-7.** Compare the HIGH risk of proceeding as planned with the slip and higher-insertion options. Select an upcoming launch to review its forecast coverage and check the recently launched objects table.
2. **Historical replay → Starlink Group 4-7 (Feb 2022).** Press Play. The 210 km deployment orbit turns HIGH at 09:00Z, 9.2 h before the 18:13Z launch. The NOAA scale level at the flag was only G1; the tool shows what G1 means for a 210 km orbit.
3. **Live (NOAA).** Review current conditions, forecast peak, lead time, and the risk at the forecast peak. The conditions bar shows Dst in nT and peak TEC in TECU when available. Open **Why?** on the PNT card for the GloTEC peak location and estimated uncorrected GPS L1 vertical range delay.
4. **What-if.** Drag Kp to 8 and pick an X1 flare: PNT, HF and orbit lines escalate and the brief rewrites itself.
5. **Approve / Reject** a mission recommendation or a feasible launch option to write the decision to the append-only audit log.

## Data (all public, unclassified)

| Data | Source |
|---|---|
| Live space weather | NOAA SWPC observations, Kp forecast, 27-day outlook, and alerts (`services.swpc.noaa.gov`) |
| Curated historical Kp, ap, F10.7 | GFZ Potsdam (`kp.gfz-potsdam.de`) via `backend/scripts/fetch_archive.py` |
| Asset orbits | Public TLEs via `backend/scripts/fetch_assets.py`, replaced by newer element sets from the cached CelesTrak active catalog |
| Thermosphere | NRLMSIS 2.1 through `pymsis` |
| Historical presets and custom replay | [CelesTrak SW-All.csv](https://celestrak.org/SpaceData/SW-All.csv): three-hourly Kp/ap and daily F10.7 since 1957 |
| Storm-time index | Kyoto World Data Center quicklook Dst (provisional), [via NOAA SWPC](https://services.swpc.noaa.gov/products/kyoto-dst.json): latest hourly reading and minimum over the last 24 readings |
| Ionosphere (GPS context) | [NOAA SWPC GloTEC](https://services.swpc.noaa.gov/products/glotec/geojson_2d_urt.json): peak and median vertical TEC, peak location, and estimated GPS L1 vertical range delay |
| Upcoming and recent launches | Launch Library 2 (`ll.thespacedevs.com`) |
| Recently launched objects | CelesTrak GP `GROUP=last-30-days` |
| Close approaches | [CelesTrak SOCRATES](https://celestrak.org/SOCRATES/) `sort-minRange.csv`; fallback: CelesTrak GP `GROUP=active` with own SGP4 screening |

The dashboard requests live assessments every five minutes. The backend caches NOAA feeds in memory for five minutes and saves successful responses to `backend/data/live_cache/`. The repository includes `dst.json` and a `tec.json` summary: when the live GloTEC index is available, the app fetches its latest map and stores only the summary, not the full grid. Launch Library 2 and CelesTrak object responses are stored in `backend/data/launch_cache/` and reused for 30 minutes and two hours, respectively, before another online fetch. While online, the API also refreshes expired feeds every 30 minutes in the background, and the dashboard reloads the mission, launch and source panels every 30 minutes. Each cache folder records download times in `meta.json`, so bundled snapshots show their real age after a clone or image build.

The bundled CelesTrak history snapshot is at `backend/data/history/SW-All.csv`. When `/api/sources` is requested online, the backend attempts to refresh it if the file is missing or at least 2 hours old; the background refresh does the same. If a fetch fails or `OFFLINE=1`, the app uses local snapshots when available. The **Data sources** panel shows provenance; cached observations, launch times, and forecasts may be stale. Refer to each linked provider for its data-use and attribution terms.

## API

`GET /api/health`, `/api/assets`, `/api/live`, `/api/events`, `/api/replay/{event}`, `/api/replay/{event}/{i}`, `/api/decisions` · `POST /api/whatif`, `/api/brief`, `/api/decisions`

| Route | Result |
|---|---|
| `GET /api/launches` | Upcoming launch rows with drag risk when assessable |
| `GET /api/launches/{launch_id}/coa` | Launch COAs, Go/No-Go briefing (`brief`) and exposure series; optional `alt_km` (150–2,000), `exposure_h` (3–240), and `bc` (>0 to 0.2 m²/kg) |
| `GET /api/coa/replay/{event_id}` | Hindsight COAs for an event with a deployment asset, e.g. `starlink-2022` |
| `GET /api/recent-objects` | Matched launch groups with recent-object screening |
| `GET /api/history/range` | CelesTrak archive bounds (`start`, `end`, or `null` if unavailable), `max_days` (14), and `source` |
| `GET /api/sources` | NOAA, launch feed, and CelesTrak history status and provenance |
| `GET /api/alerts` | Recent NOAA alerts and still-valid warnings displayed in Live |

`GET /api/events` lists curated events and available CelesTrak presets. Use `sw-YYYY-MM-DD-N` (for example, `sw-2003-10-28-7`) as the event ID on both replay routes for an `N`-day custom window; an invalid or unavailable window returns `404`. Live assessment `env` includes `dst`, `dst_min_24h`, `dst_time`, and `tec`; these are nullable when the data is unavailable.

## Limitations

- Drag uses a recent average of 3-hour ap inputs for observations, a circular orbit and a fixed ballistic coefficient. It reproduces the direction and timing of the Feb 2022 density rise but underestimates its size (SpaceX reported up to 50% higher drag than previous launches; the model peaks near +14%).
- The deployment asset in the Starlink replay is a synthetic 210 km, 53.2° orbit, not historical TLEs.
- Replays have Kp/ap/F10.7 only. They do not use Dst, GloTEC, or flare and particle observations; geomagnetic impacts on PNT, HF, SATCOM and orbit prediction still apply.
- Kyoto Dst is provisional. The GloTEC delay estimate is for an uncorrected vertical GPS L1 path at the peak TEC cell, not a local positioning error or a prediction of scintillation.
- Asset positions on the globe use the bundled TLE catalog propagated to the current time, even during replays.
- Launch schedules can change, and imprecise dates are placeholders. Insertion altitude, exposure time, and ballistic coefficient are assumptions unless supplied by the operator. Modeled COA feasibility does not verify vehicle performance, range availability, or spacecraft readiness.
- Severity thresholds are prototype values for operator review, not validated operational criteria.

See [docs/BRIEF.md](docs/BRIEF.md) for the problem, users, mission impact and transition plan.
