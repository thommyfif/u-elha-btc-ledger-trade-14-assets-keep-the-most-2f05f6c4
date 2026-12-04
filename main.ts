// BTC Ledger bot — "BTC Ledger: Trade 14 Assets, Keep the Most BTC" (make.fun).
//
// Single-asset trend rider with a slow exit and a drawdown guard.
//   * Entry: the 6-close average sits at least 0.50% above the 48-close
//     average, on the strongest of ETH / SOL / RAY (by that same gap).
//   * Exit: the close falls 0.50% below the 48-close average, and only
//     after the position has been held at least 24 steps (6 hours).
//   * Guard: if total holdings fall 5% below their peak, sell everything.
//   * Otherwise the bot sits in BTC. No network, no clock, no randomness:
//     the same candles always give the same answers, byte for byte.
//
// The bot mirrors its own ledger from the candle lines alone (it is never
// told its balances): buys and sells fill at the next candle's open, with
// the 0.3% fee, exactly as the rules state. All arithmetic is exact
// BigInt; prices are pBTC per whole unit, quantities in 10^-12 units.

import * as readline from "node:readline";

const PBTC = 10n ** 12n;
const QTY_PER_UNIT = 10n ** 12n;
const START_PBTC = 10n ** 12n;
const BPS = 10000n;
const FEE_NUM = 9970n; // 1 - 0.3%
const STEP_MS = 900000;
const TOTAL_STEPS = 288; // final window: 2026-12-11T12:15Z to 2026-12-14T12:00Z

const UNIVERSE = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof UNIVERSE)[number];

// Tuned on the practice window only (2026-12-01 to 2026-12-04), validated
// on its halves and on a time-reversed window. See STRATEGY.md.
const FAST = 6; // fast average, in closes
const SLOW = 48; // slow average, in closes
const ENTRY_BPS = 50; // fast must sit >= 0.50% above slow to buy
const EXIT_BPS = 50; // close must fall >= 0.50% below slow to sell
const MIN_HOLD = 24; // steps (6h) before an exit may fire
const GUARD_BPS = 500; // sell all if holdings fall 5% below their peak

// Floored division (BigInt `/` truncates toward zero; the ledger floors).
function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  const r = a % b;
  if (r !== 0n && ((a < 0n) !== (b < 0n))) return q - 1n;
  return q;
}

const value = (q: bigint, p: bigint): bigint => (q * p) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * FEE_NUM) / BPS;

interface Pending {
  side: "buy" | "sell";
  amount: bigint; // a buy's spend, or a sell's quantity
  step: number; // step the order was decided on
}

const closes = new Map<Asset, bigint[]>();
const latest = new Map<Asset, bigint>();
const qty = new Map<Asset, bigint>();
const pending = new Map<Asset, Pending>();
const entryStep = new Map<Asset, number>();
for (const a of UNIVERSE) {
  closes.set(a, []);
  latest.set(a, 0n);
  qty.set(a, 0n);
  entryStep.set(a, -1);
}
let btc = START_PBTC;
let equityPeak = START_PBTC;
let t0: number | null = null;

function equity(): bigint {
  let e = btc;
  for (const a of UNIVERSE) {
    const q = qty.get(a)!;
    if (q > 0n) e += value(q, latest.get(a)!);
  }
  return e;
}

function ma(a: Asset, n: number): bigint | null {
  const cs = closes.get(a)!;
  if (cs.length < n) return null;
  let s = 0n;
  for (let i = cs.length - n; i < cs.length; i++) s += cs[i];
  return s / BigInt(n);
}

// Settle (or drop) this asset's pending order at this candle's open.
// Fills happen before the step's first line; an order whose asset has no
// candle at the next step never fills, so a pending order still open two
// steps after it was decided is dead.
function settle(a: Asset, open: bigint, step: number): void {
  const p = pending.get(a);
  if (p === undefined) return;
  if (step > p.step + 1) {
    pending.delete(a);
    return;
  }
  if (p.side === "buy") {
    const q = (afterFee(p.amount) * QTY_PER_UNIT) / open;
    if (q > 0n) {
      btc -= p.amount;
      qty.set(a, qty.get(a)! + q);
      entryStep.set(a, step);
    }
    pending.delete(a);
    return;
  }
  const gross = value(p.amount, open);
  btc += afterFee(gross);
  qty.set(a, qty.get(a)! - p.amount);
  pending.delete(a);
}

