// Minimal local replay driver: feeds a small synthetic event stream to the
// real bot (main.ts's strategy) over the agent-fun/replay/v2 line protocol
// and prints the orders it returns. No network, no kit, no Docker.
// Run: node tools/sim.ts
import { BotState, LAMPORTS_PER_SOL, type Batch, type Hello } from '../vendor/makefun-bot.ts';
import { MomentumStrategy } from '../strategy.ts';

const SOL = LAMPORTS_PER_SOL;
const MINT = 'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK';

const hello: Hello = {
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

function trade(slot: number, seqNo: number, vq: bigint, isBuy: boolean, sol: bigint, user: string) {
  return {
    event: 'TradeEvent',
    slot,
    signature: `sig-${slot}-${seqNo}`,
    block_time: null,
    chain_seq: seqNo,
    mint: MINT,
    sol_amount: sol.toString(),
    token_amount: '1000000',
    is_buy: isBuy,
    user,
    timestamp: '0',
    virtual_sol_reserves: vq.toString(),
    virtual_token_reserves: '1000000000',
    real_sol_reserves: (6n * SOL).toString(),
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
    real_quote_reserves: (6n * SOL).toString(),
    holder_rewards_bps: '0',
    holder_rewards: '0',
    creator_fee_unclaimed: '0',
  };
}

const USERS = [
  'E1CrPhVtP9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'GmJybJBW9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  '7Jj1zB8w9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'GYFGSocg9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  '9NiZkjvC9A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
  'HNAcJJU79A7XWyAZQacdG5LxZSENRDm2FVrmV3Ndz1Y',
];

const state = new BotState(hello);
const strategy = new MomentumStrategy();
const account = { cash_lamports: (10n * SOL).toString(), positions: [] as never[] };

const create = {
  event: 'CreateEvent',
  slot: 1000,
  signature: 'sig-create',
  block_time: null,
  chain_seq: 0,
  name: 'Test',
  symbol: 'TEST',
  uri: '',
  mint: MINT,
  bonding_curve: MINT,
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
};

const batches: Batch[] = [
  { type: 'batch', seq: 0, slot: 1000, events: [create as never], marks: [], fills: [], account },
  {
    type: 'batch',
    seq: 1,
    slot: 1001,
    events: [33n, 36n, 39n, 42n, 45n, 48n, 51n, 54n, 57n, 60n].map((x, i) =>
      trade(1001, i, x * 1_000_000n, i !== 0 && i !== 9, i !== 0 && i !== 9 ? (SOL * 3n) / 10n : SOL / 100n, USERS[i % USERS.length]),
    ) as never[],
    marks: [],
    fills: [],
    account,
  },
];

let buys = 0;
for (const b of batches) {
  state.applyBatch(b);
  const orders = strategy.onBatch(state, b);
  buys += orders.filter((o) => o.side === 'buy').length;
  console.log(`slot ${b.slot}: ${orders.length} order(s)`, JSON.stringify(orders, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
console.log(buys === 1 ? 'OK: runner bought once at 0.05 SOL' : `UNEXPECTED: ${buys} buys`);
