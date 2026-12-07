import { logger } from "./logger";

export const NOAA = "https://services.swpc.noaa.gov";
export const feeds = [
  ["kp", "Observed planetary Kp", "/products/noaa-planetary-k-index.json", 6 * 3600],
  ["forecast", "Three-day Kp forecast", "/products/noaa-planetary-k-index-forecast.json", 36 * 3600],
  ["scales", "NOAA G / S / R scales", "/products/noaa-scales.json", 6 * 3600],
  ["alerts", "NOAA alerts, watches and warnings", "/products/alerts.json", 0],
  ["plasma", "Solar wind plasma", "/products/solar-wind/plasma-1-day.json", 3600],
  ["mag", "Solar wind magnetic field", "/products/solar-wind/mag-1-day.json", 3600],
  ["xray", "GOES X-ray flux", "/json/goes/primary/xrays-6-hour.json", 3600],
  ["aurora", "OVATION aurora forecast", "/json/ovation_aurora_latest.json", 3 * 3600],
  ["outlook", "27-day space weather outlook", "/text/27-day-outlook.txt", 8 * 86400],
] as const;

// Public feed schemas differ: older SWPC products use header/row arrays,
// newer ones use records. Normalize both at the external boundary.
export type Row = Record<string, unknown>;
export function records(value: unknown): Row[] {
  if (!Array.isArray(value)) return [];
  if (Array.isArray(value[0])) {
    const headers = value[0] as string[];
    return value.slice(1).filter(Array.isArray).map((row: unknown[]) =>
      Object.fromEntries(headers.map((key, i) => [key, row[i]])));
  }
  return value.filter((r): r is Row => !!r && typeof r === "object" && !Array.isArray(r));
}
export function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > -999 ? n : null;
}
export function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(/[zZ]$|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
export function obj(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}
export function latest(rows: Row[], field: string): Row | undefined {
  return rows.filter(r => numeric(r[field]) !== null && timestamp(r.time_tag))
    .sort((a, b) => String(timestamp(a.time_tag)).localeCompare(String(timestamp(b.time_tag)))).at(-1);
}
export function parseOutlook(text: string) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return text.split("\n").flatMap(line => {
    const m = line.match(/^(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d+)\s+(\d+)\s+([\d.]+)/);
    if (!m || months.indexOf(m[2]!) < 0) return [];
    return [{
      date: new Date(Date.UTC(+m[1]!, months.indexOf(m[2]!), +m[3]!)).toISOString().slice(0, 10),
      radioFlux: +m[4]!, ap: +m[5]!, kp: +m[6]!,
    }];
  });
}
function observedTime(id: string, data: unknown): string | null {
  const o = obj(data);
  if (id === "aurora") return timestamp(o["Observation Time"]);
  if (id === "scales") {
    const current = obj(o["0"]);
    return timestamp(`${current.DateStamp}T${current.TimeStamp}`);
  }
  if (id === "outlook" && typeof data === "string") {
    const issued = data.match(/:Issued:\s+(\d{4})\s+(\w{3})\s+(\d{2})\s+(\d{2})(\d{2})/);
    if (issued) return new Date(`${issued[3]} ${issued[2]} ${issued[1]} ${issued[4]}:${issued[5]}:00 UTC`).toISOString();
    return null;
  }
  return records(data).map(r => timestamp(r.time_tag ?? r.issue_datetime)).filter((x): x is string => !!x).sort().at(-1) ?? null;
}
export type FeedResult = {
  data: unknown;
  source: {
    id: string; name: string; url: string;
    status: "available" | "stale" | "unavailable";
    fetchedAt: string | null; observedAt: string | null; error: string | null;
  };
};
let cache: {expires: number; results: FeedResult[]} | undefined;
let pending: Promise<FeedResult[]> | undefined;
export async function getNoaaFeeds(): Promise<FeedResult[]> {
  if (cache && Date.now() < cache.expires) return cache.results;
  if (pending) return pending;
  pending = Promise.all(feeds.map(async ([id, name, path, maxAge]): Promise<FeedResult> => {
    const source: FeedResult["source"] = {id, name, url: NOAA + path, status:"unavailable",fetchedAt:null,observedAt:null,error:null};
    try {
      const response = await fetch(source.url, {signal: AbortSignal.timeout(14000), headers: {Accept:"application/json, text/plain"}});
      if (!response.ok) throw new Error(`NOAA returned HTTP ${response.status}`);
      const data: unknown = id === "outlook" ? await response.text() : await response.json();
      const valid = id === "outlook" ? typeof data === "string" && parseOutlook(data).length > 0 :
        id === "scales" ? Object.keys(obj(obj(data)["0"])).length > 0 :
        id === "aurora" ? Array.isArray(obj(data).coordinates) && (obj(data).coordinates as unknown[]).length > 0 :
        Array.isArray(data) && (id === "alerts" || records(data).length > 0);
      if (!valid) throw new Error("Unrecognized or empty NOAA product");
      source.fetchedAt = new Date().toISOString();
      source.observedAt = observedTime(id, data);
      // The forecast contains future valid times; check its coverage when matching periods.
      source.status = maxAge && source.observedAt && Date.now() - Date.parse(source.observedAt) > maxAge * 1000 ? "stale" : "available";
      source.error = source.status === "stale" ? "NOAA product timestamp is older than the freshness limit." : null;
      return {data, source};
    } catch (error) {
      source.error = error instanceof Error ? error.message : "NOAA feed unavailable";
      logger.warn({feed: id, error:source.error}, "NOAA feed unavailable");
      return {data:null, source};
    }
  })).then(results => {
    cache = {expires:Date.now() + 180000, results};
    return results;
  }).finally(() => {pending = undefined;});
  return pending;
}
