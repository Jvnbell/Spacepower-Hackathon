import { test } from "node:test";
import assert from "node:assert/strict";
import { gFromKp, missionImpacts } from "./mission-impacts";
import { numeric, records, parseOutlook } from "./noaa";
import { spaceWeatherSnapshot } from "./space-weather";
import { GetSpaceWeatherResponse } from "@workspace/api-zod";
import { copyFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assessDrag, msisDensity, lifetimeDays, kpToAp, apToKp, dragLevel } from "./thermosphere";
import msisChecks from "../data/nrlmsis21-checks.json";
import { buildReplay, parseHistory } from "./history";
import { buildCoas, coaForLaunch, type SeriesRow } from "./coa";
import { normalizeLaunch } from "./launches";
import { parseGp, orbitFromMeanMotion, regimeOf } from "./satellites";
import { summarizeTec, activeRecords } from "./noaa";

process.env.SW_CACHE_DIR = mkdtempSync(join(tmpdir(), "sw-test-"));

test("NRLMSIS 2.1 table interpolation matches direct pymsis values at off-grid points", () => {
  let worst = 0;
  for (const c of msisChecks) {
    const err = Math.abs(msisDensity(c.alt,c.f107,c.f81,c.ap)/c.rho - 1);
    worst = Math.max(worst, err);
    assert.ok(err < 0.03, `alt ${c.alt} f107 ${c.f107} f81 ${c.f81} ap ${c.ap}: ${(err*100).toFixed(1)}% off`);
  }
  assert.ok(worst > 0, "checks ran");
});

test("NRLMSIS drag is physical, rises with storms and drives severity", () => {
  const rho400 = msisDensity(400,150,150,7);
  assert.ok(rho400 > 1e-12 && rho400 < 1e-11, `400 km density ${rho400}`);
  assert.ok(msisDensity(250,150,150,7) > rho400);
  const quiet = assessDrag(400,{f107:150,f81:150,kp:2});
  const storm = assessDrag(400,{f107:150,f81:150,kp:7});
  assert.ok(Math.abs(quiet.densityRatio-1) < 1e-9);
  assert.ok(storm.densityRatio > 1.5);
  assert.ok(assessDrag(550,{f107:150,f81:150,kp:7}).densityRatio > storm.densityRatio);
  assert.ok(storm.alongTrackKm24h > 0);
  assert.equal(dragLevel(quiet),0);
  assert.ok(dragLevel(storm) >= 2);
  const life = lifetimeDays(210,{f107:130,f81:110,ap:7},0.02);
  assert.ok(life > 1 && life < 60, `210 km lifetime ${life} d`);
  assert.ok(Math.abs(kpToAp(5)-48) < 1e-9);
  assert.ok(Math.abs(apToKp(48)-5) < 1e-9);
});

test("history parser keeps observed rows only and scales Kp", () => {
  const csv = "DATE,BSRN,ND,KP1,KP2,KP3,KP4,KP5,KP6,KP7,KP8,KP_SUM,AP1,AP2,AP3,AP4,AP5,AP6,AP7,AP8,AP_AVG,CP,C9,ISN,F10.7_OBS,F10.7_ADJ,F10.7_DATA_TYPE,F10.7_OBS_CENTER81,F10.7_OBS_LAST81,F10.7_ADJ_CENTER81,F10.7_ADJ_LAST81\n" +
    "2022-02-03,2571,3,20,43,50,53,40,30,30,27,293,7,32,48,56,27,15,15,12,26,1.2,6,80,126.5,122.9,OBS,109.1,100.6,106.3,97.6\n" +
    "2099-01-01,0,0,20,20,20,20,20,20,20,20,160,7,7,7,7,7,7,7,7,7,0,0,0,100,100,PRD,100,100,100,100";
  const rows = parseHistory(csv);
  const d = rows.get("2022-02-03")!;
  assert.deepEqual(d.kp.slice(0,4),[2,4.3,5,5.3]);
  assert.equal(d.ap[3],56);
  assert.equal(d.f107,126.5);
  assert.equal(d.f81,100.6);
  assert.equal(d.observed,true);
  assert.equal(rows.get("2099-01-01")!.observed,false);
});

