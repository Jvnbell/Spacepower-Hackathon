---
name: NOAA data and mission guidance
description: User's source and interpretation constraints for the Space Weather Mission Impact hackathon app.
---

Use only free, public, unclassified NOAA SWPC weather data, fetched server-side without API keys and cached for a few minutes. Missing feeds must remain explicitly unavailable, never substituted with invented values.

**Why:** The user specified these restrictions for a U.S. Space Force hackathon use case.

**How to apply:** Preserve these restrictions when adding data sources or revising error handling.

Days 1–3 use NOAA short-term forecasts; days 4–10 use the 27-day outlook and must be clearly labeled lower confidence. Explain impacts using NOAA scale descriptions, identify mission-specific screening inferences, and retain human verification.

**Why:** The product translates space weather into mission meaning without claiming operational or mission-specific predictive authority.

**How to apply:** Never turn probabilities into deterministic R/S levels or present a short-term OVATION snapshot as a ten-day aurora forecast.

**Extension (2026-12-07):** Non-weather public datasets listed in the hackathon catalog (CelesTrak orbit elements, CelesTrak SW-All.csv history) are allowed for satellites and historical replay. The user asked to make this app better than the competing `devin` branch (Python/Cesium app with drag physics, launch COAs, replay, what-if, audit log).

**Extension (2026-12-07, launch planning):** Launch Library 2 and the CelesTrak last-30-days group are also allowed. The user wants drag from NRLMSIS 2.1 (same standard model as the `devin` branch), but without Python at runtime: keep the precomputed table and its generator script. Launch insertion altitudes are assumptions by orbit type and must be labelled as such.
