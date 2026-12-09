<p align="center"><img src="frontend/public/swim-patch.svg" alt="SWIM: Space Weather (and Object) Impact Modeling patch" width="220"></p>

# Spacepower-Hackathon: Space Weather (and Object) Impact Modeling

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
| Kubernetes (Helm or Kustomize rendering the Helm chart) | `deploy/charts/swim`, `deploy/targets`, `Dockerfile` | Iron Bank nodejs26 build stage and Python v3.10.21 runtime |

Both build the frontend with `npm ci` using the root workspace lockfile, then copy `frontend/dist` into the runtime image. Both serve the UI and API from a single container on port 8000 and define an exec-form (JSON-array) Docker `HEALTHCHECK` against `http://localhost:8000/api/health`. Kubernetes uses the chart's separate startup, readiness, and liveness probes.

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

For a Kubernetes deployment, build and publish the image from `Dockerfile` (not `Dockerfile-local`) in an environment with access to the UDS Iron Bank proxy at `registry.uds.orch.rad.spaceforce.mil/ib-proxy/`. Both stages pull their base images through that proxy. Set `REGISTRY` to your target registry and repository prefix:

```bash
docker build -t "${REGISTRY}/spacepower-hackathon:0.1.0" .
docker push "${REGISTRY}/spacepower-hackathon:0.1.0"
```

Install the chart in a dedicated namespace:

```bash
helm upgrade --install swim deploy/charts/swim \
  --namespace swim --create-namespace \
  --set image.repository="${REGISTRY}/spacepower-hackathon" --set-string image.tag=0.1.0
```

The chart creates a Deployment, a ClusterIP Service on port 8000, a ConfigMap, a ServiceAccount, an audit PVC, and an Istio VirtualService by default. The VirtualService uses `ingress.host` and `ingress.gateway`. On a cluster without Istio, add `--set ingress.enabled=false` to the install command, run `kubectl -n swim port-forward svc/swim 8000:8000`, then open http://localhost:8000. The app probes use `/api/health`.

To use the snapshots bundled in the image instead of contacting NOAA, Launch Library 2, or CelesTrak, add `--set config.offline=1`.

The operator brief is deterministic by default. To run the optional Ollama model server in the cluster:

```bash
helm upgrade swim deploy/charts/swim --namespace swim --reuse-values --set ollama.enabled=true
```

This adds an Ollama Deployment, Service and model volume, pulls `llm.model` (default `llama3.2:3b`) when the pod starts, and points the app at it unless `llm.baseUrl` is set. On a disconnected cluster set `ollama.pullModel=false` and pre-load the model volume. To use an external endpoint instead, leave `ollama.enabled=false` and set `llm.baseUrl` and `llm.model`; if it requires authentication, set `llm.existingSecret` to a Secret in the release namespace with key `LLM_API_KEY`.

The brief behaves as described under Docker Compose; the chart sets `LLM_BASE_URL`, `LLM_MODEL` and `LLM_TIMEOUT_S` from the `llm.*` values.

Set overrides with `--set` or a values file (`-f`); see the [chart defaults](deploy/charts/swim/values.yaml). `autoscaling.enabled=true` renders a HorizontalPodAutoscaler with configurable replica bounds and CPU target. Keep a single app replica with the default persistence: the audit log is one file on a ReadWriteOnce volume, not a multi-replica audit store.

#### Kustomize targets

`deploy/targets/dev/` contains `beta`, `staging`, `uds-beta`, and `uds-staging`. Each renders the same chart with its release name, ingress host, and image pull secret; the UDS variants select the Istio tenant gateway. For example:

```bash
kustomize build --enable-helm --load-restrictor LoadRestrictionsNone deploy/targets/dev/uds-beta
```

The rendered manifests use the placeholder image `app:0.1.0` and do not set a namespace. The deployment pipeline must supply both the published image reference and the target namespace before applying them. It must also provide the referenced pull secret (`uds-registry-secret`) and, when ingress is enabled, the Istio resources.

#### Deployment verification and limitations

