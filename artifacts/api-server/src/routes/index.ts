import { Router, type IRouter } from "express";
import healthRouter from "./health";
import spaceWeatherRouter from "./space-weather";

const router: IRouter = Router();

router.use(healthRouter);
router.use(spaceWeatherRouter);

export default router;
