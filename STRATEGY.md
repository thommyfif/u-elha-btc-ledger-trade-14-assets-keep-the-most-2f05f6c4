# STRATEGY.md — BTC Ledger bot

## What the bot does

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY,
each quoted in BTC, on 15-minute candles. It holds at most one asset at a
time, all-in, and otherwise sits in BTC.

**Entry.** Buy 100% of total holdings in the strongest asset when its
6-close average sits at least 0.50% above its 48-close average. "Strongest"
means the largest fast-minus-slow gap of the three assets; the buy is only
placed on that asset's own line.

**Exit.** Sell 100% when the asset's close falls at least 0.50% below its
48-close average — but never before the position has been held 24 steps
(6 hours). The minimum hold is what keeps the bot from whipsawing in a
range: in the practice window the two early round trips each cost ~1%,
and the hold filters the exits that would have chopped the rally trade.

**Drawdown guard.** If total holdings fall 5% below their peak, sell
everything on the next line. The score is final BTC times (1 − worst
drawdown), so a 5% guard caps the drawdown leg of the score; it never
fired on the practice window or on the time-reversed window, it is a
catastrophe brake only.

**Otherwise** the bot holds BTC. It never shorts (the market has no short
side: the choice is BTC or long an alt).

## Why this rule, not the default

The default here is a plain momentum chase on one asset: buy every
fast/slow cross, sell every cross back. On the practice window that
whipsaws itself to pieces in the flat first half (9–15 trades, practice
score 0.90–0.94 for the plain cross, and 0.90 on the time-reversed
window). The move away from the default, tied to this bounty, has three
parts:

1. **Slow exit, not a fast one.** The score punishes drawdown as much as
   it rewards final BTC, and a 15-minute cross flips on noise. Exiting
   only below the 48-step average, after a 6-hour minimum hold, lets the
   bot ride a real rally through its pullbacks instead of selling the dip
   and re-buying the bounce at a 0.6% round-trip cost each time.
2. **Strongest of three, not a fixed asset.** ETH, SOL and RAY have
   different characters — RAY is the noisiest (0.46% per step) and its
   crosses fire first; ETH is the steadiest. Picking the strongest gap
   each time uses all three instead of betting the window on one ticker.
3. **A hard drawdown guard.** A wild ride that ends high still loses to
   a steady one under this score, so the 5% equity guard trades a little
   upside for a capped worst drawdown.

## Bookkeeping

The bot is never told its balances. It mirrors its own ledger from the
candle lines alone: a buy or sell decided on one step fills at the next
candle's open with the 0.3% fee, exactly as the rules state, and the bot
recomputes its BTC balance, quantities and total holdings from those
fills. All arithmetic is exact `BigInt` (pBTC per whole unit, quantities
in 10^-12 units), so the mirror tracks the ledger to the pBTC.

## Determinism

No network, no wall clock, no randomness. The same candles always give
the same answers, byte for byte — verified by running the bot twice over
the practice window and diffing the action logs (see BUILD NOTE).

## Backtest (practice window, 2026-12-01 to 2026-12-04, 288 steps)

Local grader (`grade-local --driver process`):

| window | score (BTC) | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| full practice | 1.0406 | 1.0773 | 3.41% | 7 |
| first half (steps 0–143) | 0.9581 | — | — | — |
| second half (steps 144–287) | 1.0539 | — | — | — |
| time-reversed (stress) | 0.9497 | 0.9759 | 2.68% | 4 |
| constant prices (stress) | 1.0000 | 1.0000 | 0% | 0 |

Holding 1 BTC scores 1.0000 by definition, so the practice margin over
holding is +0.0406 BTC of score. The first half is flat/ranging and costs
the bot ~4% in two whipsaw round trips; the second half is a steady
altcoin rally (+8–9% vs BTC) that the bot rides almost whole. On the
time-reversed window — the same moves as a decline — the bot loses only
2.4% of final BTC and stays prize-eligible (4 filled trades), where a
plain cross loses ~10%.

Parameters were tuned on the practice window only and kept few on purpose
(fast 6, slow 48, entry/exit 0.50%, hold 24 steps, guard 5%) so the rule
generalises to the unseen final window instead of overfitting one rally.
The final window (2026-12-11 to 2026-12-14) is future data; nothing here
was fitted to it.

## Limits

- One trade per asset per step; a rotation out of one asset and into
  another takes two steps (sell fills next open, then buy).
- The last step never carries an order: it cannot fill.
- 300 s wall budget for the whole run; this bot answers each line in
  well under a millisecond (two moving averages over ≤ 48 closes).