test("CelesTrak GP parsing, orbit regimes, TEC summary and active solar wind source", () => {
  const iss = orbitFromMeanMotion(15.5,0.0005);
  assert.ok(iss.perigeeKm > 380 && iss.perigeeKm < 440);
  assert.equal(regimeOf(35780,35790),"GEO");
  assert.equal(regimeOf(20100,20300),"MEO");
  const sats = parseGp(JSON.stringify([{OBJECT_NAME:"ISS",NORAD_CAT_ID:25544,EPOCH:"2026-12-07T00:00:00",MEAN_MOTION:15.5,ECCENTRICITY:0.0005,INCLINATION:51.6},{OBJECT_NAME:"BAD"}]),"Stations",10);
  assert.equal(sats.length,1);
  assert.equal(sats[0]!.regime,"LEO");
  assert.deepEqual(parseGp("not json","x",5),[]);
  const tec = summarizeTec({time_tag:"2026-12-07T18:45:00Z",features:[
    {geometry:{coordinates:[0,0]},properties:{tec:10}},{geometry:{coordinates:[5,0]},properties:{tec:50}},{geometry:{coordinates:[10,0]},properties:{tec:20}}]})!;
  assert.equal(tec.peakTecu,50);
  assert.equal(tec.peakLon,5);
  assert.equal(tec.medianTecu,20);
  assert.ok(Math.abs(tec.l1DelayM-8.12) < 0.01);
  assert.equal(summarizeTec({features:[]}),null);
  assert.equal(activeRecords([{active:false,s:1},{active:true,s:2}])[0]!.s,2);
});

test("NOAA G scale boundaries and unknown risks stay explicit", () => {
  for (const [kp,g] of [[0,0],[4,0],[4.33,0],[4.67,1],[5,1],[5.33,1],[5.67,2],[6,2],[6.67,3],[7,3],[7.67,4],[8,4],[8.33,4],[8.67,4],[9,5]]) {
    assert.equal(gFromKp(kp!),g);
  }
  assert.equal(gFromKp(null),null);
  const risks = missionImpacts({kp:null,g:null,s:null,r:null,kind:"outlook",radiationProbability:null,radioProbability:null});
  assert.equal(risks.length,6);
  assert.ok(risks.every(r => r.severity === "unknown"));
  const severe = missionImpacts({kp:8,g:4,s:3,r:3,kind:"forecast",radiationProbability:50,radioProbability:70});
  assert.ok(severe.every(r => r.action.length > 20 && r.why.includes("NOAA")));
  assert.equal(severe[0]?.severity,"red");
  assert.equal(severe[1]?.severity,"red");
});

test("NOAA array/record normalization and outlook column order", () => {
  assert.deepEqual(records([["time_tag","speed"],["2026-12-07 12:00:00","450"]]),[{time_tag:"2026-12-07 12:00:00",speed:"450"}]);
  assert.equal(numeric(null),null);
  assert.equal(numeric(""),null);
  assert.equal(numeric("-9999"),null);
  assert.equal(numeric("450"),450);
  assert.deepEqual(parseOutlook("2026 Dec 10     130           8          3"),[{date:"2026-12-10",radioFlux:130,ap:8,kp:3}]);
});

