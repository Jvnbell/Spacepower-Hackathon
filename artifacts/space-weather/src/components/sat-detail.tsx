import { X } from "lucide-react";
import type { FleetRow, Geo } from "@/lib/sats";
import { SEV_HEX, SEV_LABEL } from "@/lib/sw";

export function SatDetail({ row, geo, onClose }: { row: FleetRow; geo: Geo | null; onClose: () => void }) {
  const s = row.sat;
  const kv = (k: string, v: string) => (
    <div className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span>{v}</span></div>
  );
  return (
    <div className="rise w-[250px] bg-background/85 backdrop-blur rounded-lg border border-border p-3 text-[11px] font-mono space-y-1" data-testid="card-sat-detail">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-2.5 w-2.5 rounded-full shrink-0" style={{ background: SEV_HEX[row.sev] }} />
        <div className="min-w-0 flex-1">
          <div className="font-display text-sm font-bold uppercase leading-tight truncate" data-testid="text-sat-name">{s.name}</div>
          <div className="text-muted-foreground">{s.group} · {s.regime}{s.synthetic ? " · SYNTHETIC" : ""}</div>
        </div>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Close" data-testid="button-close-sat"><X className="h-3.5 w-3.5" /></button>
      </div>
      <div className="font-sans text-[11px] pt-1" style={{ color: SEV_HEX[row.sev] }}>{SEV_LABEL[row.sev]} · {row.driver}</div>
      {kv("Perigee / apogee", `${s.perigeeKm.toFixed(0)} / ${s.apogeeKm.toFixed(0)} km`)}
      {kv("Inclination", `${s.inclination.toFixed(1)} deg`)}
      {geo ? kv("Sub-point", `${geo.lat.toFixed(1)}, ${geo.lon.toFixed(1)} @ ${geo.altKm.toFixed(0)} km`) : kv("Sub-point", "N/A (propagation failed)")}
      {kv("Density ratio", row.densityRatio == null ? "N/A" : `x${row.densityRatio.toFixed(2)}`)}
      {kv("Along-track 24h", row.alongTrackKm24h == null ? "N/A" : `${row.alongTrackKm24h.toFixed(1)} km`)}
      {s.synthetic && <div className="font-sans text-[10px] text-accent pt-1">Scenario orbit added for this replay; not a live catalog object.</div>}
    </div>
  );
}
