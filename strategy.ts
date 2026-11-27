// Momentum paper bot for the Pump.fun Replay Sprint (agent-fun/replay/v2).
//
// Idea, in one paragraph: pump.fun coins live fast and die fast, and the
// only ones worth holding are the ones that run hard in their first
// seconds. In the house dev window the median coin lives ~5.5 minutes and
// ends down ~40% from where a momentum entry would trigger, but the coins
// that eventually graduate reach 2x within 0-81 slots of their first
// trade and then grind to 7-14x with only 13-31% pullbacks — while a coin
// that needs more than ~300 slots to reach 1.8x never graduates at all.
// So the bot only buys a coin in its first ~50 slots, once a big run is
// confirmed (price already up 80-300% off its first trade, buys dominating
// the recent flow, at least six distinct buyers, at least 2 SOL of buys
// behind it, at least 5 SOL of real reserves), risks one small fixed stake
// (0.05 SOL, less when the 1%-of-real-reserve size cap binds), and then
// protects the downside two ways: a hard stop at -10%, and — the rule
// that does most of the work — an immediate exit on the first burst of
// selling (0.20+ SOL sold in one batch) while the position is below +30%,
// because a coin whose buyers have left only goes down from there.
// Winners are left alone to run under a wide trailing stop (sell on a 25%
// retracement from the peak, armed at +50%); there is no take-profit and
// no pyramiding, because the dev data shows selling into strength caps
// exactly the runs that pay for the losers. A position that goes nowhere
// is recycled after ~1200 slots so the five position slots stay free.
//
// Every decision is a pure function of the slot number, the events and
// the account the harness reports — no clock, no environment, no
// randomness — so two runs of the same window produce the same action log
// byte for byte.
//
// Fees are priced into every decision: a round trip costs ~1.25% of the
// traded amount per side in curve fees plus a 105,000-lamport transaction
// fee per order, so a 0.05 SOL stake needs roughly a 3% move to break
// even. The entry bar (+80%) and the exits (-10% stop, +50% trail arm)
// all sit far outside that fee band, and the bot prefers not trading over
// a marginal trade. Buy slippage is 10% so a coin that spikes in the
// 2-slot latency — the runner the bot wants — is caught rather than
// refused; sell slippage is wide open so exits always execute, even in a
// fast dump.