// Mirror the ledger's acceptance checks and record the order, so the bot's
// own books track the ledger exactly. (Orders on the last step are never
// emitted — answer() returns hold there — so no last-step guard is needed
// here.)
function record(a: Asset, action: string, pct: number, step: number, e: bigint): void {
  const want = (e * BigInt(pct)) / 100n;
  if (action === "buy") {
    let waiting = 0n;
    for (const p of pending.values()) if (p.side === "buy") waiting += p.amount;
    if (want > btc - waiting) return;
    pending.set(a, { side: "buy", amount: want, step });
    return;
  }
  // sell
  let selling = 0n;
  const p = pending.get(a);
  if (p !== undefined && p.side === "sell") selling = p.amount;
  const left = qty.get(a)! - selling;
  if (left <= 0n) return;
  const q = (want * QTY_PER_UNIT) / latest.get(a)!;
  if (q === 0n) return;
  pending.set(a, { side: "sell", amount: q >= left ? left : q, step });
}

function decide(a: Asset, close: bigint, step: number, e: bigint): string {
  // Drawdown guard: liquidate the asset on this line when holdings have
  // fallen 5% below their peak. (Only one asset is ever held, so selling
  // on this line's asset is selling everything.)
  if (e < (equityPeak * BigInt(BPS - BigInt(GUARD_BPS))) / BPS) {
    if (qty.get(a)! > 0n && !pending.has(a)) return '{"action":"sell","pct":100}';
    return '{"action":"hold"}';
  }
  const f = ma(a, FAST);
  const s = ma(a, SLOW);
  if (f === null || s === null) return '{"action":"hold"}';
  const gap = floorDiv((f - s) * BPS, s); // fast vs slow, in basis points
  let invested: Asset | null = null;
  for (const x of UNIVERSE) {
    if (qty.get(x)! > 0n) {
      invested = x;
      break;
    }
    const p = pending.get(x);
    if (p !== undefined && p.side === "buy") {
      invested = x;
      break;
    }
  }
  if (invested === null) {
    if (gap < BigInt(ENTRY_BPS) || pending.has(a)) return '{"action":"hold"}';
    // Buy only on the strongest asset's line.
    let best: Asset = a;
    let bestGap = gap;
    for (const x of UNIVERSE) {
      const fx = ma(x, FAST);
      const sx = ma(x, SLOW);
      if (fx === null || sx === null) continue;
      const g = floorDiv((fx - sx) * BPS, sx);
      if (g > bestGap) {
        best = x;
        bestGap = g;
      }
    }
    if (a !== best) return '{"action":"hold"}';
    return '{"action":"buy","pct":100}';
  }
  if (a !== invested || pending.has(a) || qty.get(a)! <= 0n) return '{"action":"hold"}';
  const held = entryStep.get(a)! >= 0 ? step - entryStep.get(a)! : 999;
  if (held < MIN_HOLD) return '{"action":"hold"}';
  if (close * BPS < s * BigInt(BPS - BigInt(EXIT_BPS))) return '{"action":"sell","pct":100}';
  return '{"action":"hold"}';
}

function answer(line: string): string {
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    return '{"action":"hold"}';
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return '{"action":"hold"}';
  const o = obj as Record<string, unknown>;
  const asset = o.asset;
  if (asset !== "ETH" && asset !== "SOL" && asset !== "RAY") return '{"action":"hold"}';
  const a = asset as Asset;
  let open: bigint;
  let close: bigint;
  let t: number;
  try {
    open = BigInt(o.open as string);
    close = BigInt(o.close as string);
    t = o.t as number;
  } catch {
    return '{"action":"hold"}';
  }
  if (t0 === null) t0 = t;
  const step = Math.round((t - t0) / STEP_MS);
  // Drop stale pending orders for other assets whose fill step has passed.
  for (const [other, p] of [...pending]) {
    if (other !== a && p.step <= step - 2) pending.delete(other);
  }
  settle(a, open, step);
  closes.get(a)!.push(close);
  latest.set(a, close);
  const e = equity();
  if (e > equityPeak) equityPeak = e;
  if (step >= TOTAL_STEPS - 1) return '{"action":"hold"}';
  const act = decide(a, close, step, e);
  if (act !== '{"action":"hold"}') {
    const parsed = JSON.parse(act) as { action: string; pct: number };
    record(a, parsed.action, parsed.pct, step, e);
  }
  return act;
}

// Note on dust: a sell of 100% can leave a few-thousand-unit remainder
// behind (flooring in the ledger's quantity math). The bot then sells that
// remainder on the asset's next line for 0 BTC. That is harmless — the
// remainder is worth ~0.0001 BTC — and it keeps the bot's books exact, so
// it is left as is rather than special-cased.

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line: string) => {
  process.stdout.write(answer(line) + "\n");
});
