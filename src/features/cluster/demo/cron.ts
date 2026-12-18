/**
 * Just enough cron for the demo's schedules: "M H * * D" where D is "*", a number or a
 * range ("1-5"), evaluated in an IANA time zone. Fin-Net's own parser (cron.py) is
 * complete; the demo only has to place its seeded runs and the next fire.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface ZonedParts {
  y: number;
  m: number; // 1-12
  d: number;
  hh: number;
  mm: number;
  dow: number; // 0 = Sunday
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function parts(ms: number, tz: string): ZonedParts {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    hh: Number(p.hour),
    mm: Number(p.minute),
    dow: DOW[p.weekday as string] ?? 0,
  };
}

/** UTC ms of a wall-clock time in `tz` (exact except inside a DST jump). */
function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = parts(guess, tz);
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) - guess;
  return guess - offset;
}

interface SimpleCron {
  minute: number;
  hour: number;
  days: Set<number>;
}

export function parseSimpleCron(expr: string): SimpleCron {
  const [mi, h, dom, mon, dow] = expr.trim().split(/\s+/);
  if (dom !== "*" || mon !== "*") throw new Error(`unsupported cron for the demo: ${expr}`);
  const days = new Set<number>();
  if (dow === "*") [0, 1, 2, 3, 4, 5, 6].forEach((x) => days.add(x));
  else if (dow.includes("-")) {
    const [a, b] = dow.split("-").map(Number);
    for (let x = a; x <= b; x++) days.add(x % 7);
  } else dow.split(",").forEach((x) => days.add(Number(x) % 7));
  return { minute: Number(mi), hour: Number(h), days };
}

/** Fires of `expr` in (fromMs, toMs], oldest first. */
export function firesBetween(expr: string, tz: string, fromMs: number, toMs: number): number[] {
  const c = parseSimpleCron(expr);
  const out: number[] = [];
  // Walk calendar days in the zone, from a day before `from` to a day after `to`.
  for (let t = fromMs - DAY; t <= toMs + DAY; t += DAY) {
    const p = parts(t, tz);
    if (!c.days.has(p.dow)) continue;
    const fire = zonedToUtc(p.y, p.m, p.d, c.hour, c.minute, tz);
    if (fire > fromMs && fire <= toMs && !out.includes(fire)) out.push(fire);
  }
  return out.sort((a, b) => a - b);
}

export function nextFire(expr: string, tz: string, afterMs: number): number | null {
  return firesBetween(expr, tz, afterMs, afterMs + 8 * DAY)[0] ?? null;
}

/** The latest `n` fires at or before `beforeMs`, newest first. */
export function previousFires(expr: string, tz: string, beforeMs: number, n: number): number[] {
  return firesBetween(expr, tz, beforeMs - (n + 4) * 2 * DAY, beforeMs).reverse().slice(0, n);
}
