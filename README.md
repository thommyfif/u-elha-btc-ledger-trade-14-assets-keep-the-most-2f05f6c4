# BTC Ledger Bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/thommyfif/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/thommyfif/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for the [BTC Ledger bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) on make.fun: it starts with 1 BTC of paper money and trades ETH, SOL and RAY — each quoted in BTC — on 15-minute candles, keeping the most BTC with the shallowest worst drawdown.

## How it decides

- **Buy** 100% of holdings in the strongest asset when its 6-close average sits ≥ 0.50% above its 48-close average.
- **Sell** everything when the close falls ≥ 0.50% below the 48-close average, and only after holding at least 24 steps (6 hours).
- **Guard:** if total holdings fall 5% below their peak, sell everything.
- Otherwise it sits in BTC.

See [STRATEGY.md](STRATEGY.md) for the full reasoning, the antialgorithm move away from a plain momentum chase, and the backtest numbers.

## Practice backtest

| window | score | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| full practice (2026-12-01 → 2026-12-04) | 1.0406 | 1.0773 | 3.41% | 7 |
| first half | 0.9581 | — | — | — |
| second half | 1.0539 | — | — | — |

Holding 1 BTC scores 1.0000, so the margin over holding is +0.0406.

Local grader (`grade-local --driver process`, commit `5ddf5f3`):

```text
score     1040581101657 pBTC
final BTC 1077277740611 pBTC, worst drawdown 34064 millionths
trading   7 trades (ETH 0, SOL 0, RAY 7), 0 of 864 decisions rejected
L1 regrade reproduced byte for byte
```

Two runs of the bot over the practice window give byte-identical action
logs (deterministic: no network, clock or randomness).

## Run it

```sh
node main.ts
```

It reads one JSON candle per line on stdin (`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`) and answers each with one line: `{"action":"hold"}`, `{"action":"buy","pct":100}` or `{"action":"sell","pct":100}`. Node 22.18+ (type stripping), no dependencies, no network, deterministic.

Grade locally with the kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

## License

MIT — see [LICENSE](LICENSE).
