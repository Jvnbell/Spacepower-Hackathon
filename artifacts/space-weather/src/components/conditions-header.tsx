import { RefreshCw, Radio } from "lucide-react";
import type { Conditions, Tec } from "@workspace/api-client-react";
import { fmtNum, fmtUtc, kpSev, scaleSev, SEV_HEX, ago, type Sev } from "@/lib/sw";

function Readout({ label, value, sev, sub, id }: { label: string; value: string; sev: Sev; sub?: string; id: string }) {
  return (
    <div className={`sev-${sev} relative pl-3 pr-4 py-1.5 min-w-[78px]`} data-testid={`readout-${id}`}>
      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded" style={{ background: SEV_HEX[sev] }} />
      <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div className="font-mono text-lg leading-tight font-semibold" style={{ color: sev === "unknown" ? "hsl(var(--muted-foreground))" : undefined }}>
        {value}
      </div>
      {sub && <div className="text-[10px] font-mono text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function ConditionsHeader({
  current,
  generatedAt,
  fetching,
  onRefresh,
  tec = null,
}: {
  tec?: Tec | null;
  current: Conditions | null;
  generatedAt: string | null;
  fetching: boolean;
  onRefresh: () => void;
}) {
  const c = current;
  const bzSev: Sev = c?.bz == null ? "unknown" : c.bz <= -10 ? "orange" : c.bz <= -5 ? "yellow" : "green";
  const windSev: Sev = c?.windSpeed == null ? "unknown" : c.windSpeed >= 700 ? "orange" : c.windSpeed >= 500 ? "yellow" : "green";
  const flareSev: Sev = !c?.flareClass ? "unknown" : /^X/i.test(c.flareClass) ? "red" : /^M/i.test(c.flareClass) ? "orange" : "green";
  const dstSev: Sev = c?.dst == null ? "unknown" : c.dst > -30 ? "green" : c.dst > -50 ? "yellow" : c.dst > -100 ? "orange" : "red";
  const pSev: Sev = c?.protonFlux10MeV == null ? "unknown" : c.protonFlux10MeV < 10 ? "green" : c.protonFlux10MeV < 100 ? "yellow" : c.protonFlux10MeV < 10000 ? "orange" : "red";
  const eSev: Sev = c?.electronFlux2MeV == null ? "unknown" : c.electronFlux2MeV < 1000 ? "green" : c.electronFlux2MeV < 10000 ? "orange" : "red";
  const nSev: Sev = c?.density == null ? "unknown" : c.density >= 20 ? "yellow" : "green";
  const f107Sev: Sev = c?.f107 == null ? "unknown" : c.f107 >= 200 ? "yellow" : "green";
  const tecSev: Sev = tec == null ? "unknown" : tec.l1DelayM >= 20 ? "orange" : tec.l1DelayM >= 10 ? "yellow" : "green";
  const sci = (v: number | null | undefined) => (v == null ? "N/A" : v >= 1000 ? v.toExponential(1) : v < 1 ? v.toFixed(2) : v.toFixed(0));
  return (
    <header className="border-b border-border bg-[hsl(222_47%_4%/0.85)] backdrop-blur sticky top-0 z-40">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 lg:px-6 py-2.5">
        <div className="flex items-center gap-3 mr-auto">
          <div className="relative h-9 w-9 rounded-full border border-primary/60 grid place-items-center">
            <div className="h-3 w-3 rounded-full bg-primary" />
            <div className="absolute inset-[-4px] rounded-full border border-dashed border-accent/40 animate-[spin_18s_linear_infinite]" />
          </div>
          <div>
            <h1 className="font-display text-[15px] font-bold uppercase leading-none" data-testid="text-app-title">
              Space Weather <span className="text-primary">Mission Impact</span>
            </h1>
            <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground mt-1">
              Unclassified · Decision support · Human in the loop
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center divide-x divide-border order-last 2xl:order-none w-full 2xl:w-auto">
          <Readout id="kp" label="Kp now" value={fmtNum(c?.kp, 2)} sev={kpSev(c?.kp)} />
          <Readout id="g" label="Geomag" value={c?.g == null ? "G?" : `G${c.g}`} sev={scaleSev(c?.g)} />
          <Readout id="s" label="Radiation" value={c?.s == null ? "S?" : `S${c.s}`} sev={scaleSev(c?.s)} />
          <Readout id="r" label="Radio" value={c?.r == null ? "R?" : `R${c.r}`} sev={scaleSev(c?.r)} />
          <Readout id="wind" label="Solar wind" value={fmtNum(c?.windSpeed, 0)} sub="km/s" sev={windSev} />
          <Readout id="bz" label="IMF Bz" value={fmtNum(c?.bz, 1)} sub="nT" sev={bzSev} />
          <Readout id="density" label="Density" value={fmtNum(c?.density, 1)} sub="p/cc" sev={nSev} />
          <Readout id="flare" label="Latest flare" value={c?.flareClass ?? "N/A"} sev={flareSev} />
          <Readout id="dst" label="Dst" value={fmtNum(c?.dst, 0)} sub={`nT · 24h min ${fmtNum(c?.dstMin24h, 0)}`} sev={dstSev} />
          <Readout id="f107" label="F10.7" value={fmtNum(c?.f107, 0)} sub="sfu" sev={f107Sev} />
          <Readout id="protons" label="Protons" value={sci(c?.protonFlux10MeV)} sub=">=10 MeV pfu" sev={pSev} />
          <Readout id="electrons" label="Electrons" value={sci(c?.electronFlux2MeV)} sub={c?.electronFlux2MeV != null && c.electronFlux2MeV >= 1000 ? "GEO CHARGING ALERT" : ">=2 MeV · alert 1000"} sev={eSev} />
          <Readout id="tec" label="Peak TEC" value={tec ? tec.peakTecu.toFixed(0) : "N/A"} sub={tec ? `TECU · L1 ${tec.l1DelayM.toFixed(1)} m` : "GloTEC"} sev={tecSev} />
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono text-muted-foreground">
          <div className="text-right leading-tight">
            <div className="flex items-center gap-1.5 justify-end">
              <Radio className="h-3 w-3 text-accent blink" /> OBS {fmtUtc(c?.time)}
            </div>
            <div>SYNC {ago(generatedAt)}</div>
          </div>
          <button
            onClick={onRefresh}
            data-testid="button-refresh"
            className="h-8 w-8 grid place-items-center rounded-md border border-border hover:border-primary hover:text-primary transition-colors"
            aria-label="Refresh data"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${fetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>
    </header>
  );
}