test("snapshot delivers all ten UTC days, failure isolation, source health and cache", async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0;
  const now = new Date();
  const midnight = new Date(now); midnight.setUTCHours(0,0,0,0);
  const date = midnight.toISOString().slice(0,10);
  const hour = Math.floor(now.getUTCHours()/3)*3;
  const slot = new Date(midnight.getTime()+hour*3600000).toISOString();
  const month = now.toLocaleString("en-US",{month:"short",timeZone:"UTC"});
  globalThis.fetch = async (input) => {
    calls++;
    const path = String(input);
    let body: unknown;
    if (path.includes("celestrak") || path.includes("rtsw_mag") || path.includes("kyoto") || path.includes("f107") || path.includes("protons") || path.includes("glotec")) return new Response("",{status:404});
    if (path.includes("rtsw_wind")) body = [{time_tag:now.toISOString().slice(0,19),active:false,source:"ACE",proton_speed:999,proton_density:1},{time_tag:now.toISOString().slice(0,19),active:true,source:"SOLAR1",proton_speed:450,proton_density:5}];
    else if (path.includes("electrons")) body = [{time_tag:now.toISOString(),energy:">=2 MeV",flux:1500}];
    if (path.includes("k-index-forecast")) body = [{time_tag:slot,kp:6,observed:"predicted"}];
    else if (path.includes("k-index.json")) body = [{time_tag:now.toISOString(),Kp:5}];
    else if (path.includes("noaa-scales")) body = {
      "0":{DateStamp:date,TimeStamp:now.toISOString().slice(11,19),G:{Scale:"1"},S:{Scale:"0"},R:{Scale:"0"}},
      "1":{DateStamp:date,TimeStamp:"00:00:00",G:{Scale:"2"},S:{Scale:null,Prob:"10"},R:{Scale:null,MinorProb:"25"}},
    };
    else if (path.includes("alerts")) body = [
      {product_id:"NEW",issue_datetime:now.toISOString(),message:"Recent message"},
      {product_id:"OLD",issue_datetime:"2000-01-01T00:00:00Z",message:"Old warning"},
    ];
    else if (path.includes("xrays")) body = [{time_tag:now.toISOString(),energy:"0.1-0.8nm",flux:5e-6}];
    else if (path.includes("ovation")) body = {"Observation Time":now.toISOString(),"Forecast Time":now.toISOString(),coordinates:[[0,64,25],[1,65,1]]};
    else if (path.includes("outlook")) {
      const rows = Array.from({length:10},(_,i) => {
        const d = new Date(midnight.getTime()+i*86400000);
        return `${d.getUTCFullYear()} ${d.toLocaleString("en-US",{month:"short",timeZone:"UTC"})} ${String(d.getUTCDate()).padStart(2,"0")} 130 12 4`;
      }).join("\n");
      return new Response(`:Issued: ${now.getUTCFullYear()} ${month} ${String(now.getUTCDate()).padStart(2,"0")} 0000 UTC\n${rows}`);
    }
    return new Response(JSON.stringify(body),{headers:{"Content-Type":"application/json"}});
  };
  try {
    const result = GetSpaceWeatherResponse.parse(await spaceWeatherSnapshot());
    assert.equal(result.periods.length,31);
    assert.equal(new Set(result.periods.map(p=>p.day)).size,10);
    assert.equal(result.current.windSpeed,450,"active SOLAR1 record wins over inactive ACE");
    assert.equal(result.current.bz,null);
    assert.equal(result.current.dst,null);
    assert.equal(result.current.electronFlux2MeV,1500);
    assert.equal(result.tec,null);
    assert.equal(result.current.flareClass,"C5.0");
    assert.equal(result.sources.filter(s=>s.status==="unavailable").length,12,"5 NOAA feeds + 4 CelesTrak groups + 3 launch feeds");
    assert.ok(["ll2-upcoming","ll2-previous","celestrak-last-30-days"].every(id=>result.sources.some(s=>s.id===id)),"launch feeds reported in source health");
    assert.equal(result.exposure.length,0);
    assert.equal(result.alerts.length,1);
    assert.equal(result.aurora.coordinates.length,1);
    const selected = result.periods.find(p=>p.time===slot)!;
    assert.equal(selected.kp,6);
    assert.equal(selected.drag.length,3,"F10.7 from the outlook drives the drag profile");
    assert.equal(selected.impacts.find(i=>i.id==="charging")!.severity !== "green",true);
    assert.equal(selected.g,2);
    assert.equal(selected.s,0);
    const missing = result.periods.find(p=>p.day===2)!;
    assert.equal(missing.kp,null);
    assert.equal(missing.s,null);
    const day4 = result.periods.find(p=>p.day===4)!;
    assert.equal(day4.kind,"outlook");
    assert.equal(day4.kp,4);
    assert.equal(day4.radioFlux,130);
    assert.equal(day4.ap,12);
    assert.equal(day4.s,null);
    assert.equal(day4.r,null);
    assert.ok(day4.confidence.includes("LOWER CONFIDENCE"));
    const first = calls;
    assert.ok(first >= 18, `expected all feeds to be requested, got ${first}`);
    await spaceWeatherSnapshot();
    assert.equal(calls,first,"all feeds including failures are cached to avoid retry floods");
  } finally {globalThis.fetch = oldFetch;}
});

