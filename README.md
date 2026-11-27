# Pump.fun Replay Sprint — Confirmed Momentum, Tight Exits

[![make.fun](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/FandeadAlter/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/FandeadAlter/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122)

A momentum paper bot for the [Pump.fun Replay Sprint — Paper Bot, Real Ranking](https://make.fun/bounty/u-jackxyz72-pump-fun-replay-sprint-paper-bot-0b809122) bounty on [make.fun](https://make.fun). It trades 10 SOL of paper money on a 24-hour replay of pump.fun bonding-curve events. Nothing is traded for real.

## How it trades

Pump.fun coins live fast and die fast, and the only ones worth holding are the ones that run hard in their first seconds: in the house dev window the median coin lives about 5.5 minutes and ends the window down ~40% from where a momentum entry would trigger, but the coins that eventually graduate reach 2x within 0–81 slots of their first trade and then grind to 7–14x with only 13–31% pullbacks — while a coin that needs more than ~300 slots to reach 1.8x never graduates at all. The bot therefore only buys a coin in its first ~50 slots, once a big run is confirmed, risks one small fixed stake, and protects the downside two ways: a hard stop, and an immediate exit on the first burst of selling while the position is below +30%.

- **Entry** — a coin less than ~50 slots old, price already up 80–300% off its first trade, buys dominating the last 10 trades (7+ buys, 0.30+ SOL), at least 6 distinct buyers, at least 2 SOL of buys behind it, and at least 5 SOL of real reserves so the 1%-of-reserve size cap fits a real buy.
- **Size** — 0.05 SOL per buy (less when the size cap binds, never under 0.02 SOL so every round trip clears the 0.01 SOL guardrail). At most 5 open positions, one entry per coin.
- **Exits** — hard stop at −10% of cost basis; trailing stop once up 50% (sell on a 25% retracement from the peak); immediate exit when 0.20+ SOL is sold in a single batch while the position is below +30% (the buyers have left); recycle a position that goes nowhere after ~1200 slots. No take-profit and no pyramiding: the dev data shows selling into strength caps exactly the runs that pay for the losers.

## Fees

A round trip costs ~1.25% of the traded amount per side in curve fees plus a 105,000-lamport transaction fee per order, so a 0.05 SOL stake needs roughly a 3% move to break even. The entry bar (+80%) and the exits (−10% stop, +50% trail arm) all sit far outside that band, and the bot prefers not trading over a marginal trade.

## Determinism

Every decision is a pure function of the slot number, the events and the account the harness reports — no clock, no environment, no randomness — so two runs of the same window produce the same action log byte for byte, as the `agent-fun/replay/v2` harness requires.

## Layout

- `main.ts` — entry point, run by the grader as `node /bot/main.ts`
- `strategy.ts` — the strategy (entry, pyramid, exits, flow tracking)
- `vendor/makefun-bot.ts` — the house SDK shim, byte-identical to the kit's `sdk/ts/makefun-bot.ts`
- `tools/sim.ts` — a small local replay simulator used to verify the bot on synthetic data
- `tests/strategy.test.ts` — unit tests for the strategy math

## Verify locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot <this-repo> --driver process
```

## License

MIT — see [LICENSE](LICENSE).