- [QA at `53fa7d4`](https://github.com/Jvnbell/Spacepower-Hackathon/commit/53fa7d4cbc33dac363d588a0cc452932b33cd90c#commitcomment-214184511) verified Helm lint/template with defaults and Ollama, HPA, and external-LLM overrides; all four Kustomize builds passed schema validation for five Kubernetes resources each (Istio VirtualService skipped). With the `Dockerfile-local` image, the kind deployment reached Ready, the audit claim bound, and both the UI and `/api/health` returned HTTP 200. Docker Compose also came up healthy.
- At `a4d80ee`, QA confirmed the workspace-based Compose image reported healthy and returned HTTP 200 for the UI, API, and a Cesium worker. The Iron Bank workspace paths and health check were reviewed statically, but its build and runtime remain unverified because the registry was unreachable from the QA VM. The deployment pipeline, UDS/Istio routing, and Ollama startup also remain unverified. The earlier kind check confirmed that the claim bound, not that audit records persisted: the chart mounts at the Iron Bank path, whereas `Dockerfile-local` uses a different audit path.
- Use **one Helm release per namespace**: the ConfigMap name uses the chart name, so two releases collide ([#15](https://github.com/Jvnbell/Spacepower-Hackathon/issues/15)). Keep **`service.port=8000`**: changing it moves the probe port but not the Uvicorn listener ([#16](https://github.com/Jvnbell/Spacepower-Hackathon/issues/16)).

### Development

Start the API from the repository root. The code must run on both runtimes: Python 3.12 (`Dockerfile-local`) and Python 3.10 (`Dockerfile`).

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
(cd backend && ../.venv/bin/uvicorn app.main:app --reload --port 8000)
```

Install frontend dependencies from the repository root with Node.js 26 to match Docker and CI. The root `package-lock.json` is the only npm lockfile and covers the `frontend` workspace.

```bash
npm ci
```

After installing, the same commands work in either directory:

| Task | From the repository root or from `frontend/` |
|---|---|
| Start Vite with defaults (http://localhost:5173; proxies `/api` to port 8000) | `npm run dev` |
| Build into `frontend/dist` | `npm run build` |
| Lint the frontend | `npm run lint` |
| Serve the built frontend (run the build first) | `npm run preview` |

The root `dev` and `preview` wrappers do **not** pass flags through to Vite. For example, `npm run dev -- --host 127.0.0.1 --port 5173` fails from the root with `CACError: Unused args`. Call the workspace script directly from the root, or run `npm run dev -- …` / `npm run preview -- …` from `frontend/`:

```bash
npm run dev --workspace frontend -- --host 127.0.0.1 --port 5173
npm run preview --workspace frontend -- --host 127.0.0.1 --port 4173
```

To add or update a frontend dependency, run `npm install PACKAGE_NAME --workspace frontend` from the root, replacing `PACKAGE_NAME` with the dependency. QA observed an npm 11 `allowScripts` warning about Cypress postinstall; the install still exited successfully.

Run the backend tests from the root with `(cd backend && ../.venv/bin/python -m pytest -q)`.

On pushes and pull requests, the [Cypress workflow](.github/workflows/cypress.yml) installs from the root lockfile on Node.js 26, then builds, previews, and runs the smoke tests from `frontend/` without reinstalling. It exercises the observed and forecast Kp displays with stubbed API responses, not live feeds or conjunction predictions.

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
    Active --> Constellations["24-hour LEO constellation screening"]
    Constellations -->|Cross-operator approach rates| UI
    LaunchFeeds --> COLA
    Capability["Public propulsion and SATCAT status"] --> COLA
    COLA --> Risk["Mission risk: higher available rating"]
    Rules -->|Satellite weather| Risk
    Planner -->|Launch drag assessment| Risk
    Risk -->|Mission summaries, details, and tracks| UI
    UI["React / Cesium dashboard"] -->|What-if inputs| Rules
    UI -->|Launch selection and overrides| Planner
    Planner -->|Options and object risks| UI
    Feeds --> GoNoGo["Launch Go/No-Go and phase timeline"]
    Planner -->|Launch and orbit assumptions; drag model| GoNoGo
    GoNoGo --> UI
    UI -->|Manual Refresh TLE| Active
    Rules -->|Assessments| UI
    Rules --> Brief["Deterministic brief or optional LLM"]
    Brief --> UI
    UI -->|Operator approve / reject| Decisions["Decisions API"]
    Decisions --> Audit["Append-only JSONL audit log"]
    Audit -->|Recent decisions via API| UI
    subgraph Deployment["Deployment"]
        Workspace["Node 26 npm workspace; root lockfile"] --> Local
        Workspace --> IB
        Workspace --> CI["Cypress CI runs in frontend/"]
        Local["Dockerfile-local"] --> Compose["Docker Compose"]
        IB["Iron Bank Dockerfile"] --> Kube["Kubernetes app Deployment"]
        Targets["Four Kustomize targets"] -->|Render| Chart["Helm chart"]
        Chart --> Kube
        Chart -->|If ingress enabled| Route["Istio VirtualService"]
        Chart --> Service["Kubernetes Service"]
        Route --> Service
        Service --> Kube
    end
    Compose -->|UI and API on port 8000| UI
    Kube -->|UI and API on port 8000| UI
    Audit --> Storage["Compose volume or Helm audit PVC with chart image"]
```

The same mission rules assess live conditions, historical replay, and what-if inputs. At the live forecast peak, the API substitutes forecast Kp and derived ap while keeping the other weather inputs from the current assessment. Dst and GloTEC provide context only: neither changes severity, and neither is forecast or simulated for forecast-peak or what-if assessments. The launch planner uses the drag model to compare launch windows and insertion options independently of mission severity. Brief generation summarizes the mission assessment; it does not change the severity rules. Decisions record the operator's response and do not execute recommendations.

The audit log defaults to `backend/data/audit/decisions.jsonl`; `AUDIT_LOG` can override the path in the backend process. Docker Compose stores the default path in its named `audit` volume, so decisions survive container replacement as long as the volume is retained. The Helm chart mounts a PersistentVolumeClaim at the same default path for the same purpose.

## Historical replay

Choose a curated GFZ event (Starlink 2022 or Gannon 2024) or a CelesTrak preset from the **Historical replay** menu. To build your own replay, choose **Start (UTC)** and **Days** (1–14) under **Replay any past storm**, then select **Load**. The archive starts in 1957; the end date depends on the local archive. Every day in the chosen window must have usable historical data. The app uses three-hourly Kp/ap and daily F10.7 from observed or interpolated rows, not predicted rows.

CelesTrak presets and custom replays mark the peak Kp and show overall mission risk without a deployment asset. The deployment-specific drag flag and launch COA replay require a scenario with a deployment asset, such as Starlink 2022.

## Mission risk (combined COLA and space weather)

The app opens on **Mission risk**. Choose **Satellites on orbit**, **Constellations on orbit**, or **Upcoming launches**. The satellite and launch views combine collision-avoidance (COLA) and weather checks. **Details** shows the methods, thresholds, and available approaches.

- **Combined risk** is the higher available rating from the other-objects and space-weather checks. If one is NOT ASSESSED, the result covers only the other; if neither is assessed, the combined rating is NOT ASSESSED.
- **Other objects, satellites:** uses future rows from the [CelesTrak SOCRATES](https://celestrak.org/SOCRATES/) seven-day list if a usable list covers the tracked fleet and has not expired. The API includes closest-approach time, miss distance, relative speed, and SOCRATES maximum probability when available. Otherwise it screens the next 72 hours against active-satellite TLEs using SGP4, 60-second samples, and closest-approach refinement. That fallback estimates miss distance only and excludes debris and rocket bodies. Both paths ignore pairs with relative speed under 10 m/s.
- **Other objects, launches:** counts active-satellite orbit ranges that overlap the assumed insertion altitude ±25 km. It is a crowding indicator, not a predicted conjunction with the payload, and does not include debris or rocket bodies.
- **Space weather:** compares each satellite's asset rating now and at the three-day Kp forecast peak. Applicable launches use the NRLMSIS drag check over the first 72 hours on orbit with the default insertion assumptions; open **Launch COAs** from **Details** to compare options or override inputs. NOMINAL/WATCH/ELEVATED/HIGH-or-SEVERE map to NONE/LOW/MEDIUM/HIGH.
- **COLA time window:** on the satellite view, the selection defaults to the first 12 hours of coverage (or less if coverage is shorter). Use the UTC inputs, two handles, or presets to focus on part of the available window, up to seven days for SOCRATES. This filters the returned approaches and recalculates the displayed other-objects and combined ratings, not the weather check. The SGP4 fallback covers 72 hours.
- **Globe:** shows the satellite's predicted path over the selected window. Red diamonds mark close approaches; select one to draw the counterpart's path if its TLE is in the active catalog. Weather is shown separately: purple orbit glow and illustrative lime auroral-zone and dark green South Atlantic Anomaly overlays. For launches, the site, orbit, and crowding band are illustrative, not a provider trajectory. Hover for context, use scroll/pinch or the zoom/reset controls, or select **Hide globe**.
- **Refresh TLE:** the satellite view shows the selected TLE epoch. The button reloads the Mission risk board and fleet TLEs and attempts a CelesTrak download only when allowed by the two-hour cache and retry policy; offline it uses saved data. The tracked satellite's Mission risk path uses the same TLE selection as `/api/assets`.
- **Maneuver recommendation:** for the closest HIGH encounter in the selected window, the panel suggests which operator to contact or which side could move. It uses published propulsion information, role/name heuristics, and SOCRATES SATCAT status where available (`backend/app/maneuver.py`). It distinguishes one maneuverable side, two sides that must coordinate, unknown capability, and neither side able to maneuver. It does not compute a burn or establish actual spacecraft readiness.

| Other-objects check | Prototype rating |
|---|---|
| Satellite with SOCRATES probability | **HIGH** if miss distance is <1 km **and** maximum probability is ≥1 in 10,000; **MEDIUM** if only one condition holds; **LOW** for other reported approaches under 5 km; **NONE** if no approach is found in the screened list. |
| Satellite with SGP4 distance only | **HIGH** below 1 km; **MEDIUM** from 1 to <3 km; **LOW** from 3 to <5 km; **NONE** if no approach is found in the screen. |
| Launch altitude crowding | **MEDIUM** for ≥2,000 active satellites, **LOW** for 50–1,999, and **NONE** below 50; no HIGH rating from crowding alone. |

See `backend/app/cola.py` and `backend/app/missions.py`. NONE means nothing met the criteria in the data screened, not that a collision is impossible. When available, **Details** shows method, limits, and time context. Confirm findings against official conjunction messages or the launch provider's screening before acting.

### Constellations on orbit

This is an **other-objects screen**, not a combined weather rating. It groups active-catalog members by name prefix (for example, Starlink, Amazon Leo/Kuiper and OneWeb). An asynchronous SGP4 screen uses 10-second steps with closest-approach refinement over 24 hours for active objects with perigee below 2,100 km. It reports miss distances, not collision probabilities, and excludes debris, rocket bodies and co-flying pairs below 10 m/s.

The window defaults to 12 hours. The view separates within-constellation passes from encounters with other groups and shows counts, affected members, closest encounters and guidance. **Details** shows the method and catalog age. The headline rating is the highest pair rating against another named constellation; the “Other satellites” bucket is visible but does not set that rating. Per day of the selected window, a pair is **HIGH** at ≥20 passes under 1 km; **MEDIUM** at ≥5 under 1 km or ≥50 under 5 km; otherwise **LOW** for any pass under 5 km and **NONE** for none. These are prototype screening thresholds (`backend/app/constellations.py`).

## Launch COAs

**Launch COAs** opens by default with the Starlink Group 4-7 replay selected. Choose an upcoming launch to see its Kp exposure timeline, ranked options, and assumptions. For applicable upcoming launches, you can override insertion altitude, exposure time before orbit raising (default 72 h), and ballistic coefficient. Approve or reject a feasible option to record the decision in the audit log.

- **COA-1:** proceed as planned. **COA-2:** search in 3-hour steps, up to seven days and within the forecast horizon, for the first window at WATCH or below. **COA-3:** look for a higher insertion altitude that reaches WATCH or below without changing the launch time. **COA-4:** proceed assuming a low-drag attitude halves the ballistic coefficient, with orbit raising within 24 h. The planner ranks feasible options by lowest modeled severity, then by a fixed cost order.
- **Drag assessment:** the planner uses the worst rolling mean of up to three 3-hour ap values in the exposure window. NRLMSIS 2.1 estimates density relative to quiet conditions, and the planner scores it with 24-hour unmodeled along-track error. Launch-day NOAA radio blackout and radiation probabilities, when available, are shown separately and do not affect the drag ranking.
- **Forecast coverage:** the 3-day NOAA Kp forecast is extended with daily values from the 27-day NOAA outlook at lower confidence. The planner does not score launches whose exposure window falls outside the available series or whose orbit is classified as not having extended low-altitude exposure. The Starlink COA replay uses archived GFZ observations as a hindsight forecast, not a forecast available before launch.
- **Recently launched objects:** CelesTrak GP elements for objects launched in the last 30 days are grouped by international launch designator and matched to Launch Library 2 recent launches. For the lowest tracked object in a group below 700 km perigee, the planner scales TLE-derived decay by the forecast-to-current density ratio when the next 72 h are covered. This is a custody and decay screening estimate, not a precise reentry prediction.


### Go/No-Go briefing and mission phases

Select a launch in **Launch COAs** to see its space-weather Go/No-Go briefing. The table shows the call for the default launch inputs; the detailed briefing uses the selected planning inputs. Non-drag missions can still have a briefing. This is distinct from **Generate brief** on the mission board: it is rules-based and does not use the optional LLM.

- **Commit criteria:** the highest assessed hazard sets the call: **GO** up to WATCH, **CAUTION** at ELEVATED, **NO-GO** at HIGH or SEVERE. Missing hazards do not count as evidence of GO; all missing yields NOT ASSESSED. The thresholds in `backend/app/launchbrief.py` are planning defaults, not a range's launch commit criteria.
- **Inputs:** navigation uses forecast G and, when G is available, raises severity to at least ELEVATED at R3+. Comms uses G and R plus NOAA odds (ELEVATED at ≥25% R3+; WATCH at ≥10% R3+ or ≥50% R1–R2, unless higher). Avionics uses S and NOAA S1+ odds (WATCH at ≥20%, ELEVATED at ≥50%, unless higher). Applicable low orbits use the COA-1 drag assessment; charging for GTO, GEO, Direct-GEO, MEO and HEO uses G and ≥2 MeV electrons (ELEVATED at 1,000 pfu, HIGH at 10,000 pfu from electron flux alone).
- **Checkpoints:** L-24h, L-3h and L-0 show the current-data call, marked due or projected for upcoming launches. The Starlink replay instead takes archived Kp/ap through each checkpoint and projects from the most recent three samples: GO at L-24h and NO-GO at L-3h. This persistence example is not a forecast issued at the time.
- **Phases:** ascent (T+0 to 10 min), separation and first contact (to T+2 h), early orbit and checkout (to the end of the exposure window), and orbit raising (48 h after that, showing the drag if raising slips). Transfer orbits replace the last two phases with transfer and checkout. Each phase lists its hazards, worst driver and action.
- GOES observations are reused only within 24 hours of the environment timestamp; NOAA daily odds apply only when the date is in the three-day outlook. A criterion can still be assessed from its remaining inputs.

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
| `GET /api/constellations` | `computing`, `error`, or `ready` with screen metadata, thresholds, and group/pair summaries. Optional `start_h` (default 0) and `end_h` (default full horizon) are offsets from the returned generation time; use `0 ≤ start_h < end_h ≤ horizon_h` (24 h). |
| `POST /api/tle/refresh` | Attempts to refresh the active catalog subject to existing cache/offline rules and invalidates the Mission risk board. Reports `downloaded`, `fetched_at`, `next_allowed_s`, `error`, and `offline`. |
| `GET /api/launches` | Upcoming launch rows with `call`, `call_driver`, and drag risk when assessable |
| `GET /api/launches/{launch_id}/coa` | Launch COAs, Go/No-Go briefing (`brief`) and exposure series; optional `alt_km` (150–2,000), `exposure_h` (3–240), and `bc` (>0 to 0.2 m²/kg) |
| `GET /api/coa/replay/{event_id}` | Hindsight COAs and `brief` for an event with a deployment asset, e.g. `starlink-2022` |
| `GET /api/recent-objects` | Matched launch groups with recent-object screening |
| `GET /api/history/range` | CelesTrak archive bounds (`start`, `end`, or `null` if unavailable), `max_days` (14), and `source` |
| `GET /api/sources` | NOAA, launch feed, CelesTrak history, SOCRATES, and active catalog status and provenance |
| `GET /api/alerts` | Recent NOAA alerts and still-valid warnings displayed in Live |

`GET /api/events` lists curated events and available CelesTrak presets. Use `sw-YYYY-MM-DD-N` (for example, `sw-2003-10-28-7`) as the event ID on both replay routes for an `N`-day custom window; an invalid or unavailable window returns `404`. Live assessment `env` includes `dst`, `dst_min_24h`, `dst_time`, and `tec`; these are nullable when the data is unavailable.

## Limitations

- Drag uses a recent average of 3-hour ap inputs for observations, a circular orbit and a fixed ballistic coefficient. It reproduces the direction and timing of the Feb 2022 density rise but underestimates its size (SpaceX reported up to 50% higher drag than previous launches; the model peaks near +14%).
- The deployment asset in the Starlink replay is a synthetic 210 km, 53.2° orbit, not historical TLEs.
- Replays have Kp/ap/F10.7 only. They do not use Dst, GloTEC, or flare and particle observations; geomagnetic impacts still apply. A NOMINAL badge beside an unassessed radiation impact is not evidence of quiet conditions ([#10](https://github.com/Jvnbell/Spacepower-Hackathon/issues/10)).
- Kyoto Dst is provisional. The GloTEC delay estimate is for an uncorrected vertical GPS L1 path at the peak TEC cell, not a local positioning error or a prediction of scintillation.
- The Live, replay, and what-if globe loads the fleet at page startup and propagates TLEs at browser time, not event time. Its polling does not re-fetch `/api/assets`; use **Refresh TLE** in Mission risk to reload the fleet and check the epoch ([#7](https://github.com/Jvnbell/Spacepower-Hackathon/issues/7)).
- Cached inputs can be stale even when a panel says “live.” The source table omits some fetch times and may label a forecast timestamp “obs.” Check provider provenance and timestamps ([#8](https://github.com/Jvnbell/Spacepower-Hackathon/issues/8), [#9](https://github.com/Jvnbell/Spacepower-Hackathon/issues/9)).
- Reloading can restore Approve/Reject controls for a COA whose decision is already saved. Check the audit log ([#11](https://github.com/Jvnbell/Spacepower-Hackathon/issues/11)).
- Satellite Details lists only the first eight approaches without a truncation notice. Check the full list in `GET /api/missions` and apply the desired time window when reviewing it ([#12](https://github.com/Jvnbell/Spacepower-Hackathon/issues/12)).
- Without a cached active catalog, constellation screening can remain “computing.” Reversed or out-of-range constellation windows can return HTTP 200 with NONE ratings; validate offsets before interpreting a result ([#13](https://github.com/Jvnbell/Spacepower-Hackathon/issues/13), [#14](https://github.com/Jvnbell/Spacepower-Hackathon/issues/14)).
- Launch schedules can change, and imprecise dates are placeholders. Insertion altitude, exposure time, and ballistic coefficient are assumptions unless supplied by the operator. Modeled COA feasibility does not verify vehicle performance, range availability, or spacecraft readiness.
- Severity thresholds are prototype values for operator review, not validated operational criteria.

See [docs/BRIEF.md](docs/BRIEF.md) for the problem, users, mission impact and transition plan.