test("COA engine: honest labels, slip/raise/mitigate search and recommendation", () => {
  const t0 = Date.parse("2030-01-01T00:00:00Z");
  const H = 3600000;
  // 5 days of 3-hour rows: quiet day 1, a Kp 6 storm on day 2, quiet afterwards.
  const series: SeriesRow[] = Array.from({ length: 40 }, (_, i) => {
    const kp = i >= 8 && i < 16 ? 6 : 2;
    return { time: new Date(t0 + i * 3 * H).toISOString(), endTime: new Date(t0 + (i + 1) * 3 * H).toISOString(), kind: "forecast", confidence: "test", kp, ap: null, f107: 150, f81: 140 };
  });
  const storm = buildCoas({ name: "VLEO deploy", start: new Date(t0 + 12 * H).toISOString(), altKm: 220, ballistic: 0.02, exposureH: 24, series });
  assert.equal(storm.status, "assessed");
  assert.ok(storm.plan!.level === "DEGRADED" || storm.plan!.level === "SEVERE", `storm plan ${storm.plan!.level}`);
  const slip = storm.coas.find(c => c.kind === "slip")!;
  assert.ok(slip.feasible && slip.delayH > 0 && slip.eval!.severity !== "orange" && slip.eval!.severity !== "red", "slip clears the storm");
  const raise = storm.coas.find(c => c.kind === "raise")!;
  assert.ok(!raise.feasible || raise.altDeltaKm > 0);
  assert.equal(storm.coas.filter(c => c.recommended).length, 1);
  const rec = storm.coas.find(c => c.recommended)!;
  assert.ok(["green", "yellow"].includes(rec.severity) || storm.coas.every(c => !c.feasible || c.severity === rec.severity || ["orange", "red"].includes(c.severity)));

  const quiet = buildCoas({ name: "quiet", start: new Date(t0 + 66 * H).toISOString(), altKm: 400, ballistic: 0.01, exposureH: 24, series });
  assert.equal(quiet.recommendedId, "COA-1", "proceed when already nominal");

  const beyond = buildCoas({ name: "late", start: new Date(t0 + 200 * H).toISOString(), altKm: 400, ballistic: 0.01, exposureH: 72, series });
  assert.equal(beyond.status, "beyond_horizon");
  assert.equal(beyond.coas.length, 0);

  const gap = series.map((r, i) => (i === 3 ? { ...r, kp: null } : r));
  assert.equal(buildCoas({ name: "gap", start: new Date(t0).toISOString(), altKm: 300, ballistic: 0.02, exposureH: 24, series: gap }).status, "insufficient_data", "missing Kp is never nominal");

  const geo = normalizeLaunch({ id: "x", name: "Falcon 9 | Comsat", net: "2030-01-01T05:00:00Z", mission: { orbit: { abbrev: "GTO" } } })!;
  assert.equal(geo.dragRelevant, false);
  assert.equal(coaForLaunch(geo, series, {}).status, "not_applicable");
  const starlink = normalizeLaunch({ id: "s", name: "Falcon 9 Block 5 | Starlink Group 6-1", net: "2030-01-01T05:00:00Z", mission: { orbit: { abbrev: "LEO" } } })!;
  assert.equal(starlink.insertionAltKm, 280);
  assert.equal(starlink.ballistic, 0.02);
  const unknown = normalizeLaunch({ id: "u", name: "Unknown", net: "2030-01-01T05:00:00Z", mission: null })!;
  assert.ok(unknown.insertionNote.includes("low confidence"));
});

const SW_ALL = join(tmpdir(), "space-weather-cache", "celestrak-sw-all.txt");
test("replays: Starlink 2022 flags the 210 km orbit before launch with hindsight COAs; Gannon 2024 reaches G5",
  { skip: existsSync(SW_ALL) ? false : "CelesTrak SW-All archive not cached locally" }, async () => {
  copyFileSync(SW_ALL, join(process.env.SW_CACHE_DIR!, "celestrak-sw-all.txt"));
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 404 }); // no network: archive comes from the cache copy
  try {
    const starlink = await buildReplay({ eventId: "starlink-2022" });
    assert.ok(starlink.flag && starlink.flag.leadHours !== null && starlink.flag.leadHours > 0, "drag flag precedes launch");
    assert.equal(starlink.flag!.g, 0, "flag raised while the NOAA G scale was still G0");
    const coa = starlink.coa!;
    assert.equal(coa.status, "assessed");
    assert.ok(["orange", "red"].includes(coa.plan!.severity), "proceeding as planned was DEGRADED or worse");
    const rec = coa.coas.find(c => c.recommended)!;
    assert.notEqual(rec.kind, "proceed", "hindsight recommends acting");
    assert.ok(["green", "yellow"].includes(rec.severity));
    assert.ok(coa.assumptions.some(a => a.includes("Hindsight")));
    const gannon = await buildReplay({ eventId: "gannon-2024" });
    assert.equal(gannon.coa, null);
    assert.equal(Math.max(...gannon.periods.map(p => p.g ?? 0)), 5);
    const d400 = gannon.periods.reduce((m, p) => Math.max(m, p.drag.find(d => d.altitudeKm === 400)?.densityRatio ?? 0), 0);
    assert.ok(d400 > 2, `Gannon 400 km density x${d400.toFixed(2)}`);
  } finally { globalThis.fetch = oldFetch; }
});
