/**
 * The Dashboard's net-liquidity chart with windows (1D · 1W · 1M · 3M · YTD · 1Y · ALL),
 * a freshness chip, a Balance / TWR % toggle and, on 1D, the pre and post sessions
 * shaded. 1D and 1W draw the 5-minute bars; longer windows the daily snapshots. The
 * live net liquidity is a pulsing head point joined by a dashed segment: it isn't a
 * snapshot yet. Bars, head and snapshots all use the dashboard's model, so the lines meet.
 */
import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { EChart } from "@/components/charts/EChart";
import { CHART_COLORS, CHART_SURFACE, mixHex } from "@/components/charts/theme";
import { axisGrid, axisUsd, categoryAxis, tipUsd, valueAxis } from "@/components/charts/echartsTheme";
import { cn } from "@/lib/cn";
import { fmtNum, fmtPct } from "@/lib/format";
import type { CashFlow, HistoryTrade, Snapshot, Trade } from "@/types";
import { valueBars } from "../bars";
import {
  DEFAULT_WINDOW,
  WINDOWS,
  dailySeries,
  dayStarts,
  freshness,
  isIntraday,
  sessionRuns,
  twrSeries,
  type ChartWindow,
  type Freshness,
  type Pt,
} from "../chartSeries";
import type { LiveMarks } from "../marks";
import { useLiveBars } from "../useLiveBars";
import { fmtAge, useNow } from "./LiveRow";

export interface LiveEquityProps {
  snapshots: Snapshot[];
  flows: CashFlow[];
  /** False while the ledger is loading or failed: TWR is then unavailable. */
  ledgerReady: boolean;
  trades: Trade[];
  closed: HistoryTrade[];
  cash: number;
  /** Net liquidity on live inputs now; null when the marks aren't fresh. */
  head: number | null;
  marks: LiveMarks;
  highWaterMark: number | null;
  height?: number;
}

type Mode = "balance" | "twr";

export function FreshnessChip({ f }: { f: Freshness }) {
  const now = useNow();
  const text =
    f.kind === "live"
      ? `Live · ${f.since == null ? "now" : fmtAge(now - f.since)}`
      : f.kind === "delayed"
        ? "Delayed"
        : f.refreshedAt == null
          ? "Modeled"
          : `Modeled · refreshed ${fmtAge(now - f.refreshedAt)} ago`;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium tnum",
        f.kind === "live" ? "bg-gain/15 text-gain" : f.kind === "delayed" ? "bg-amber-500/15 text-amber-300" : "bg-muted text-muted-foreground",
      )}
    >
      {f.kind === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gain" />}
      {text}
    </span>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: (v: T) => string;
}) {
  return (
    <div className="inline-flex rounded-md border border-border p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          aria-pressed={o === value}
          className={cn(
            "rounded px-2 py-0.5 text-xs transition-colors",
            o === value ? "bg-primary/15 font-medium text-primary" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label(o)}
        </button>
      ))}
    </div>
  );
}

const timeLabel = (t: number, withDay: boolean) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    ...(withDay ? { weekday: "short" } : {}),
    hour: "numeric",
    minute: "2-digit",
  }).format(t);

export function buildOption(args: {
  points: Pt[];
  head: number | null;
  now: number;
  intraday: boolean;
  window: ChartWindow;
  mode: Mode;
  highWaterMark: number | null;
}): EChartsOption {
  const { points, head, now, intraday, window, mode, highWaterMark } = args;
  const fmt = mode === "twr" ? (v: number) => `${fmtNum(v, 2)}%` : axisUsd;
  const tip = mode === "twr" ? (v: number) => `${fmtNum(v, 2)}%` : tipUsd;
  const all = head != null ? [...points, { t: now, v: head }] : points;
  const up = all.length > 1 && all[all.length - 1].v >= all[0].v;
  const color = up ? CHART_COLORS.brand : CHART_COLORS.loss;
  const key = (t: number) => String(t);
  const xOf = (p: Pt) => (intraday ? key(p.t) : p.t);

  const shading =
    intraday && window === "1D"
      ? sessionRuns(points).map(([a, b, s]) => [
          { xAxis: key(a), name: s === "pre" ? "Pre" : "Post", itemStyle: { color: "rgba(148,163,184,0.07)" } },
          { xAxis: key(b) },
        ])
      : [];
  const breaks = intraday && window === "1W" ? dayStarts(points).map((t) => ({ xAxis: key(t) })) : [];
  const markLines = [
    ...breaks.map((b) => ({ ...b, lineStyle: { color: CHART_COLORS.grid, type: "dashed" as const, width: 1 }, label: { show: false } })),
    ...(mode === "balance" && highWaterMark != null && Number.isFinite(highWaterMark)
      ? [{ yAxis: highWaterMark, name: "High-water mark", lineStyle: { color: CHART_COLORS.text, opacity: 0.4, type: "dashed" as const, width: 1.5 }, label: { formatter: "HWM", color: CHART_COLORS.text, fontSize: 10, position: "insideEndTop" as const } }]
      : []),
  ];

  const last = points[points.length - 1];
  return {
    grid: { ...axisGrid(), left: 8, bottom: 32 },
    xAxis: intraday
      ? {
          ...categoryAxis(),
          name: undefined,
          boundaryGap: false,
          data: all.map((p) => key(p.t)),
          axisLabel: { color: CHART_COLORS.muted, formatter: (v: string) => timeLabel(Number(v), window === "1W") },
        }
      : { ...categoryAxis(), type: "time" as const, name: undefined },
    yAxis: { ...valueAxis(undefined, fmt), scale: true },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "cross" },
      valueFormatter: (v: unknown) => tip(Number(v)),
    },
    series: [
      {
        type: "line",
        name: mode === "twr" ? "TWR" : "Net Liquidity",
        smooth: false,
        showSymbol: !intraday,
        symbolSize: 6,
        data: points.map((p) => [xOf(p), p.v]),
        lineStyle: { color, width: intraday ? 2 : 2.5 },
        itemStyle: { color },
        areaStyle: { color: mixHex(color, CHART_SURFACE, 0.78), opacity: 0.6 },
        markArea: shading.length ? { silent: true, data: shading as never, label: { color: CHART_COLORS.muted, fontSize: 10 } } : undefined,
        markLine: markLines.length ? { silent: true, symbol: "none", data: markLines as never } : undefined,
      },
      ...(head != null && last
        ? [
            {
              type: "line" as const,
              name: "Live",
              data: [
                [xOf(last), last.v],
                [intraday ? key(now) : now, head],
              ],
              showSymbol: false,
              lineStyle: { color, width: 1.5, type: "dashed" as const },
              tooltip: { show: false },
            },
          ]
        : []),
      ...(head != null
        ? [
            {
              type: "effectScatter" as const,
              name: "Live now",
              data: [[intraday ? key(now) : now, head]],
              symbolSize: 7,
              rippleEffect: { scale: 3, brushType: "stroke" as const },
              itemStyle: { color },
            },
          ]
        : []),
    ],
  };
}

