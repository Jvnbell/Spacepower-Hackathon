import { Router, type IRouter } from "express";
import { GetLaunchBoardResponse, GetLaunchCoaQueryParams, GetLaunchCoaResponse } from "@workspace/api-zod";
import { spaceWeatherSnapshot } from "../lib/space-weather";
import { getLaunchData } from "../lib/launches";
import { coaForLaunch, launchBoard, recentObjectRisks, seriesFromPeriods } from "../lib/coa";
import { kpToAp } from "../lib/thermosphere";

const router: IRouter = Router();

router.get("/launches", async (_req, res): Promise<void> => {
  const [snapshot, data] = await Promise.all([spaceWeatherSnapshot(), getLaunchData()]);
  const series = seriesFromPeriods(snapshot.periods);
  const apNow = snapshot.current.kp !== null ? kpToAp(snapshot.current.kp) : null;
  res.set("Cache-Control", "public, max-age=60");
  res.json(GetLaunchBoardResponse.parse({
    generatedAt: new Date().toISOString(),
    forecastStart: series[0]?.time ?? null, forecastEnd: series.at(-1)?.endTime ?? null,
    launches: launchBoard(data.upcoming, series),
    recent: recentObjectRisks(data.recent, series, Date.now(), apNow),
    sources: data.sources,
    notes: [
      "Launch Library 2 does not publish insertion altitudes: each launch uses an assumed insertion orbit by orbit type, which the operator can override.",
      "Drag screening covers the first 72 h at insertion altitude, scored with orbit-averaged NRLMSIS 2.1 density against the 10-day forecast.",
      "Recent objects: CelesTrak objects launched in the last 30 days, grouped by launch; the lowest-perigee object is screened for the next 72 h vs today.",
    ],
  }));
});

router.get("/launches/coa", async (req, res): Promise<void> => {
  const q = GetLaunchCoaQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "Invalid COA parameters" });
    return;
  }
  const { id, altKm, ballistic, exposureH } = q.data;
  if ((altKm !== undefined && (altKm < 150 || altKm > 1000)) || (ballistic !== undefined && (ballistic <= 0 || ballistic > 0.2))
    || (exposureH !== undefined && (exposureH < 3 || exposureH > 240))) {
    res.status(400).json({ error: "Altitude must be 150–1000 km, ballistic coefficient 0–0.2 m²/kg, exposure 3–240 h" });
    return;
  }
  const [snapshot, data] = await Promise.all([spaceWeatherSnapshot(), getLaunchData()]);
  const launch = data.upcoming.find(l => l.id === id);
  if (!launch) {
    res.status(404).json({ error: "Launch not found in the current upcoming schedule" });
    return;
  }
  const result = coaForLaunch(launch, seriesFromPeriods(snapshot.periods), { altKm, ballistic, exposureH });
  res.json(GetLaunchCoaResponse.parse({ launch, ...result }));
});

export default router;
