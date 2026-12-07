import { Router, type IRouter } from "express";
import { GetSpaceWeatherResponse } from "@workspace/api-zod";
import { spaceWeatherSnapshot } from "../lib/space-weather";

const router: IRouter = Router();
router.get("/space-weather", async (_req, res): Promise<void> => {
  const snapshot = await spaceWeatherSnapshot();
  res.set("Cache-Control", "public, max-age=60");
  res.json(GetSpaceWeatherResponse.parse(snapshot));
});
export default router;
