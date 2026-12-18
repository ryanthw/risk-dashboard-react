/**
 * The live part of a trade card: a provenance chip, the underlying's live price
 * and day change, each leg's bid × ask, the market value, and the feed's Greeks
 * next to the model's. Market values are labelled as market: the card's other
 * figures stay the model's.
 */
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { fmtNum, fmtUsd, pnlClass } from "@/lib/format";
import type { Greeks } from "@/engine/blackScholes";
import type { LiveTrade, Provenance } from "../withLive";

export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function fmtAge(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function chipText(p: Provenance, now: number, lastEventAt: number | null, storedAt: string | null) {
  if (p === "live") return lastEventAt == null ? "LIVE" : `LIVE ${fmtAge(now - lastEventAt)}`;
  if (p === "model") return "MODEL";
  const t = storedAt ? Date.parse(storedAt) : NaN;
  return Number.isFinite(t) ? `REFRESHED ${fmtAge(now - t)}` : "REFRESHED";
}

export function ProvenanceChip({
  provenance,
  reason,
  lastEventAt,
  storedAt,
}: {
  provenance: Provenance;
  reason: string | null;
  lastEventAt: number | null;
  storedAt: string | null;
}) {
  const now = useNow();
  return (
    <Badge
      variant={provenance === "live" ? "gain" : provenance === "model" ? "outline" : "muted"}
      className="text-[0.6rem] font-semibold tracking-wide tnum"
      title={reason ?? undefined}
    >
      {chipText(provenance, now, lastEventAt, storedAt)}
    </Badge>
  );
}

const LEG = /([CP])(\d{8})$/;

export function legLabel(occ: string): string {
  const m = LEG.exec(occ);
  if (!m) return occ;
  return `${m[1]} ${Number(m[2]) / 1000}`;
}

const px = (n: number | null) => (n == null ? "—" : fmtNum(n, 2));

export default function LiveRow({
  live,
  lastEventAt,
  storedAt,
  modelGreeks,
}: {
  live: LiveTrade;
  lastEventAt: number | null;
  storedAt: string | null;
  modelGreeks: Greeks;
}) {
  const u = live.underlying;
  return (
    <div className="mt-2.5 space-y-1 rounded-md border border-border/70 bg-secondary/30 px-2.5 py-2 text-[0.7rem]">
      <div className="flex items-center justify-between gap-2">
        <ProvenanceChip
          provenance={live.provenance}
          reason={live.reason}
          lastEventAt={lastEventAt}
          storedAt={storedAt}
        />
        {u.live != null && (
          <span className="tnum">
            <span className="font-medium">{px(u.live)}</span>
            {u.dayChangePct != null && (
              <span className={`ml-1.5 ${pnlClass(u.dayChangePct)}`}>
                {u.dayChangePct >= 0 ? "+" : ""}
                {fmtNum(u.dayChangePct, 2)}%
              </span>
            )}
          </span>
        )}
      </div>

      {live.legs.map((l) => (
        <div key={l.occ} className="flex justify-between tnum text-muted-foreground">
          <span>
            {l.sign > 0 ? "+" : "−"} {legLabel(l.occ)}
          </span>
          <span>
            {l.streaming ? (
              <>
                {px(l.bid)} × {px(l.ask)} · mid {px(l.mid)}
              </>
            ) : (
              "not streaming"
            )}
          </span>
        </div>
      ))}

      {live.market && (
        <div className="flex justify-between tnum">
          <span className="text-muted-foreground">Market</span>
          <span title="At the mid · closing at the worse side · the spread's cost to close">
            {fmtUsd(live.market.mid)} · {fmtUsd(live.market.natural)} to close · spread{" "}
            {fmtUsd(live.market.spreadCost)}
          </span>
        </div>
      )}

      {live.feedGreeks && live.legs.length > 0 && (
        <div className="flex justify-between tnum">
          <span className="text-muted-foreground">Δ · Θ feed / model</span>
          <span>
            {fmtNum(live.feedGreeks.delta, 0)} / {fmtNum(modelGreeks.delta, 0)} ·{" "}
            {fmtUsd(live.feedGreeks.theta)} / {fmtUsd(modelGreeks.theta)}
          </span>
        </div>
      )}
    </div>
  );
}
