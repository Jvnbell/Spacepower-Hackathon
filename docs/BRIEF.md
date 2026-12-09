# Space Weather (and Object) Impact Modeling: Brief

## Problem

Space weather alerts are written in physics terms (Kp 5, G1, X1 flare, S2). Operators need mission terms: will GPS accuracy degrade, will HF fail on the polar route, will this low orbit decay faster than the tracking cycle assumes. Translating one into the other today depends on a few specialists and takes time.

The cost of missing that translation is real. On 3 February 2022, a minor (G1) geomagnetic storm raised thermospheric density during the Starlink Group 4-7 deployment at about 210 km. SpaceX reported drag up to 50% higher than on previous launches, and up to 40 of 49 satellites re-entered. The NOAA alert level was low; the impact on that orbit was not.

## Users

- **Primary:** space operations crews and watch officers who own satellite, PNT, SATCOM and custody missions.
- **Secondary:** launch and deployment planners; space weather staff (for example, 557th Weather Wing products) who need their forecasts turned into mission language; instructors who need realistic storm scenarios for training.

## What it does

- Opens on **Mission risk**, where operators can triage satellites and launches using separate collision-avoidance and weather checks. For satellites, a selectable window filters approach ratings and globe tracks, and the closest HIGH encounter can prompt a maneuver-coordination recommendation. The constellation view separately summarizes cross-operator approaches from the active catalog.
- Shows NOAA SWPC observations and the 3-day forecast. The dashboard requests a live assessment every five minutes, and the API caches each feed in memory for five minutes.
- Produces six mission lines (PNT, HF, SATCOM/GEO health, sensors, orbit prediction/custody, human spaceflight), each with a severity, impact, recommended action, reasoning, inputs and sources.
- Computes thermospheric density for each low-orbit asset with NRLMSIS 2.1 and turns it into extra altitude loss and along-track prediction error.
- Re-assesses risk at the forecast peak and shows lead time.
- Adds provisional Kyoto Dst and NOAA GloTEC measurements to live context, including an estimated uncorrected GPS L1 vertical range delay. Neither dataset changes the severity rules.
- Replays curated storms or 1–14 days of CelesTrak historical Kp/ap/F10.7 where the archive has coverage, and runs what-if scenarios.
- Compares launch courses of action for low-altitude deployments: proceed, slip, raise insertion altitude, or proceed with drag mitigation. It combines Launch Library 2 schedules with NOAA forecasts and screens recently launched objects using CelesTrak orbital elements.
- Adds a rules-based launch **Go/No-Go** briefing with evaluation checkpoints and a phase timeline, including weather hazards outside the drag assessment such as avionics upsets and transfer-orbit charging.
- Writes an operator brief using the rules engine by default. An optional OpenAI-compatible endpoint can turn assessment facts into a narrative without changing the assessment.
- Records operator approvals and rejections in an append-only JSONL audit log rather than executing the recommendations.

## Mission impact and measurable result

- **Starlink 2022 replay:** the 210 km deployment orbit is flagged HIGH drag risk 9.2 hours before launch, using only archived Kp/ap/F10.7. NOAA's alert level for the same period was G1.
- **Starlink 2022 launch planning:** the historical planner compares proceeding as planned with alternative windows and insertion altitudes. This is a hindsight demonstration using archived observations, not evidence that the tool could have forecast the same result before launch.
- **Gannon storm 2024 replay:** at Kp 9, PNT and orbit prediction reach SEVERE; HF reaches HIGH on geomagnetic inputs alone because the archive has no flare or proton measurements.
- **Explainability:** every line lists its inputs and sources, so an operator or instructor can check the reasoning.
- **Collision avoidance:** Mission risk shows the method, time and limits for reported approaches, with a globe for context. Public status and propulsion data inform who might be able to maneuver, not whether a specific burn is safe or possible. Prelaunch crowding does not predict an encounter along a launch trajectory.
- **Training use:** replay and what-if modes let instructors run the same storm for a class and compare decisions against the tool's recommendations in the audit log.

## Transition readiness

| Area | Status |
|---|---|
| Data | Public NOAA SWPC (including Kyoto quicklook Dst and GloTEC), GFZ, Launch Library 2, CelesTrak history and orbital data (including SOCRATES and the active satellite catalog), and bundled TLEs; see [data sources](../README.md#data-all-public-unclassified) |
| Disconnected operation | A prebuilt app runs on local snapshots with `OFFLINE=1`; leave the optional LLM unconfigured or use a reachable local endpoint |
| AI posture | Deterministic rules engine by default; optional OpenAI-compatible endpoint receives assessment inputs and results, not audit entries |
| Human oversight | Operators can approve or reject recommendations; the append-only log records operator and context and persists in the Compose `audit` volume or the Helm chart's PersistentVolumeClaim |
| Packaging | Docker Compose uses `Dockerfile-local` (Node 26 and Python 3.12). Kubernetes uses `Dockerfile` (Iron Bank nodejs26 and Python v3.10.21), with a Helm chart and four Kustomize targets. Both build from the root npm lockfile and serve the UI and API on port 8000, with an exec-form Docker health check at `/api/health`. The chart supports optional in-cluster Ollama or an external LLM. |
| Maintainability | Pinned Python dependencies; backend tests cover scales, drag, replay, launch COAs and briefings, and individual and constellation screening. Cypress CI installs from the root workspace lockfile on Node 26, then checks observed and forecast Kp displays with fixtures from `frontend/`. |
| Path | Verify the Iron Bank build and deployment pipeline, supply the real image and namespace for the Kustomize targets, validate UDS/Istio routing, and add CAC/SSO and role-based access before operational testing |

## Limitations

See [Mission risk](../README.md#mission-risk-combined-cola-and-space-weather), [Historical replay](../README.md#historical-replay), [Launch COAs](../README.md#launch-coas), and [Limitations](../README.md#limitations) in the README. Severity thresholds are prototype values. Public element sets and cached feeds may be stale, and the SGP4 fallback excludes debris and rocket bodies and does not estimate collision probability. Confirm any potential encounter with an official conjunction message or the launch provider; neither a clear screen nor a crowding rating is a clearance. Launch recommendations also depend on modeled insertion orbits, exposure times, and forecast coverage.

The launch weather call is not range authorization. The Starlink briefing's checkpoint calls use archive persistence, not an issued forecast. Constellation pair counts are screening estimates, and a missing, invalid, or incomplete screen must not be treated as clear.

Deployment QA verified rendering, a local-image kind smoke test, and a healthy Compose container after the workspace migration, but not the Iron Bank build or runtime, pipeline, UDS/Istio routing, or Ollama startup. Use one Helm release per namespace ([#15](https://github.com/Jvnbell/Spacepower-Hackathon/issues/15)) and keep the service port at 8000 ([#16](https://github.com/Jvnbell/Spacepower-Hackathon/issues/16)). See [deployment verification and limitations](../README.md#deployment-verification-and-limitations).
