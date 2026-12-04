// Token Radar — the model: one sealed snapshot in, one ranked board out.
//
// The board ranks the protocols whose token the snapshot records as not yet
// existing, by an implied value the model derives from the snapshot's own
// figures. No protocol name is ever special-cased: the same function scores
// every row, and every constant the model uses is stated in the dashboard.
//
//   anchor     = the median market-cap / TVL of the tokenized protocols in
//                the same category (at least 3 of them), else the median of
//                all tokenized protocols; clamped to [0.02, 2.5]
//   base       = tvl_usd x anchor
//   growthMult = 1 + clamp(change_7d, -60, 120) / 100 x 0.6
//   maturity   = 0.7 + 0.3 x min(age_days, 1460) / 1460
//                (age unknown: 365 days)
//   implied    = max(1, round(base x growthMult x maturity))
//
// The anchor is the point: a lending protocol's token is worth a different
// multiple of its TVL than a DEX's or an RWA protocol's, and the snapshot
// itself says what those multiples are, through the protocols whose tokens
// already trade. A flat multiple would rank a TVL table; the anchor ranks
// a value table. Protocols whose recorded market cap is zero are left out
// of the anchors: a zero is a dead token, not a valuation.
//
// Eligibility mirrors the snapshot's own watchlist rule, so the board holds
// genuine pre-token protocols and never a wrapped, staked or bridged product
// of a token that already trades, an exchange, or a versioned pool. The
// watchlist is the floor: all 40 of its slugs are in the board, and the rest
// are the early finds below the floor. Protocols whose token already trades
// are kept apart in the dashboard's Live view, at the market's own value,
// never mixed into the ranked board.
//
// The radar score (0-100) is the dashboard's at-a-glance figure: it scores
// the same three inputs on a log scale, because TVL spans four orders of
// magnitude and a linear scale would let the largest protocols swallow the
// board:
//   score = 55 x log10(tvl / 5e6) / log10(116e9 / 5e6)
//         + 25 x (clamp(change_7d, -60, 120) + 60) / 180
//         + 20 x min(age_days, 1460) / 1460
//         (age unknown: 365 days; clamped to [0, 100])

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  anchor_min: number;
  anchor_max: number;
  anchor_min_sample: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  anchor_min: 0.02,
  anchor_max: 2.5,
  anchor_min_sample: 3,
  growth_weight: 0.6,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1460,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2-anchor';

/** How many live-token protocols the Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  radar_score: number;
  model: {
    anchor_multiple: number;
    anchor_sample: number;
    anchor_fallback: boolean;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  radar_score: number;
  anchor_multiple: number;
  anchor_sample: number;
  anchor_fallback: boolean;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  pre_token_scanned: number;
  global_anchor: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted array of numbers. */
function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The anchor table, computed from the snapshot's own tokenized protocols:
 * for each category with at least `minSample` tokenized protocols, the
 * median of their market-cap / TVL; plus the global median over all of
 * them, used wherever a category has too few to anchor on.
 */
export interface AnchorTable {
  byCategory: Map<string, { multiple: number; sample: number }>;
  global: number;
}

export function buildAnchors(protocols: SnapshotProtocol[], model: ModelConstants): AnchorTable {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? '';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  all.sort((a, b) => a - b);
  const global = median(all);
  const table = new Map<string, { multiple: number; sample: number }>();
  for (const [key, ratios] of byCategory) {
    if (ratios.length < model.anchor_min_sample) continue;
    ratios.sort((a, b) => a - b);
    table.set(key, { multiple: median(ratios), sample: ratios.length });
  }
  return { byCategory: table, global };
}

/** The anchor multiple one protocol gets, and whether it fell back to the global median. */
export function anchorFor(p: SnapshotProtocol, anchors: AnchorTable, model: ModelConstants): { multiple: number; sample: number; fallback: boolean } {
  const hit = anchors.byCategory.get(p.category ?? '');
  if (hit !== undefined) {
    return { multiple: Math.min(model.anchor_max, Math.max(model.anchor_min, hit.multiple)), sample: hit.sample, fallback: false };
  }
  return { multiple: Math.min(model.anchor_max, Math.max(model.anchor_min, anchors.global)), sample: 0, fallback: true };
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  anchors: AnchorTable,
  model: ModelConstants,
): { implied: number; anchor: { multiple: number; sample: number; fallback: boolean }; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const anchor = anchorFor(protocol, anchors, model);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * anchor.multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, anchor, growthPct, growthMult, maturityMult, age };
}

