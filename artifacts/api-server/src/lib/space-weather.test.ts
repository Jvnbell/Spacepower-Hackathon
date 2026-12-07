import { test } from "node:test";
import assert from "node:assert/strict";
import { gFromKp, missionImpacts } from "./mission-impacts";
import { numeric, records, parseOutlook } from "./noaa";
import { spaceWeatherSnapshot } from "./space-weather";
import { GetSpaceWeatherResponse } from "@workspace/api-zod";

test("NOAA G scale boundaries and unknown risks stay explicit", () => {
  for (const [kp,g] of [[0,0],[4.99,0],[5,1],[5.67,1],[6,2],[7,3],[8,4],[8.67,4],[9,5]]) {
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
    if (path.includes("plasma") || path.includes("/mag-")) return new Response("",{status:404});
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
    assert.equal(result.current.windSpeed,null);
    assert.equal(result.current.bz,null);
    assert.equal(result.current.flareClass,"C5.0");
    assert.equal(result.sources.filter(s=>s.status==="unavailable").length,2);
    assert.equal(result.alerts.length,1);
    assert.equal(result.aurora.coordinates.length,1);
    const selected = result.periods.find(p=>p.time===slot)!;
    assert.equal(selected.kp,6);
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
    assert.equal(calls,9);
    await spaceWeatherSnapshot();
    assert.equal(calls,9,"all feeds including failures are cached to avoid retry floods");
  } finally {globalThis.fetch = oldFetch;}
});
