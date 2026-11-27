// Unit tests for the momentum strategy, driven through the SDK's own
// BotState on a small synthetic replay fixture (no network, no kit).
// Run: node --test tests/strategy.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BotState, LAMPORTS_PER_SOL, type Batch, type Hello } from '../vendor/makefun-bot.ts';
import { MomentumStrategy } from '../strategy.ts';

const SOL = LAMPORTS_PER_SOL;
const MINT_A = 'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK';
const MINT_B = '9fM8yZ7xWqYp3tR2vN1bK4hJ6sD8fG5aS3dF2gH1jK9p';
const MINT_C = '4Nd1ZqY8xW2vB7nM9kL3pR6tY1uI5oP8aS0dF3gH7jK2m';

function hello(): Hello {
  return {
    type: 'hello',
    protocol: 'agent-fun/replay/v2',
    seed: '12345',
    universe: {
      program: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
      quote: 'SOL',
      mayhem: 'excluded',
      exclude_cashback: true,
      sample: { hash: 'sha256', modulus: 16, residue: 15 },
    },
    capital: { lamports: (10n * SOL).toString() },
    caps: { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16, shorts: false, leverage: false },
    latency_slots: 2,
    fees: {
      protocol_bps_fallback: 95,
      creator_bps_fallback: 30,
      base_fee_lamports: '5000',
      priority_fee_lamports: '100000',
      failed_tx_bps: 200,
    },
  };
}

let seq = 0;
function batch(slot: number, events: Batch['events'], account?: Batch['account']): Batch {
  return {
    type: 'batch',
    seq: seq++,
    slot,
    events,
    marks: [],
    fills: [],
    account: account ?? { cash_lamports: (10n * SOL).toString(), positions: [] },
  };
}

function create(slot: number, mint: string): Batch['events'][number] {
  return {
    event: 'CreateEvent',
    slot,
    signature: `sig-create-${slot}-${mint.slice(0, 4)}`,
    block_time: null,
    chain_seq: 0,
    name: 'Test',
    symbol: 'TEST',
    uri: '',
    mint,
    bonding_curve: mint,
    user: '11111111111111111111111111111111',
    creator: '11111111111111111111111111111111',
    timestamp: '0',
    virtual_token_reserves: '1000000000',
    virtual_sol_reserves: '30000000',
    real_token_reserves: '1000000000',
    token_total_supply: '1000000000',
    token_program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    is_mayhem_mode: false,
    is_cashback_enabled: false,
    quote_mint: 'So11111111111111111111111111111111111111112',
    virtual_quote_reserves: '30000000',
    creator_fee_bps: 0,
    is_holder_reward: false,
    depth: 0,
  } as unknown as Batch['events'][number];
}

function trade(
  slot: number,
  mint: string,
  seqNo: number,
  vq: bigint,
  realSol: bigint,
  isBuy: boolean,
  sol: bigint,
  user: string,
): Batch['events'][number] {
  return {
    event: 'TradeEvent',
    slot,
    signature: `sig-${slot}-${seqNo}`,
    block_time: null,
    chain_seq: seqNo,
    mint,
    sol_amount: sol.toString(),
    token_amount: '1000000',
    is_buy: isBuy,
    user,
    timestamp: '0',
    virtual_sol_reserves: vq.toString(),
    virtual_token_reserves: '1000000000',
    real_sol_reserves: realSol.toString(),
    real_token_reserves: '999000000',
    fee_recipient: '11111111111111111111111111111111',
    fee_basis_points: '95',
    fee: '0',
    creator: '11111111111111111111111111111111',
    creator_fee_basis_points: '30',
    creator_fee: '0',
    track_volume: true,
    total_unclaimed_tokens: '0',
    total_claimed_tokens: '0',
    current_sol_volume: '0',
    last_update_timestamp: '0',
    ix_name: 'buy',
    mayhem_mode: false,
    cashback_fee_basis_points: '0',
    cashback: '0',
    buyback_fee_basis_points: '0',
    buyback: '0',
    shareholders: [],
    quote_mint: 'So11111111111111111111111111111111111111112',
    quote_amount: sol.toString(),
    virtual_quote_reserves: vq.toString(),
    real_quote_reserves: realSol.toString(),
    holder_rewards_bps: '0',
    holder_rewards: '0',
    creator_fee_unclaimed: '0',
  } as unknown as Batch['events'][number];
}

const USERS = [
  'E1CrPhVtP9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'GmJybJBW9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  '7Jj1zB8w9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'GYFGSocg9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  '9NiZkjvC9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'HNAcJJU79A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
];