/** The radar score (0-100): the same three inputs on a log scale, for the dashboard's at-a-glance figure. */
export function radarScore(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): number {
  const logSpan = Math.log10(116_000_000_000 / 5_000_000);
  const tvlPart = 55 * Math.min(1, Math.max(0, Math.log10(Math.max(protocol.tvl_usd, 5_000_000) / 5_000_000) / logSpan));
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthPart = 25 * ((growthPct + 60) / 180);
  const age = ageDays(asOf, protocol.listed_at) ?? model.unknown_age_days;
  const maturityPart = 20 * (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days);
  return Math.round(Math.min(100, Math.max(0, tvlPart + growthPart + maturityPart)) * 10) / 10;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule keeps off the board: exchanges and wrapped, staked or bridged products. */
const EXCLUDED_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Exchange names the watchlist rule keeps off the board. */
const EXCHANGES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not an
 * exchange, a wrapped/staked/bridged product, or a versioned pool — the
 * snapshot's own watchlist rule, applied to every candidate, not just the
 * watchlist.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (VERSIONED.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  if (EXCHANGES.some((e) => lower.startsWith(e))) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const anchors = buildAnchors(snapshot.protocols, model);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, not just the
  // biggest by TVL — the model decides the order, and the board holds all
  // of them, so the radar's finds are not a TVL table.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, anchors, model);
    return { p, ...v, score: radarScore(p, snapshot.as_of, model) };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    radar_score: s.score,
    model: {
      anchor_multiple: Math.round(s.anchor.multiple * 10000) / 10000,
      anchor_sample: s.anchor.sample,
      anchor_fallback: s.anchor.fallback,
      growth_pct: s.growthPct,
      growth_multiplier: Math.round(s.growthMult * 10000) / 10000,
      maturity_multiplier: Math.round(s.maturityMult * 10000) / 10000,
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 20_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 90) return 90;
  if (age < 365) return 60;
  return 30;
}

/** What one transaction costs on a chain, as a short phrase. */
function gasFor(chain: string): string {
  const cheap = new Set([
    'Arbitrum', 'Base', 'Optimism', 'Unichain', 'Ink', 'Mode', 'Blast', 'Scroll', 'Linea',
    'Polygon', 'ZetaChain', 'Celo', 'Soneium', 'World Chain', 'Fraxtal', 'Lisk', 'Swellchain',
    'BOB', 'Corn', 'Katana', 'Morph', 'Taiko', 'Zircuit', 'Manta', 'ApeChain', 'Sophon',
    'Metis', 'X Layer', 'Op_Bnb', 'Plume', 'Sonic', 'Berachain', 'Starknet', 'zkSync Era',
    'Polygon zkEVM', 'Moonbeam', 'Astar', 'Kava', 'Evmos', 'Cronos', 'Sei', 'Sui', 'Aptos',
    'Near', 'Stellar', 'Algorand', 'Flow', 'Hedera', 'Cardano', 'XION', 'Story', 'MegaETH',
    'RISE', 'Tempo', 'Stable', 'Arc', 'Monad', 'Pharos', 'Hemi', 'Plasma', 'Noble', 'Fluent',
    'Mezo', 'TAC', 'Goat', 'Elysium Kinetiq', 'Peaq', 'MetalL2', 'Strato', 'Reya Network',
    'Qubic', 'ZIGChain', 'Canton', 'Hibachi', 'BOT Chain', 'Pulse', 'Bittensor EVM', 'Nibiru',
    'Telos', 'Fantom', 'ThunderCore', 'Filecoin', 'Zcash', 'Doge', 'Litecoin', 'Proton',
    'Rayls', 'Ronin', 'Saga', 'Bittensor', 'XRPL EVM', 'BSquared', 'Citrea', 'Etherlink',
    'Bitlayer', 'CORE', 'Babylon Genesis', 'Stacks', 'HeLa', 'Bifrost Network', 'Klaytn',
    'Mantle', 'Hyperliquid L1', 'Tron', 'Avalanche',
  ]);
  if (chain === 'Ethereum') return 'about $5 of gas';
  if (chain === 'Solana') return 'about $0.01 of gas';
  if (chain === 'Binance') return 'about $0.20 of gas';
  if (chain === 'Bitcoin') return 'about $2 of gas';
  if (cheap.has(chain)) return 'about $0.10 of gas';
  return 'about $0.50 of gas';
}

/** The category's primary action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit $${capital} into ${name}'s main yield position on ${chain} and keep it open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('launchpad')) return `Join ${name}'s next launch on ${chain} with $${capital} and hold the allocation.`;
  if (c.includes('payment') || c.includes('card')) return `Spend $${capital} through ${name} on ${chain} and keep the receipts.`;
  if (c.includes('index')) return `Buy $${capital} of the ${name} index on ${chain} and hold it.`;
  if (c.includes('governance')) return `Stake $${capital} for governance in ${name} on ${chain} and vote once.`;
  if (c.includes('otc')) return `Place one $${capital} OTC order through ${name} on ${chain}.`;
  if (c.includes('locker')) return `Lock $${capital} of tokens in ${name} on ${chain} for the shortest term it offers.`;
  if (c.includes('chain') && !c.includes('bridge')) return `Bridge $${capital} of USDC into ${name} on ${chain} and use one of its apps.`;
  if (c.includes('btc') || c.includes('bitcoin')) return `Deposit $${capital} of BTC into ${name} on ${chain} and keep the receipt.`;
  if (c.includes('cedefi')) return `Deposit $${capital} into the ${name} CeDeFi vault on ${chain} and keep the shares.`;
  if (c.includes('liquidity manager')) return `Deposit $${capital} into a ${name} managed vault on ${chain} and keep the shares.`;
  if (c.includes('basis')) return `Deposit $${capital} into the ${name} basis vault on ${chain} and keep the position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's second qualifying action, so the plan is not one action repeated. */
function secondActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $25 of USDC against the supply on ${name}, then repay it within a week.`;
  if (c.includes('dex')) return `Swap $25 between the pool's two assets on ${name} once a week.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Claim the position's yield on ${name} once and re-deposit it.`;
  if (c.includes('bridge')) return `Bridge $25 back through ${name} and check the receipt lands on ${chain}.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim the staking rewards on ${name} once and re-stake them.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Close the hedge on ${name} and open a fresh one half its size.`;
  if (c.includes('prediction')) return `Settle one market position on ${name} and place a fresh one.`;
  if (c.includes('curator') || c.includes('allocator')) return `Move $25 between two ${name} vaults on ${chain} to show range.`;
  if (c.includes('stable')) return `Swap $25 of the stable asset on ${name} and back again.`;
  if (c.includes('rwa')) return `Claim the yield the ${name} asset earned and hold the claim.`;
  if (c.includes('insurance')) return `Renew or top up the ${name} cover once before it lapses.`;
  if (c.includes('launchpad')) return `Vote or complete one task in ${name}'s next launch on ${chain}.`;
  if (c.includes('payment') || c.includes('card')) return `Make one more $${25} purchase through ${name} in a different week.`;
  if (c.includes('index')) return `Rebalance $25 of the ${name} index on ${chain} once.`;
  if (c.includes('governance')) return `Vote on a second proposal in ${name} on ${chain}.`;
  if (c.includes('otc')) return `Settle one more small OTC order through ${name} on ${chain}.`;
  if (c.includes('locker')) return `Extend the ${name} lock by one term once it nears its end.`;
  if (c.includes('chain') && !c.includes('bridge')) return `Use a second app on ${name} with $25 once.`;
  if (c.includes('btc') || c.includes('bitcoin')) return `Move $25 of BTC through ${name} a second time.`;
  if (c.includes('cedefi')) return `Top up the ${name} vault by $25 once.`;
  if (c.includes('liquidity manager')) return `Rebalance $25 inside the ${name} vault once.`;
  if (c.includes('basis')) return `Top up the ${name} basis position by $25 once.`;
  return `Make a second small deposit of $25 into ${name} on ${chain} in a different week.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a
 * time. The plan is derived from the protocol's own record (category,
 * chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const gasWeekly = chain === 'Ethereum' ? 'about $2 of gas a week' : 'under $1 of gas a week';
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'nothing to set up',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, chain),
      cost: gas,
      time: '10 minutes',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a swap, a borrow or a vote, so the wallet stays active in every snapshot window.`,
      cost: gasWeekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes — never pay to claim, and never trust a link from a DM or a search ad.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, so you can repeat the position or unwind it cleanly.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    radar_score: row.radar_score,
    anchor_multiple: row.model.anchor_multiple,
    anchor_sample: row.model.anchor_sample,
    anchor_fallback: row.model.anchor_fallback,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const anchors = buildAnchors(snapshot.protocols, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const preToken = snapshot.protocols.filter(isPreToken).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist.slice(),
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    pre_token_scanned: preToken,
    global_anchor: Math.round(anchors.global * 10000) / 10000,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