export default function LiveEquity(props: LiveEquityProps) {
  const { snapshots, flows, ledgerReady, trades, closed, cash, head, marks, highWaterMark, height = 340 } = props;
  const [window, setWindow] = useState<ChartWindow>(DEFAULT_WINDOW);
  const [mode, setMode] = useState<Mode>("balance");
  const intraday = isIntraday(window);
  const bars = useLiveBars(intraday ? window : null);
  // The head point's time: it moves on with each render that brings a new value.
  const now = useMemo(() => Date.now(), [head, marks]); // eslint-disable-line react-hooks/exhaustive-deps

  const balance = useMemo<Pt[]>(() => {
    if (!intraday) return dailySeries(snapshots, window, now);
    return valueBars(bars.data ?? [], { trades, closed, cash, flows }).map((b) => ({
      t: b.t,
      v: b.netLiq,
      session: b.session,
    }));
  }, [intraday, window, snapshots, bars.data, trades, closed, cash, flows, now]);

  // TWR runs over the window including the head point, and is drawn the same way.
  const twr = useMemo(() => {
    if (mode !== "twr" || !ledgerReady) return null;
    const withHead = head != null ? [...balance, { t: now, v: head }] : balance;
    return twrSeries(withHead, flows);
  }, [mode, ledgerReady, balance, head, now, flows]);

  const showTwr = mode === "twr" && twr != null;
  const points = showTwr ? (head != null ? twr.slice(0, -1) : twr) : balance;
  const headValue = showTwr ? (head != null ? twr[twr.length - 1].v : null) : head;

  const lastSnapshot = snapshots.length ? Date.parse(snapshots[snapshots.length - 1].ts) : null;
  const f = freshness(marks, lastSnapshot);

  const option = useMemo(
    () => buildOption({ points, head: headValue, now, intraday, window, mode: showTwr ? "twr" : "balance", highWaterMark }),
    [points, headValue, now, intraday, window, showTwr, highWaterMark],
  );

  const empty = points.length === 0 && headValue == null;
  const total = showTwr && twr && twr.length ? twr[twr.length - 1].v : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Segmented options={WINDOWS} value={window} onChange={setWindow} label={(w) => w} />
        <div className="flex items-center gap-2">
          <FreshnessChip f={f} />
          <Segmented
            options={["balance", "twr"] as const}
            value={mode}
            onChange={setMode}
            label={(m) => (m === "balance" ? "Balance" : "TWR %")}
          />
        </div>
      </div>
      {empty ? (
        <div className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>
          {intraday ? (bars.isLoading ? "Loading bars…" : "No intraday bars yet.") : "No snapshots in this window."}
        </div>
      ) : (
        <EChart height={height} option={option} />
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {showTwr
          ? `Time-weighted return over the window${total != null ? `: ${total >= 0 ? "+" : ""}${fmtPct(total, 2)}` : ""}; deposits and withdrawals are taken out.`
          : mode === "twr"
            ? "TWR needs two points in the window and the cash ledger; showing balance."
            : intraday
              ? `Five-minute bars${window === "1D" ? "; pre and post sessions shaded" : "; dashed lines mark each day"}.`
              : "Daily snapshots."}
        {headValue != null ? " The dashed end is live and not yet a snapshot." : ""}
      </p>
    </div>
  );
}