/** A fresh coin that runs from 0.03 to ~0.06 SOL/token on 8 buys / 2 sells. */
function runnerBatches(): Batch[] {
  const out: Batch[] = [];
  let slot = 1000;
  out.push(batch(slot, [create(slot, MINT_A)]));
  slot += 1;
  // 10 trades: price climbs 30 -> 60 (2.0x), 8 buys of 0.3 SOL, 2 small sells.
  const prices = [33n, 36n, 39n, 42n, 45n, 48n, 51n, 54n, 57n, 60n].map((x) => x * 1_000_000n);
  const events: Batch['events'] = [];
  for (let i = 0; i < 10; i++) {
    const isBuy = i !== 0 && i !== 9;
    events.push(
      trade(slot, MINT_A, i, prices[i], 6n * SOL, isBuy, isBuy ? (SOL * 3n) / 10n : SOL / 100n, USERS[i % USERS.length]),
    );
  }
  out.push(batch(slot, events));
  return out;
}

test('buys a confirmed fast runner once, at the 0.05 SOL stake', () => {
  seq = 0;
  const state = new BotState(hello());
  const strategy = new MomentumStrategy();
  const batches = runnerBatches();
  let orders: unknown[] = [];
  for (const b of batches) {
    state.applyBatch(b);
    orders = strategy.onBatch(state, b);
  }
  const buys = (orders as { side: string }[]).filter((o) => o.side === 'buy');
  assert.equal(buys.length, 1);
  assert.equal((buys[0] as { mint: string }).mint, MINT_A);
  assert.equal((buys[0] as { quote_lamports: bigint }).quote_lamports, SOL / 20n);
});

test('does not buy a coin that never runs (flat price, no flow)', () => {
  seq = 0;
  const state = new BotState(hello());
  const strategy = new MomentumStrategy();
  const flat = batch(1000, [create(1000, MINT_B)]);
  state.applyBatch(flat);
  strategy.onBatch(state, flat);
  const events: Batch['events'] = [];
  for (let i = 0; i < 10; i++) {
    events.push(trade(1001, MINT_B, i, 30_000_000n, 6n * SOL, i % 2 === 0, SOL / 100n, USERS[i % USERS.length]));
  }
  const b2 = batch(1001, events);
  state.applyBatch(b2);
  const orders = strategy.onBatch(state, b2);
  assert.equal(orders.length, 0);
});

test('weakness exit: a burst of selling below +30% sells the whole position', () => {
  seq = 0;
  const state = new BotState(hello());
  const strategy = new MomentumStrategy();
  const batches = runnerBatches();
  for (const b of batches) {
    state.applyBatch(b);
    strategy.onBatch(state, b);
  }
  // Simulate the buy filling: position of 0.05 SOL at cost, ~1.6m tokens.
  const tokens = 1_600_000n;
  const cost = (SOL * 51n) / 1000n; // ~0.051 SOL incl. fees
  const account: Batch['account'] = {
    cash_lamports: ((10n * SOL - cost) as bigint).toString(),
    positions: [{ mint: MINT_A, token_amount: tokens.toString(), cost_lamports: cost.toString() }],
  };
  // Next batch: price flat at entry, but 0.5 SOL of sells hit in one batch.
  const dump = batch(1002, [trade(1002, MINT_A, 20, 58_000_000n, 6n * SOL, false, SOL / 2n, USERS[0])], account);
  state.applyBatch(dump);
  const orders = strategy.onBatch(state, dump) as { side: string; token_amount?: bigint }[];
  assert.equal(orders.length, 1);
  assert.equal(orders[0].side, 'sell');
  assert.equal(orders[0].token_amount, tokens);
});

test('same batches, same orders: the strategy is deterministic', () => {
  const run = () => {
    seq = 0;
    const state = new BotState(hello());
    const strategy = new MomentumStrategy();
    const all: unknown[] = [];
    for (const b of runnerBatches()) {
      state.applyBatch(b);
      all.push(strategy.onBatch(state, b));
    }
    return JSON.stringify(all, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  };
  assert.equal(run(), run());
});

test('does not enter a coin older than the 50-slot window', () => {
  seq = 0;
  const state = new BotState(hello());
  const strategy = new MomentumStrategy();
  const batches = runnerBatches();
  for (const b of batches) {
    state.applyBatch(b);
    strategy.onBatch(state, b);
  }
  // A second, identical runner that is already 200 slots old: no entry.
  const old = batch(1200, [create(1000, MINT_C)]);
  state.applyBatch(old);
  strategy.onBatch(state, old);
  const events: Batch['events'] = [];
  const prices = [33n, 36n, 39n, 42n, 45n, 48n, 51n, 54n, 57n, 60n].map((x) => x * 1_000_000n);
  for (let i = 0; i < 10; i++) {
    const isBuy = i !== 0 && i !== 9;
    events.push(
      trade(1200, MINT_C, i, prices[i], 6n * SOL, isBuy, isBuy ? (SOL * 3n) / 10n : SOL / 100n, USERS[i % USERS.length]),
    );
  }
  const b2 = batch(1200, events);
  state.applyBatch(b2);
  const orders = strategy.onBatch(state, b2);
  assert.equal(orders.length, 0);
});
