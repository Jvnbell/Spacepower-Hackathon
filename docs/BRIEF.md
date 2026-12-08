# Space Weather Impact Modeling: Brief

## Problem

Space weather alerts are written in physics terms (Kp 5, G1, X1 flare, S2). Operators need mission terms: will GPS accuracy degrade, will HF fail on the polar route, will this low orbit decay faster than the tracking cycle assumes. Translating one into the other today depends on a few specialists and takes time.

The cost of missing that translation is real. On 3 February 2022, a minor (G1) geomagnetic storm raised thermospheric density during the Starlink Group 4-7 deployment at about 210 km. SpaceX reported drag up to 50% higher than on previous launches, and up to 40 of 49 satellites re-entered. The NOAA alert level was low; the impact on that orbit was not.

## Users

- **Primary:** space operations crews and watch officers who own satellite, PNT, SATCOM and custody missions.
- **Secondary:** launch and deployment planners; space weather staff (for example, 557th Weather Wing products) who need their forecasts turned into mission language; instructors who need realistic storm scenarios for training.

## What it does

- Shows NOAA SWPC observations and the 3-day forecast. The dashboard requests a live assessment every five minutes, and the API caches each feed in memory for five minutes.
- Produces six mission lines (PNT, HF, SATCOM/GEO health, sensors, orbit prediction/custody, human spaceflight), each with a severity, impact, recommended action, reasoning, inputs and sources.
- Computes thermospheric density for each low-orbit asset with NRLMSIS 2.1 and turns it into extra altitude loss and along-track prediction error.
- Re-assesses risk at the forecast peak and shows lead time.
- Adds provisional Kyoto Dst and NOAA GloTEC measurements to live context, including an estimated uncorrected GPS L1 vertical range delay. Neither dataset changes the severity rules.
- Replays curated storms or 1–14 days of CelesTrak historical Kp/ap/F10.7 where the archive has coverage, and runs what-if scenarios.
- Compares launch courses of action for low-altitude deployments: proceed, slip, raise insertion altitude, or proceed with drag mitigation. It combines Launch Library 2 schedules with NOAA forecasts and screens recently launched objects using CelesTrak orbital elements.
- Writes an operator brief using the rules engine by default. An optional OpenAI-compatible endpoint can turn assessment facts into a narrative without changing the assessment.
- Records operator approvals and rejections in an append-only JSONL audit log rather than executing the recommendations.

## Mission impact and measurable result

- **Starlink 2022 replay:** the 210 km deployment orbit is flagged HIGH drag risk 9.2 hours before launch, using only archived Kp/ap/F10.7. NOAA's alert level for the same period was G1.
- **Starlink 2022 launch planning:** the historical planner compares proceeding as planned with alternative windows and insertion altitudes. This is a hindsight demonstration using archived observations, not evidence that the tool could have forecast the same result before launch.
- **Gannon storm 2024 replay:** at Kp 9, PNT and orbit prediction reach SEVERE; HF reaches HIGH on geomagnetic inputs alone because the archive has no flare or proton measurements.
- **Explainability:** every line lists its inputs and sources, so an operator or instructor can check the reasoning.
- **Training use:** replay and what-if modes let instructors run the same storm for a class and compare decisions against the tool's recommendations in the audit log.

## Transition readiness

| Area | Status |
|---|---|
| Data | Public NOAA SWPC (including Kyoto quicklook Dst and GloTEC), GFZ, Launch Library 2, CelesTrak, and bundled TLEs; see [data sources](../README.md#data-all-public-unclassified) |
| Disconnected operation | A prebuilt app runs on local snapshots with `OFFLINE=1`; leave the optional LLM unconfigured or use a reachable local endpoint |
| AI posture | Deterministic rules engine by default; optional OpenAI-compatible endpoint receives assessment inputs and results, not audit entries |
| Human oversight | Operators can approve or reject recommendations; the append-only log records operator and context and persists in a Kubernetes PersistentVolumeClaim |
| Packaging | Single Docker image, non-root user, health check; Helm chart for Kubernetes with optional in-cluster Ollama |
| Maintainability | Small Python/TypeScript codebase, pinned Python dependencies, unit tests for scales, drag, replay, and launch COA selection |
| Path | Harden image on an approved base (for example, Iron Bank), add CAC/SSO and role-based access, point feeds at internal mirrors of NOAA/557 WW products, then operational test on an enterprise network |

## Limitations

See [Historical replay](../README.md#historical-replay), [Launch COAs](../README.md#launch-coas), [Architecture and data flow](../README.md#architecture-and-data-flow), and [Limitations](../README.md#limitations) in the README. The replay archive covers geomagnetic inputs, not the live Dst or GloTEC products. Severity thresholds are prototype values and need validation with operators and space weather staff. Launch recommendations depend on modeled insertion orbits, exposure times, and forecast coverage; they do not replace mission-specific trajectory and launch decisions.
