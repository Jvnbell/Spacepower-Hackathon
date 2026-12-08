<p align="center"><img src="frontend/public/swim-patch.svg" alt="SWIM: Space Weather Impact Modeling patch" width="220"></p>

# Spacepower-Hackathon: Space Weather Impact Modeling

Turns NOAA space weather observations and forecasts into mission impact assessments and launch planning options. The default Mission risk tab pairs the weather assessment with public-data collision avoidance screening; operators can record decisions on mission recommendations and launch options.

Use case: **Space Weather Mission Impact**. *Space weather events can degrade satellite communications, navigation services, sensor performance, and orbital prediction accuracy. Develop capabilities that translate space weather observations and forecasts into actionable mission-impact assessments, enabling operators to anticipate disruptions, mitigate risks, and proactively adjust operations.*

| Use-case verb | Feature |
|---|---|
| Observations | Live NOAA SWPC feeds: Kp, GOES X-ray, protons, electrons, F10.7, DSCOVR/ACE solar wind |
| Forecasts | NOAA 3-day Kp forecast and R/S/G outlook; risk re-assessed at the forecast peak |
| Translate | Rules engine (NOAA Space Weather Scales) plus NRLMSIS 2.1 thermosphere physics for low-orbit assets |
| Mitigate / adjust | Recommended action and reasoning per mission line, approve/reject with an audit log |
| Anticipate | Launch COAs, historical replay (curated storms or custom archive windows), and a what-if mode |

## Run

The same application code deploys two ways from this branch:

| Method | Files | Image |
|---|---|---|
| Docker Compose (laptop, local demo) | `docker-compose.yml`, `Dockerfile-local` | Public `node:26` build stage and `python:3.12-slim` runtime |
| Kubernetes with Helm (DevSecOps pipeline) | `deploy/charts/swim`, `deploy/targets`, `Dockerfile` | Iron Bank nodejs26 build stage and python v3.10.21 runtime |

Both serve the UI and API from a single container on port 8000.

### Docker Compose

