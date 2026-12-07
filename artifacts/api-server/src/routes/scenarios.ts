import { Router, type IRouter } from "express";
import { desc } from "drizzle-orm";
import {
  GetSatellitesResponse, ListReplayEventsResponse, GetReplayQueryParams, GetReplayResponse,
  RunWhatIfBody, RunWhatIfResponse, ListDecisionsResponse, CreateDecisionBody, CreateDecisionResponse,
} from "@workspace/api-zod";
import { db, decisionsTable } from "@workspace/db";
import { getSatellites } from "../lib/satellites";
import { buildReplay, EVENTS, historyRange, ReplayError } from "../lib/history";
import { buildWhatIf } from "../lib/whatif";

const router: IRouter = Router();

router.get("/satellites", async (_req, res): Promise<void> => {
  const catalog = await getSatellites();
  res.set("Cache-Control", "public, max-age=600");
  res.json(GetSatellitesResponse.parse(catalog));
});

router.get("/replay/events", async (_req, res): Promise<void> => {
  const range = await historyRange();
  res.json(ListReplayEventsResponse.parse({
    events: EVENTS.map(({ deployment: _d, ...e }) => e),
    range,
  }));
});

router.get("/replay", async (req, res): Promise<void> => {
  const query = GetReplayQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid replay parameters" });
    return;
  }
  try {
    const replay = await buildReplay({ eventId: query.data.event, start: query.data.start, days: query.data.days });
    res.set("Cache-Control", "public, max-age=600");
    res.json(GetReplayResponse.parse(replay));
  } catch (error) {
    if (error instanceof ReplayError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.post("/whatif", async (req, res): Promise<void> => {
  const body = RunWhatIfBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid what-if conditions" });
    return;
  }
  const result = await buildWhatIf({ ...body.data, electronFlux: body.data.electronFlux ?? null });
  res.json(RunWhatIfResponse.parse(result));
});

router.get("/decisions", async (_req, res): Promise<void> => {
  const rows = await db.select().from(decisionsTable).orderBy(desc(decisionsTable.id)).limit(100);
  res.json(ListDecisionsResponse.parse(rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString() }))));
});

router.post("/decisions", async (req, res): Promise<void> => {
  const body = CreateDecisionBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid decision" });
    return;
  }
  const [row] = await db.insert(decisionsTable).values({ ...body.data, note: body.data.note ?? "" }).returning();
  res.status(201).json(CreateDecisionResponse.parse({ ...row!, createdAt: row!.createdAt.toISOString() }));
});

export default router;
