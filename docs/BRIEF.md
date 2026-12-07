# Space Weather Impact Translator: Brief

## Problem

Space weather alerts are written in physics terms (Kp 5, G1, X1 flare, S2). Operators need mission terms: will GPS accuracy degrade, will HF fail on the polar route, will this low orbit decay faster than the tracking cycle assumes. Translating one into the other today depends on a few specialists and takes time.

The cost of missing that translation is real. On 3 February 2022, a moderate (G1) geomagnetic storm raised thermospheric density during the Starlink Group 4-7 deployment at about 210 km. SpaceX reported drag up to 50% higher than on previous launches, and up to 40 of 49 satellites re-entered. The NOAA alert level was low; the impact on that orbit was not.

## Users

- **Primary:** space operations crews and watch officers who own satellite, PNT, SATCOM and custody missions.
- **Secondary:** launch and deployment planners; space weather staff (for example, 557th Weather Wing products) who need their forecasts turned into mission language; instructors who need realistic storm scenarios for training.

## What it does

- Reads NOAA SWPC observations and the 3-day forecast every 5 minutes.
- Produces six mission lines (PNT, HF, SATCOM/GEO health, sensors, orbit prediction/custody, human spaceflight), each with a severity, impact, recommended action, reasoning, inputs and sources.
- Computes thermospheric density for each low-orbit asset with NRLMSIS 2.1 and turns it into extra altitude loss and along-track prediction error.
- Re-assesses risk at the forecast peak and shows lead time.
- Replays historical storms and runs what-if scenarios.
- Writes an operator brief (rules engine by default; optional local LLM given only the computed facts).
- Logs every approve/reject decision.

## Mission impact and measurable result

- **Starlink 2022 replay:** the 210 km deployment orbit is flagged HIGH drag risk 9.2 hours before launch, using only archived Kp/ap/F10.7. NOAA's alert level for the same period was G1.
- **Gannon storm 2024 replay:** PNT, HF and orbit-prediction lines escalate to SEVERE as Kp reaches 9.
- **Explainability:** every line lists its inputs and sources, so an operator or instructor can check the reasoning.
- **Training use:** replay and what-if modes let instructors run the same storm for a class and compare decisions against the tool's recommendations in the audit log.

## Transition readiness

| Area | Status |
|---|---|
| Data | Public NOAA, GFZ and TLE data only; no classified or proprietary inputs |
| Disconnected operation | Committed data cache and `OFFLINE=1` mode; no external calls required |
| AI posture | Deterministic rules engine by default; optional LLM must be a self-hosted OpenAI-compatible endpoint and receives only computed facts |
| Human oversight | Recommendations need operator approve/reject; decisions logged append-only with operator and context |
| Packaging | Single Docker image, non-root user, health check; Docker Compose with optional Ollama |
| Maintainability | Small Python/TypeScript codebase, pinned Python dependencies, unit tests for scales, drag model and replay |
| Path | Harden image on an approved base (for example, Iron Bank), add CAC/SSO and role-based access, point feeds at internal mirrors of NOAA/557 WW products, then operational test on an enterprise network |

## Limitations

See the Limitations section of the README. Severity thresholds are prototype values and need validation with operators and space weather staff.
