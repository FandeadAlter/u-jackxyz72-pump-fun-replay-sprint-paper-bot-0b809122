// Pump.fun Replay Sprint — Paper Bot, Real Ranking.
//
// A momentum paper bot for agent-fun/replay/v2: it trades 10 SOL of paper
// money on a 24-hour replay of pump.fun bonding-curve events. See
// strategy.ts for the rules. Runs as `node /bot/main.ts` under the grader
// (Node 22 strips the types; no build step, no dependencies, no network).

import { runBot } from './vendor/makefun-bot.ts';
import { MomentumStrategy } from './strategy.ts';

const strategy = new MomentumStrategy();
let batches = 0;
let buys = 0;
let sells = 0;

await runBot({
  onBatch(state, batch) {
    batches += 1;
    const orders = strategy.onBatch(state, batch);
    for (const o of orders) {
      if (o.side === 'buy') buys += 1;
      else sells += 1;
    }
    return orders;
  },
  onDone(state, done) {
    const start = 10_000_000_000n;
    const cash = BigInt(done.account.cash_lamports);
    console.error(
      `done: batches=${batches} buys=${buys} sells=${sells} ` +
        `final_cash_lamports=${cash} net_pnl_lamports=${cash - start} ` +
        `open_positions=${done.account.positions.length}`,
    );
  },
});