import type { Batch, BotState, BuyInput, OrderInput, SellInput } from './vendor/makefun-bot.ts';
import { LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;
const BPS = 10_000n;

// ---------------------------------------------------------------- tuning

/** SOL spent on the first buy of a coin (less when the size cap binds). */
const STAKE_LAMPORTS = SOL / 20n; // 0.05 SOL
/** Never send a buy smaller than this: the guardrail needs 0.01 SOL round trips. */
const MIN_BUY_LAMPORTS = SOL / 50n; // 0.02 SOL
/** A buy attempt may be retried once after a rejection or a failed tx. */
const MAX_BUY_ATTEMPTS = 2;
/** Slippage guard on buys (10%): a coin that spikes more than this in the
 *  2-slot latency is the runner we want to catch, not one to refuse. */
const SLIPPAGE_BPS = 1_000;
/** Slippage guard on sells: exits must execute, even in a fast dump. */
const SELL_SLIPPAGE_BPS = 10_000;

/** Entry: coin age at most this many slots since creation (~11 seconds).
 *  A coin that needs longer than this to run is never a graduate. */
const ENTRY_MAX_AGE_SLOTS = 50;
/** Entry: price must already be up this much vs its first trade (bps). */
const ENTRY_MIN_RISE_BPS = 18_000n; // 1.80x
/** Entry: never chase a coin already up more than this vs its first trade. */
const ENTRY_MAX_RISE_BPS = 40_000n; // 4.00x
/** Entry: distinct buyers seen so far. */
const ENTRY_MIN_BUYERS = 6;
/** Entry: total SOL bought into the coin since creation. */
const ENTRY_MIN_TOTAL_BUY_SOL = 2n * SOL;
/** Entry: real SOL reserve must be at least this (so the size cap fits a buy). */
const ENTRY_MIN_REAL_SOL = 5n * SOL;
/** Entry: of the last N trades, at least this many must be buys. */
const ENTRY_WINDOW_TRADES = 10;
const ENTRY_MIN_WINDOW_BUYS = 7;
/** Entry: SOL bought in that same recent window. */
const ENTRY_MIN_WINDOW_BUY_SOL = (SOL * 3n) / 10n; // 0.30 SOL

/** Exit: hard stop, value vs cost basis (bps). */
const STOP_BPS = 9_000n; // -10%
/** Exit: trailing stop arms once the position is up this much. */
const TRAIL_ARM_BPS = 15_000n; // 1.50x
/** Exit: once armed, sell when the value falls to this share of the peak. */
const TRAIL_BPS = 7_500n; // 75% of peak
/** Exit: a burst of selling in one batch while below this ratio means the
 *  buyers have left — get out at once instead of riding the dump down. */
const WEAK_SELL_SOL = SOL / 5n; // 0.20 SOL sold in one batch
const WEAK_BELOW_BPS = 13_000n; // 1.30x
/** Exit: recycle a position that goes nowhere after this many slots. */
const MAX_HOLD_SLOTS = 1_200; // ~4.5 min
/** Exit: a recycled position must be below this to be sold for staleness. */
const MAX_HOLD_EXIT_BPS = 10_000n; // 1.00x
/** Tracked coins with no position and no event for this long get pruned. */
const PRUNE_AFTER_SLOTS = 20_000;

// ---------------------------------------------------------------- per-coin flow

interface RecentTrade {
  buy: boolean;
  sol: bigint;
}

interface CoinTrack {
  mint: string;
  /** Slot of the CreateEvent, else the slot of the first event seen. */
  createdSlot: number;
  /** Slot of the latest event seen on this coin. */
  lastSlot: number;
  /** Reserves at the first trade: the momentum reference price. */
  refVt: bigint;
  refVq: bigint;
  hasRef: boolean;
  /** Latest trade count and flow. */
  trades: number;
  totalBuySol: bigint;
  recent: RecentTrade[];
  buyers: Set<string>;
  /** Was the curve completed (migrated)? */
  complete: boolean;
  /** Buys sent for the first entry (0, 1 or 2 attempts). */
  buyAttempts: number;
  /** The last first-entry buy was rejected or failed: one retry is allowed. */
  buyFailed: boolean;
  /** A first-entry buy filled: the coin is (or was) entered. */
  entered: boolean;
}

interface PositionTrack {
  mint: string;
  /** Slot the position first showed up in the account. */
  firstSeenSlot: number;
  /** Best value-vs-cost ratio seen, in bps. */
  peakBps: bigint;
}

// ---------------------------------------------------------------- helpers (bigint only)

/** Price ratio now/ref in bps: (vqNow/vtNow) / (vqRef/vtRef) * 10000. */
function priceRatioBps(vqNow: bigint, vtNow: bigint, vqRef: bigint, vtRef: bigint): bigint {
  if (vtNow <= 0n || vqRef <= 0n || vtRef <= 0n) return 0n;
  return (vqNow * vtRef * BPS) / (vtNow * vqRef);
}

/** Mark-to-market value of `tokens` at the curve's current reserves. */
function markValueLamports(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (vt <= 0n || tokens <= 0n) return 0n;
  return (tokens * vq) / vt;
}

// ---------------------------------------------------------------- strategy

export class MomentumStrategy {
  readonly coins = new Map<string, CoinTrack>();
  readonly positions = new Map<string, PositionTrack>();
  /** Coins currently held or with a buy in flight: never enter twice. */
  private readonly decided = new Set<string>();

  onBatch(state: BotState, batch: Batch): OrderInput[] {
    this.ingest(batch);
    this.syncPositions(state, batch.slot, batch.fills);
    const orders: OrderInput[] = [];
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();
    let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
    const maxOrders = state.hello.caps.max_orders_per_batch;

    // SOL sold per mint in this batch: the weakness exit reads it.
    const batchSellSol = new Map<string, bigint>();
    for (const e of batch.events) {
      if (e.event === 'TradeEvent' && !e.is_buy) {
        batchSellSol.set(e.mint, (batchSellSol.get(e.mint) ?? 0n) + BigInt(e.sol_amount));
      }
    }

    // 1. Exits first: a losing or faded position must not block a new entry.
    for (const [mint, holding] of state.positions) {
      if (orders.length >= maxOrders) break;
      if (this.hasPendingSell(state, mint)) continue;
      const sell = this.exitFor(
        state,
        batch.slot,
        mint,
        holding.token_amount,
        holding.cost_lamports,
        batchSellSol.get(mint) ?? 0n,
      );
      if (sell === null) continue;
      orders.push(sell);
      free -= tx; // a sell costs one transaction fee when it fills
    }

    // 2. Fresh entries, in the order this batch's events arrived.
    const seenThisBatch = new Set<string>();
    for (const e of batch.events) {
      if (orders.length >= maxOrders || slots <= 0) break;
      if (!seenThisBatch.has(e.mint)) seenThisBatch.add(e.mint);
      else continue;
      if (this.decided.has(e.mint)) continue;
      if (state.positions.has(e.mint)) continue;
      if (this.hasPendingBuy(state, e.mint)) continue;
      const track = this.coins.get(e.mint);
      if (track === undefined) continue;
      if (!this.entryReady(state, batch.slot, track)) continue;
      const cap = state.maxBuyLamports(e.mint);
      const amount = cap < STAKE_LAMPORTS ? cap : STAKE_LAMPORTS;
      if (amount < MIN_BUY_LAMPORTS || free < amount + tx) continue;
      orders.push({ side: 'buy', mint: e.mint, quote_lamports: amount, max_slippage_bps: SLIPPAGE_BPS });
      free -= amount + tx;
      slots -= 1;
      track.buyAttempts += 1;
      track.buyFailed = false;
      this.decided.add(e.mint);
    }

    this.prune(batch.slot);
    return orders;
  }

  // ------------------------------------------------------------ ingest

  private ingest(batch: Batch): void {
    for (const e of batch.events) {
      let track = this.coins.get(e.mint);
      if (track === undefined) {
        track = {
          mint: e.mint,
          createdSlot: e.slot,
          lastSlot: e.slot,
          refVt: 0n,
          refVq: 0n,
          hasRef: false,
          trades: 0,
          totalBuySol: 0n,
          recent: [],
          buyers: new Set<string>(),
          complete: false,
          buyAttempts: 0,
          buyFailed: false,
          entered: false,
        };
        this.coins.set(e.mint, track);
      }
      track.lastSlot = e.slot;
      if (e.event === 'CreateEvent') {
        track.createdSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        const vt = BigInt(e.virtual_token_reserves);
        const vq = BigInt(e.virtual_quote_reserves);
        if (!track.hasRef && vt > 0n && vq > 0n) {
          track.refVt = vt;
          track.refVq = vq;
          track.hasRef = true;
        }
        const sol = BigInt(e.sol_amount);
        track.trades += 1;
        if (e.is_buy) {
          track.totalBuySol += sol;
          if (track.buyers.size < 64) track.buyers.add(e.user);
        }
        track.recent.push({ buy: e.is_buy, sol });
        if (track.recent.length > ENTRY_WINDOW_TRADES) track.recent.shift();
      } else if (e.event === 'CompleteEvent') {
        track.complete = true;
      }
    }
  }

  // ------------------------------------------------------------ positions

  private syncPositions(state: BotState, slot: number, fills: Batch['fills']): void {
    // Drop tracking for positions that are gone (sold, completed, flattened).
    for (const mint of [...this.positions.keys()]) {
      if (!state.positions.has(mint)) this.positions.delete(mint);
    }
    for (const mint of state.positions.keys()) {
      let pos = this.positions.get(mint);
      if (pos === undefined) {
        pos = { mint, firstSeenSlot: slot, peakBps: 0n };
        this.positions.set(mint, pos);
      }
      const curve = state.curves.get(mint);
      const holding = state.positions.get(mint);
      if (curve !== undefined && holding !== undefined) {
        const ratio = this.valueRatioBps(holding, curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (ratio > pos.peakBps) pos.peakBps = ratio;
      }
    }
    // A buy fill confirms the entry; a rejected/failed buy allows one retry.
    for (const f of fills) {
      const track = this.coins.get(f.mint);
      if (track === undefined) continue;
      if (f.side === 'buy') {
        if (f.status === 'filled') {
          track.entered = true;
          track.buyFailed = false;
        } else if (f.status === 'rejected' || f.status === 'failed') {
          track.buyFailed = true;
          this.decided.delete(f.mint);
        }
      }
    }
  }

  /** Value of a holding vs its cost basis, in bps (10000 = break-even). */
  private valueRatioBps(
    holding: { token_amount: bigint; cost_lamports: bigint },
    vq: bigint,
    vt: bigint,
  ): bigint {
    if (holding.cost_lamports <= 0n) return 0n;
    const value = markValueLamports(holding.token_amount, vq, vt);
    return (value * BPS) / holding.cost_lamports;
  }

  private hasPendingSell(state: BotState, mint: string): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'sell') return true;
    }
    return false;
  }

  private hasPendingBuy(state: BotState, mint: string): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'buy') return true;
    }
    return false;
  }

  // ------------------------------------------------------------ exits

  /** Full sell for a held position, or null to hold. */
  private exitFor(
    state: BotState,
    slot: number,
    mint: string,
    tokens: bigint,
    cost: bigint,
    batchSellSol: bigint,
  ): SellInput | null {
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) return null;
    const pos = this.positions.get(mint);
    const ratio = this.valueRatioBps({ token_amount: tokens, cost_lamports: cost }, curve.virtual_quote_reserves, curve.virtual_token_reserves);

    // Hard stop: down 10% from cost basis.
    if (ratio <= STOP_BPS) {
      return { side: 'sell', mint, token_amount: tokens, max_slippage_bps: SELL_SLIPPAGE_BPS };
    }
    // Trailing stop: armed at +50%, sell on a 25% retracement from the peak.
    if (pos !== undefined && pos.peakBps >= TRAIL_ARM_BPS && ratio * BPS <= pos.peakBps * TRAIL_BPS) {
      return { side: 'sell', mint, token_amount: tokens, max_slippage_bps: SELL_SLIPPAGE_BPS };
    }
    // Weakness exit: a burst of selling in this batch while below +30%
    // means the buyers have left — get out now, don't ride the dump.
    if (batchSellSol >= WEAK_SELL_SOL && ratio < WEAK_BELOW_BPS) {
      return { side: 'sell', mint, token_amount: tokens, max_slippage_bps: SELL_SLIPPAGE_BPS };
    }
    // Max hold: recycle a position that goes nowhere so the slot frees up.
    if (pos !== undefined && slot - pos.firstSeenSlot > MAX_HOLD_SLOTS && ratio < MAX_HOLD_EXIT_BPS) {
      return { side: 'sell', mint, token_amount: tokens, max_slippage_bps: SELL_SLIPPAGE_BPS };
    }
    return null;
  }

  // ------------------------------------------------------------ entries

  private flowStrong(track: CoinTrack): boolean {
    const window = track.recent.slice(-ENTRY_WINDOW_TRADES);
    if (window.length < ENTRY_WINDOW_TRADES) return false;
    let buys = 0;
    let buySol = 0n;
    for (const t of window) {
      if (t.buy) {
        buys += 1;
        buySol += t.sol;
      }
    }
    return buys >= ENTRY_MIN_WINDOW_BUYS && buySol >= ENTRY_MIN_WINDOW_BUY_SOL;
  }

  private entryReady(state: BotState, slot: number, track: CoinTrack): boolean {
    if (track.complete) return false;
    if (track.buyAttempts >= MAX_BUY_ATTEMPTS) return false;
    if (track.buyAttempts > 0 && !track.buyFailed) return false;
    if (slot - track.createdSlot > ENTRY_MAX_AGE_SLOTS) return false;
    if (!track.hasRef) return false;
    const curve = state.curves.get(track.mint);
    if (curve === undefined || curve.complete) return false;
    if (curve.real_quote_reserves < ENTRY_MIN_REAL_SOL) return false;
    const rise = priceRatioBps(
      curve.virtual_quote_reserves,
      curve.virtual_token_reserves,
      track.refVq,
      track.refVt,
    );
    if (rise < ENTRY_MIN_RISE_BPS || rise > ENTRY_MAX_RISE_BPS) return false;
    if (track.buyers.size < ENTRY_MIN_BUYERS) return false;
    if (track.totalBuySol < ENTRY_MIN_TOTAL_BUY_SOL) return false;
    if (!this.flowStrong(track)) return false;
    return true;
  }

  // ------------------------------------------------------------ housekeeping

  private prune(slot: number): void {
    if (this.coins.size <= 4_000) return;
    for (const [mint, track] of this.coins) {
      if (this.positions.has(mint) || this.decided.has(mint)) continue;
      if (slot - track.lastSlot > PRUNE_AFTER_SLOTS) this.coins.delete(mint);
    }
  }
}
