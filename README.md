# Spacepower-Hackathon: Space Weather Impact Translator

Turns NOAA space weather observations and forecasts into per-mission impact assessments, each with a recommended action, the reasoning behind it, and an operator approve/reject step.

Use case: **Space Weather Mission Impact**. *Space weather events can degrade satellite communications, navigation services, sensor performance, and orbital prediction accuracy. Develop capabilities that translate space weather observations and forecasts into actionable mission-impact assessments, enabling operators to anticipate disruptions, mitigate risks, and proactively adjust operations.*

| Use-case verb | Feature |
|---|---|
| Observations | Live NOAA SWPC feeds: Kp, GOES X-ray, protons, electrons, F10.7, DSCOVR/ACE solar wind |
| Forecasts | NOAA 3-day Kp forecast and R/S/G outlook; risk re-assessed at the forecast peak |
| Translate | Rules engine (NOAA Space Weather Scales) plus NRLMSIS 2.1 thermosphere physics per asset |
| Mitigate / adjust | Recommended action and reasoning per mission line, approve/reject with an audit log |
| Anticipate | Historical replay (Feb 2022 Starlink loss, May 2024 Gannon storm) and a what-if mode |

## Run

Docker (single container, serves UI and API on http://localhost:8000):

```bash
docker compose up --build
OFFLINE=1 docker compose up          # air-gapped: uses the committed data cache only
docker compose --profile llm up      # optional local LLM (Ollama); then set LLM_BASE_URL=http://ollama:11434/v1
```

Development:

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
cd backend && ../.venv/bin/uvicorn app.main:app --reload --port 8000
cd frontend && npm install && npm run dev   # http://localhost:5173, proxies /api to :8000
cd backend && ../.venv/bin/python -m pytest -q
```

## Mission lines

| Mission | Driver | Model |
|---|---|---|
| PNT (GPS) | Kp / G scale, S scale | NOAA Space Weather Scales |
| HF communications | X-ray flux (R scale), protons (polar cap absorption), Kp | NOAA Space Weather Scales |
| SATCOM / GEO health | >=2 MeV electrons (charging), Kp (scintillation, surface charging) | NOAA alert thresholds |
| Sensors / payload health | Protons (S scale), electrons | NOAA Space Weather Scales |
| Orbit prediction & custody | ap, F10.7 to thermospheric density per asset altitude | NRLMSIS 2.1 (`pymsis`), circular-orbit decay, along-track error growth |
| Human spaceflight | Protons (S scale) | NOAA Space Weather Scales |

Severity levels: NOMINAL, WATCH, ELEVATED, HIGH, SEVERE.

## Demo script (3 minutes)

1. **Historical replay → Starlink Group 4-7 (Feb 2022).** Press Play. Kp rises on 3 Feb; the 210 km deployment orbit turns HIGH at 09:00Z, 9.2 h before the 18:13Z launch. Today's NOAA alert for that storm was only G1; the tool shows what G1 means for a 210 km orbit.
2. **Live (NOAA).** Current conditions, forecast peak and lead time, and the risk at the forecast peak. Open **Why?** on a card to see every input and its source.
3. **What-if.** Drag Kp to 8 and pick an X1 flare: PNT, HF and orbit lines escalate and the brief rewrites itself.
4. **Approve / Reject** a recommendation: it is written to the append-only audit log.

## Data (all public, unclassified)

| Data | Source |
|---|---|
| Live space weather | NOAA SWPC JSON services (`services.swpc.noaa.gov`) |
| Historical Kp, ap, F10.7 | GFZ Potsdam (`kp.gfz-potsdam.de`) via `backend/scripts/fetch_archive.py` |
| Asset orbits | Public TLEs via `backend/scripts/fetch_assets.py` |
| Thermosphere | NRLMSIS 2.1 through `pymsis` |

Live responses are cached in `backend/data/live_cache/`; if NOAA is unreachable (or `OFFLINE=1`) the app serves the cache.

## API

`GET /api/health`, `/api/assets`, `/api/live`, `/api/events`, `/api/replay/{event}`, `/api/replay/{event}/{i}`, `/api/decisions` · `POST /api/whatif`, `/api/brief`, `/api/decisions`

## Limitations

- Drag uses 3-hour ap, a circular orbit and a fixed ballistic coefficient. It reproduces the direction and timing of the Feb 2022 density rise but underestimates its size (SpaceX reported up to 50% higher drag than previous launches; the model peaks near +14%).
- The deployment asset in the Starlink replay is a synthetic 210 km, 53.2° orbit, not historical TLEs.
- Replays have Kp/ap/F10.7 only, so flare, proton and electron lines show "not assessed".
- Asset positions on the globe use current TLEs, also during replays.
- Severity thresholds are prototype values for operator review, not validated operational criteria.

See [docs/BRIEF.md](docs/BRIEF.md) for the problem, users, mission impact and transition plan.