Docker (single container, serves UI and API on http://localhost:8000):

```bash
docker compose up --build
```

The image for local use is defined in `Dockerfile-local`, and `docker-compose.yml` points at it. To build it without Compose, name the file explicitly: `docker build -f Dockerfile-local -t swim-local .`

To use local snapshots instead of contacting NOAA, Launch Library 2, or CelesTrak, start the app with `OFFLINE=1 docker compose up`. Build or load the image before disconnecting; the build itself needs dependencies.

The operator brief is deterministic by default. To enable the optional local Ollama service:

```bash
docker compose --profile llm up -d ollama
docker compose --profile llm exec ollama ollama pull llama3.2:3b
LLM_BASE_URL=http://ollama:11434/v1 LLM_MODEL=llama3.2:3b docker compose --profile llm up --build -d
```

With `LLM_BASE_URL` set, **Generate brief** uses the configured OpenAI-compatible endpoint. Set `LLM_MODEL` for that endpoint (default `llama3.2:3b`) and `LLM_API_KEY` if it requires authentication. The request sends assessment facts and mission lines at WATCH or above, and caps output at 400 tokens. The optional Compose Ollama service sets `OLLAMA_CONTEXT_LENGTH` to 8192 by default. If no endpoint is configured, or it is unreachable or does not answer within `LLM_TIMEOUT_S` (default 180 seconds), the app uses its deterministic brief. `OFFLINE=1` does not disable requests to a configured LLM endpoint.

### Kubernetes with Helm

Kubernetes with Helm (chart in `deploy/charts/swim`). The DevSecOps pipeline builds the image from `Dockerfile` (not `Dockerfile-local`) and deploys the chart. Both build stages pull Iron Bank images (nodejs26, python v3.10.21) through the proxy at `registry.uds.orch.rad.spaceforce.mil/ib-proxy/`, which is reachable only from the pipeline network, so the image cannot be built on a machine outside it. To build by hand from inside that network:

```bash
docker build -t <registry>/spacepower-hackathon:0.1.0 .
docker push <registry>/spacepower-hackathon:0.1.0
```

Install the chart:

```bash
helm upgrade --install swim deploy/charts/swim \
  --set image.repository=<registry>/spacepower-hackathon --set image.tag=0.1.0
```

The chart creates a Deployment, a ClusterIP Service on port 8000, a ConfigMap for settings, a PersistentVolumeClaim for the audit log, and an Istio VirtualService for `ingress.host`. On a cluster without Istio add `--set ingress.enabled=false` and reach the app with `kubectl port-forward svc/swim 8000:8000`, then open http://localhost:8000. The `deploy/targets` Kustomize overlays render the same chart per environment (`kustomize build --enable-helm --load-restrictor LoadRestrictionsNone deploy/targets/dev/beta`).

To use the snapshots bundled in the image instead of contacting NOAA, Launch Library 2, or CelesTrak, add `--set config.offline=1`.

The operator brief is deterministic by default. To run the optional Ollama model server in the cluster:

```bash
helm upgrade --install swim deploy/charts/swim --reuse-values --set ollama.enabled=true
```

This adds an Ollama Deployment, Service and model volume, pulls `llm.model` (default `llama3.2:3b`) when the pod starts, and points the app at it. On a disconnected cluster set `ollama.pullModel=false` and pre-load the model volume. To use an external endpoint instead, set `llm.baseUrl`, `llm.model`, and `llm.existingSecret` (a Secret with key `LLM_API_KEY`) if it requires authentication.

The brief behaves as described under Docker Compose; the chart sets `LLM_BASE_URL`, `LLM_MODEL` and `LLM_TIMEOUT_S` from the `llm.*` values.

### Development

Start the API from the repository root. The code must run on both runtimes: Python 3.12 (`Dockerfile-local`) and Python 3.10 (`Dockerfile`).

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
(cd backend && ../.venv/bin/uvicorn app.main:app --reload --port 8000)
```

In another terminal, from the root, start Vite at http://localhost:5173. It proxies `/api` to port 8000. Use Node.js 26 to match the frontend Docker build and CI.

```bash
(cd frontend && npm ci && npm run dev)
```

Run the backend tests from the root with `(cd backend && ../.venv/bin/python -m pytest -q)`.

The Cypress workflow builds and previews the frontend on pushes and pull requests and tests the observed and forecast Kp displays with stubbed API responses. It does not validate live feeds or conjunction predictions.

### Feed configuration

The backend accepts these environment variables. The stock Compose file passes `OFFLINE` through to the `app` service; to set a custom base URL in Docker, add it to the service environment with a Compose override. With Helm, set `config.offline`, `config.swpcBaseUrl`, `config.celestrakBaseUrl` or `config.ll2BaseUrl`.

| Variable | Default | Purpose |
|---|---|---|
| `OFFLINE` | `0` | Set to `1` to use disk snapshots without fetching public feeds |
| `SWPC_BASE_URL` | `https://services.swpc.noaa.gov` | NOAA observations, forecasts, outlook, alerts, Kyoto Dst, and GloTEC |
| `LL2_BASE_URL` | `https://ll.thespacedevs.com/2.3.0` | Launch Library 2 upcoming and recent schedules |
| `CELESTRAK_BASE_URL` | `https://celestrak.org` | Recent and active object elements, SOCRATES close approaches, and the `SpaceData/SW-All.csv` history archive |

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
    Catalog["Bundled fleet TLEs"] --> Assets["Fleet catalog with newer cached elements"]
    Active["CelesTrak active catalog and disk snapshot"] --> Assets
    Assets --> Rules
    Assets --> COLA["SOCRATES or SGP4 screening; launch altitude crowding"]
    SOCRATES["CelesTrak SOCRATES and reduced disk snapshot"] --> COLA
    Active --> COLA
    LaunchFeeds --> COLA
    COLA --> Risk["Mission risk: higher available rating"]
    Rules -->|Satellite weather| Risk
    Planner -->|Launch drag assessment| Risk
    Risk -->|Mission summaries, details, and tracks| UI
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

The audit log defaults to `backend/data/audit/decisions.jsonl`; `AUDIT_LOG` can override the path in the backend process. Docker Compose stores the default path in its named `audit` volume, so decisions survive container replacement as long as the volume is retained. The Helm chart mounts a PersistentVolumeClaim at the same default path for the same purpose.

## Historical replay

Choose a curated GFZ event (Starlink 2022 or Gannon 2024) or a CelesTrak preset from the **Historical replay** menu. To build your own replay, choose **Start (UTC)** and **Days** (1–14) under **Replay any past storm**, then select **Load**. The archive starts in 1957; the end date depends on the local archive. Every day in the chosen window must have usable historical data. The app uses three-hourly Kp/ap and daily F10.7 from observed or interpolated rows, not predicted rows.

CelesTrak presets and custom replays mark the peak Kp and show overall mission risk without a deployment asset. The deployment-specific drag flag and launch COA replay require a scenario with a deployment asset, such as Starlink 2022.

## Mission risk (combined COLA and space weather)

The app opens on **Mission risk**. Pick a satellite on orbit or an upcoming launch; the banner names the selected mission, shows one combined rating (HIGH, MEDIUM, LOW, NONE/NEGLIGIBLE, or NOT ASSESSED) and says in plain language what was found and why. **Details** holds the approach table, methods and thresholds.

- **Combined risk** is the higher available rating from the other-objects and space-weather checks. If one is NOT ASSESSED, the result covers only the other; if neither is assessed, the combined rating is NOT ASSESSED.
- **Other objects, satellites:** uses future rows from the [CelesTrak SOCRATES](https://celestrak.org/SOCRATES/) seven-day list if a usable list covers the tracked fleet and has not expired. The API includes closest-approach time, miss distance, relative speed, and SOCRATES maximum probability when available. Otherwise it screens the next 72 hours against active-satellite TLEs using SGP4, 60-second samples, and closest-approach refinement. That fallback estimates miss distance only and excludes debris and rocket bodies. Both paths ignore pairs with relative speed under 10 m/s.
- **Other objects, launches:** counts active-satellite orbit ranges that overlap the assumed insertion altitude ±25 km. It is a crowding indicator, not a predicted conjunction with the payload, and does not include debris or rocket bodies.
- **Space weather:** compares each satellite's asset rating now and at the three-day Kp forecast peak. Applicable launches use the NRLMSIS drag check over the first 72 hours on orbit with the default insertion assumptions; open **Launch COAs** from **Details** to compare options or override inputs. NOMINAL/WATCH/ELEVATED/HIGH-or-SEVERE map to NONE/LOW/MEDIUM/HIGH.
- **Globe:** shows a public-TLE orbit and color-coded closest-approach locations when available. For launches with available inputs, it shows the site and an illustrative orbit and crowding band, not the actual trajectory. Use **Hide globe** to collapse it.

| Other-objects check | Prototype rating |
|---|---|
| Satellite with SOCRATES probability | **HIGH** if miss distance is <1 km **and** maximum probability is ≥1 in 10,000; **MEDIUM** if only one condition holds; **LOW** for other reported approaches under 5 km; **NONE** if no approach is found in the screened list. |
| Satellite with SGP4 distance only | **HIGH** below 1 km; **MEDIUM** from 1 to <3 km; **LOW** from 3 to <5 km; **NONE** if no approach is found in the screen. |
| Launch altitude crowding | **MEDIUM** for ≥2,000 active satellites, **LOW** for 50–1,999, and **NONE** below 50; no HIGH rating from crowding alone. |

See `backend/app/cola.py` and `backend/app/missions.py`. NONE means nothing met the criteria in the data screened, not that a collision is impossible. When available, **Details** shows method, limits, and time context. Confirm findings against official conjunction messages or the launch provider's screening before acting.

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

0. **Mission risk.** Choose a satellite or upcoming launch, then open **Details**. Compare the other-objects and weather checks and note any unassessed input before interpreting the combined rating.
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

The dashboard polls Live every five minutes and refreshes the Mission risk board, launch list, recent objects, alerts, and source status every 30 minutes. The backend caches NOAA feeds in memory for five minutes and saves successful responses to `backend/data/live_cache/`. The repository includes `dst.json` and a `tec.json` summary: when the live GloTEC index is available, the app fetches its latest map and stores only the summary, not the full grid.

Online, a backend job checks feeds at startup and roughly every 30 minutes, even without an open browser. Launch Library 2 uses a 30-minute cache. CelesTrak recent objects, SOCRATES, the active fleet catalog, and the history archive use two-hour download intervals and 15-minute retry backoff when due. History is also checked on `/api/sources`. The `launch_cache`, `history`, and `cola_cache` directories under `backend/data/` record download timestamps in `meta.json` rather than relying on file modification dates. COLA fixtures are `socrates.json` (reduced to the tracked fleet) and `active.tle.gz`. With `OFFLINE=1` or a failed fetch, the app can use snapshots where usable; an expired SOCRATES list is not used. Refer to each linked provider for its data-use and attribution terms.

## API

`GET /api/health`, `/api/assets`, `/api/live`, `/api/events`, `/api/replay/{event}`, `/api/replay/{event}/{i}`, `/api/decisions` · `POST /api/whatif`, `/api/brief`, `/api/decisions`

| Route | Result |
|---|---|
| `GET /api/missions` | Cached combined board (two-minute backend reuse): generation time, satellite and launch rows with separate other-objects and weather checks, combined rating and rationale, optional approach/track data, and threshold notes |
| `GET /api/launches` | Upcoming launch rows with drag risk when assessable |
| `GET /api/launches/{launch_id}/coa` | Launch COAs, Go/No-Go briefing (`brief`) and exposure series; optional `alt_km` (150–2,000), `exposure_h` (3–240), and `bc` (>0 to 0.2 m²/kg) |
| `GET /api/coa/replay/{event_id}` | Hindsight COAs for an event with a deployment asset, e.g. `starlink-2022` |
| `GET /api/recent-objects` | Matched launch groups with recent-object screening |
| `GET /api/history/range` | CelesTrak archive bounds (`start`, `end`, or `null` if unavailable), `max_days` (14), and `source` |
| `GET /api/sources` | NOAA, launch feed, CelesTrak history, SOCRATES, and active catalog status and provenance |
| `GET /api/alerts` | Recent NOAA alerts and still-valid warnings displayed in Live |

`GET /api/events` lists curated events and available CelesTrak presets. Use `sw-YYYY-MM-DD-N` (for example, `sw-2003-10-28-7`) as the event ID on both replay routes for an `N`-day custom window; an invalid or unavailable window returns `404`. Live assessment `env` includes `dst`, `dst_min_24h`, `dst_time`, and `tec`; these are nullable when the data is unavailable.

## Limitations

- Drag uses a recent average of 3-hour ap inputs for observations, a circular orbit and a fixed ballistic coefficient. It reproduces the direction and timing of the Feb 2022 density rise but underestimates its size (SpaceX reported up to 50% higher drag than previous launches; the model peaks near +14%).
- The deployment asset in the Starlink replay is a synthetic 210 km, 53.2° orbit, not historical TLEs.
- Replays have Kp/ap/F10.7 only. They do not use Dst, GloTEC, or flare and particle observations; geomagnetic impacts on PNT, HF, SATCOM and orbit prediction still apply. A NOMINAL badge beside an unassessed radiation impact does not establish quiet conditions.
- Kyoto Dst is provisional. The GloTEC delay estimate is for an uncorrected vertical GPS L1 path at the peak TEC cell, not a local positioning error or a prediction of scintillation.
- Live, replay, and what-if globes load `/api/assets` when the page opens and propagate TLEs at browser time, not event time. The API prefers a cached active-catalog entry only if it is at least as recent as the bundled fleet TLE; the Mission risk globe can use an older active-catalog entry for the same satellite. Treat both tracks as illustrative and check element epochs.
- Cached inputs can be stale even when a risk panel says “live.” Check timestamps and provenance; the source table does not display every fetch time, and the forecast feed's timestamp may be labeled “obs.”
- The audit log persists decisions, but reloading can restore Approve/Reject controls on an already-decided COA. Check the log rather than inferring a saved decision from the card controls.
- Launch schedules can change, and imprecise dates are placeholders. Insertion altitude, exposure time, and ballistic coefficient are assumptions unless supplied by the operator. Modeled COA feasibility does not verify vehicle performance, range availability, or spacecraft readiness.
- Severity thresholds are prototype values for operator review, not validated operational criteria.

See [docs/BRIEF.md](docs/BRIEF.md) for the problem, users, mission impact and transition plan.
