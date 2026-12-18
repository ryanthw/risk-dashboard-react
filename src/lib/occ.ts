/**
 * OCC option symbols for the book's trades, as the live_snapshot row names them
 * (see supabase/migrations/0014_live_snapshot.sql): an equity or index is its
 * ticker; an option is root + yymmdd + C/P + the strike x 1000 in 8 digits, with
 * no padding (SPY261218C00600000).
 *
 * - shares: the ticker only (no option legs).
 * - single legs: one contract at `strike`; a put for csp, short_put and long_put,
 *   a call for cc, short_call and long_call.
 * - spreads: two contracts, at `strike` then `strike_2`; puts for pcs and pds,
 *   calls for ccs and cds.
 * - SPX, NDX and RUT trade under their weekly root except on the monthly (third
 *   Friday) expiry.
 *
 * Expired contracts (before `today`, New York time) and legs with no strike or
 * expiration, or a strike that doesn't fit the format, give no symbol. The test
 * vectors in occ.test.ts are shared with the row's writer, so the two can't drift.
 */
import type { TradeType } from "@/types";

const PUTS = new Set<TradeType>(["csp", "short_put", "long_put"]);
const CALLS = new Set<TradeType>(["cc", "short_call", "long_call"]);
const SPREADS: Partial<Record<TradeType, "C" | "P">> = { pcs: "P", pds: "P", ccs: "C", cds: "C" };

const INDEX_WEEKLY_ROOT: Record<string, string> = { SPX: "SPXW", NDX: "NDXP", RUT: "RUTW" };
const ROOT_UNDERLYING: Record<string, string> = { SPXW: "SPX", NDXP: "NDX", RUTW: "RUT", VIXW: "VIX" };

const TICKER = /^[A-Z][A-Z0-9]{0,9}(?:\.[A-Z0-9]{1,4})?$/;
const OPTION = /^([A-Z][A-Z0-9]{0,5})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** A date as `YYYY-MM-DD`; compared as strings. */
export type IsoDate = string;

export interface OccTrade {
  ticker: string;
  trade_type: TradeType;
  strike: number | null;
  strike_2: number | null;
  expiration: string | null;
}

/** Today in New York, as YYYY-MM-DD. */
export function todayEt(now: Date = new Date()): IsoDate {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The OCC spelling of a ticker: upper case, class shares with "." (BRK.B). */
export function tickerSymbol(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/[/-]/g, ".");
}

export function isTicker(s: string): boolean {
  return TICKER.test(s);
}

function parseIso(d: IsoDate): { y: number; m: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? { y: Number(m[1]), m: Number(m[2]), day: Number(m[3]) } : null;
}

export function thirdFriday(d: IsoDate): boolean {
  const p = parseIso(d);
  if (!p) return false;
  const weekday = new Date(Date.UTC(p.y, p.m - 1, p.day)).getUTCDay();
  return weekday === 5 && p.day >= 15 && p.day <= 21;
}

export function optionRoot(ticker: string, expiration: IsoDate): string {
  const weekly = INDEX_WEEKLY_ROOT[ticker];
  return weekly && !thirdFriday(expiration) ? weekly : ticker;
}

/**
 * The strike in thousandths, or null if it isn't a whole number of them or
 * doesn't fit 8 digits. Goes through the decimal string so 600.5 stays exact.
 */
function strikeMillis(strike: number): number | null {
  if (!Number.isFinite(strike) || strike <= 0) return null;
  const s = String(strike);
  if (/e/i.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  if (frac.length > 3) return null;
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
  return milli > 0 && milli < 100_000_000 ? milli : null;
}

export function optionSymbol(
  root: string,
  expiration: IsoDate,
  right: "C" | "P",
  strike: number,
): string | null {
  const p = parseIso(expiration);
  const milli = strikeMillis(strike);
  if (!p || milli == null) return null;
  const yy = String(p.y % 100).padStart(2, "0");
  const mm = String(p.m).padStart(2, "0");
  const dd = String(p.day).padStart(2, "0");
  const sym = `${root}${yy}${mm}${dd}${right}${String(milli).padStart(8, "0")}`;
  return OPTION.test(sym) ? sym : null;
}

/** The option contracts of a trade, in the order strike, strike_2 (none for shares). */
export function legs(t: OccTrade, today: IsoDate): string[] {
  let strikes: (number | null)[];
  let right: "C" | "P";
  if (PUTS.has(t.trade_type)) [strikes, right] = [[t.strike], "P"];
  else if (CALLS.has(t.trade_type)) [strikes, right] = [[t.strike], "C"];
  else if (SPREADS[t.trade_type]) [strikes, right] = [[t.strike, t.strike_2], SPREADS[t.trade_type]!];
  else return [];
  if (!t.expiration || strikes.some((s) => s == null)) return [];
  const exp = t.expiration.slice(0, 10);
  if (exp < today) return [];
  const root = optionRoot(tickerSymbol(t.ticker), exp);
  const out: string[] = [];
  for (const k of strikes) {
    const sym = optionSymbol(root, exp, right, k!);
    if (sym) out.push(sym);
  }
  return out;
}

/** The underlying of an OCC symbol: itself for an equity or index. */
export function underlyingOf(symbol: string): string {
  const m = OPTION.exec(symbol);
  if (!m) return symbol;
  return ROOT_UNDERLYING[m[1]] ?? m[1];
}
