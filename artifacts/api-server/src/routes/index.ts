import { Router, type IRouter } from "express";
import healthRouter from "./health";
import spaceWeatherRouter from "./space-weather";
import scenariosRouter from "./scenarios";

const router: IRouter = Router();

router.use(healthRouter);
router.use(spaceWeatherRouter);
router.use(scenariosRouter);

export default router;
