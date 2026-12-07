import { getNoaaFeeds, records, numeric, timestamp, obj, latest, parseOutlook } from "./noaa";
import { gFromKp, missionImpacts } from "./mission-impacts";

export async function spaceWeatherSnapshot() {
  const results = await getNoaaFeeds();
  const feed = (id:string) => results.find(f => f.source.id === id)!;
  // Stale values are visible in source health, but never reported as current.
  const usable = (id:string) => feed(id).source.status === "available" ? feed(id).data : null;
  const scales = obj(usable("scales"));
  const observed = latest(records(usable("kp")), "Kp") ?? latest(records(usable("kp")), "kp");
  const plasma = latest(records(usable("plasma")), "speed");
  const mag = latest(records(usable("mag")), "bz_gsm");
  const xray = latest(records(usable("xray")).filter(r => r.energy === "0.1-0.8nm" && r.electron_contaminaton !== true), "flux");
  const flux = numeric(xray?.flux);
  const flareClass = flux !== null && flux > 0
    ? flux >= 1e-4 ? `X${(flux/1e-4).toFixed(1)}` : flux >= 1e-5 ? `M${(flux/1e-5).toFixed(1)}` : flux >= 1e-6 ? `C${(flux/1e-6).toFixed(1)}` : flux >= 1e-7 ? `B${(flux/1e-7).toFixed(1)}` : `A${(flux/1e-8).toFixed(1)}`
    : null;
  const nowScales = obj(scales["0"]);
  const scale = (o:Record<string,unknown>,key:string) => numeric(obj(o[key]).Scale);
  const current = {
    kp:numeric(observed?.Kp ?? observed?.kp),
    g:scale(nowScales,"G"),s:scale(nowScales,"S"),r:scale(nowScales,"R"),
    windSpeed:numeric(plasma?.speed), bz:numeric(mag?.bz_gsm),
    flareClass,time:timestamp(observed?.time_tag),
  };
  const forecasts = records(usable("forecast"));
  const outlook = parseOutlook(typeof usable("outlook") === "string" ? usable("outlook") as string : "");
  const midnight = new Date(); midnight.setUTCHours(0,0,0,0);
  const periods = [];
  for (let day=1; day<=10; day++) {
    const start = midnight.getTime() + (day-1)*86400000;
    const date = new Date(start).toISOString().slice(0,10);
    const dayScales = Object.entries(scales).filter(([k]) => +k > 0).map(([,v]) => obj(v)).find(s => s.DateStamp === date);
    for (let hour=0; hour<24; hour += day<=3 ? 3 : 24) {
      const time = new Date(start+hour*3600000).toISOString();
      const row = day<=3 ? forecasts.find(r => timestamp(r.time_tag) === time) : undefined;
      const outlookRow = day>3 ? outlook.find(r=>r.date===date) : undefined;
      const kp = numeric(row?.kp ?? row?.Kp ?? outlookRow?.kp);
      const g = gFromKp(kp);
      const isCurrent = Date.now() >= Date.parse(time) && Date.now() < Date.parse(time)+3*3600000 && day<=3;
      // NOAA publishes S/R probabilities, not deterministic future levels.
      // Only the current 3h period may display current observed S/R.
      const s = isCurrent ? current.s : dayScales ? scale(dayScales,"S") : null;
      const r = isCurrent ? current.r : dayScales ? scale(dayScales,"R") : null;
      const p = {
        time, endTime:new Date(start+(hour+(day<=3 ? 3 : 24))*3600000).toISOString(),
        day, kind:day<=3 ? "forecast" as const : "outlook" as const,
        confidence:day>3 ? "LOWER CONFIDENCE · 27-day outlook · daily maximum Kp" : row ? `3-hour ${String(row.observed ?? "forecast")} · NOAA SWPC` : "3-hour forecast unavailable",
        kp,g,s,r,ap:outlookRow?.ap ?? null,radioFlux:outlookRow?.radioFlux ?? null,
        radiationProbability:dayScales ? numeric(obj(dayScales.S).Prob) : null,
        radioProbability:dayScales ? numeric(obj(dayScales.R).MinorProb) : null,
      };
      periods.push({...p,impacts:missionImpacts(p)});
    }
  }
  const aurora = obj(usable("aurora"));
  const coordinates = Array.isArray(aurora.coordinates) ? (aurora.coordinates as unknown[]).filter((v): v is number[] =>
    Array.isArray(v) && v.length===3 && v.every(n=>typeof n==="number" && Number.isFinite(n)) && v[2]>=5 && v[0]%2===0 && v[1]%2===0) : [];
  // SWPC alerts.json includes a month-long archive. Keep recent messages and
  // warnings with a still-future explicit Valid To time; don't call old alerts active.
  const alerts = records(usable("alerts")).filter(a => {
    const issued = timestamp(a.issue_datetime);
    if (!issued) return false;
    const validTo = String(a.message).match(/Valid To:\s*(\d{4}\s+\w{3}\s+\d{2}\s+\d{4})\s+UTC/);
    if (validTo) {
      const parts = validTo[1]!.split(/\s+/);
      const until = Date.parse(`${parts[2]} ${parts[1]} ${parts[0]} ${parts[3]!.slice(0,2)}:${parts[3]!.slice(2)} UTC`);
      return until>=Date.now();
    }
    return Date.now()-Date.parse(issued)<=86400000;
  }).sort((a,b) => String(b.issue_datetime).localeCompare(String(a.issue_datetime))).map(a=>({
    id:`${a.product_id}-${a.issue_datetime}`,issuedAt:timestamp(a.issue_datetime)!,message:String(a.message),
  }));
  return {
    generatedAt:new Date().toISOString(),cacheSeconds:180,current,periods,alerts,
    aurora:{time:timestamp(aurora["Forecast Time"]),coordinates},
    sources:results.map(r=>r.source),
    scalesUrl:"https://www.swpc.noaa.gov/noaa-scales-explanation",
    disclaimer:"UNCLASSIFIED · Hackathon decision support, not an operational warning system. NOAA scales describe general effects; local mission impacts and operator actions are qualitative screening guidance requiring human verification. Days 1–3: 3-hour Kp forecast; days 4–10: lower-confidence daily maximum outlook, no R/S forecast levels. OVATION is the latest short-term snapshot; future latitude expansion, risk markers and orbit rings are illustrative, not propagated forecasts or tracked satellites. Flare class is the latest GOES 0.1–0.8 nm flux class, not a detected flare peak. Alert feed shows recent messages (24h) and unexpired timed warnings; verify cancellations with NOAA.",
  };
}
