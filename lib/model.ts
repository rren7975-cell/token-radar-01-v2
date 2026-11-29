// peerfit-3: the value model for the token launch radar.
//
// The model is fitted at run time from the snapshot itself, never from a
// hardcoded list of names. Peers are the protocols that already record a
// token with a positive market cap; the regression predicts log market cap
// from log TVL and log1p(chain count), then a per-category offset (the
// median peer residual, shrunk toward zero) and two small bounded
// adjustments (seven-day TVL growth and how long the protocol has been
// listed) are added. A protocol that records no token gets its implied
// launch value by running the same formula on its own figures.
//
// Held-out check (documented in the README): FNV-1a hash of the slug,
// mod 4 == 0 held out (29 of 128 peers). Full pipeline on that split:
// log-RMSE 1.950, median absolute log error 0.901.

export interface Protocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface FittedModel {
  intercept: number;
  tvlCoef: number;
  chainCoef: number;
  offsets: Map<string, number>;
  peerCount: number;
  asOf: string;
}

export interface ValueBreakdown {
  baseValueUsd: number;
  chainMultiplier: number;
  categoryOffset: number;
  categoryMultiplier: number;
  growthAdjustment: number;
  ageAdjustment: number;
  impliedValueUsd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  breakdown: ValueBreakdown;
}

const DAY_MS = 86400000;

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A protocol records no token when both token identifiers are null. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

// The house watchlist rule, reused for the protocols below the floor: a
// wrapped, staked or bridged product of a token that already trades is not
// a token that does not exist yet, so those categories and names are out.
// ("Cross Chain Bridge" is not named in the field guide's category list,
// but the watchlist itself carries none of them — Circle Gateway, $65M TVL
// with no token, is left off it — so the bridge family is excluded whole.)
// (The floor itself is not reused: below-floor protocols are the radar's
// early finds, and the snapshot carries no parent-protocol field to check.)
const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Cross Chain Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);
const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Could this protocol plausibly still be waiting on a launch of its own? */
export function isRadarEligible(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return false;
  return true;
}

/** Solve a small dense linear system by Gauss-Jordan elimination. */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    const tmp = aug[col];
    aug[col] = aug[pivot];
    aug[pivot] = tmp;
    const div = aug[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col] / div;
      for (let c = col; c <= n; c++) aug[r][c] -= factor * aug[col][c];
    }
  }
  return aug.map((row, i) => row[n] / row[i]);
}

/**
 * Fit log(mcap) = a + b*log(TVL) + c*log1p(chains) by least squares on the
 * tokenized peers, then take each category's median residual, shrunk by
 * n / (n + 8) so a category with one or two peers cannot swing the board.
 */
export function fitModel(protocols: Protocol[], asOf: string): FittedModel {
  const peers = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xtx: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const xty: number[] = [0, 0, 0];
  for (const p of peers) {
    const x = [1, Math.log(p.tvl_usd), Math.log1p(p.chains.length)];
    const y = Math.log(p.mcap_usd as number);
    for (let i = 0; i < 3; i++) {
      xty[i] += x[i] * y;
      for (let j = 0; j < 3; j++) xtx[i][j] += x[i] * x[j];
    }
  }
  const beta = solveLinear(xtx, xty);

  const residuals = new Map<string, number[]>();
  for (const p of peers) {
    const fitted =
      beta[0] + beta[1] * Math.log(p.tvl_usd) + beta[2] * Math.log1p(p.chains.length);
    const key = p.category ?? "";
    const list = residuals.get(key) ?? [];
    list.push(Math.log(p.mcap_usd as number) - fitted);
    residuals.set(key, list);
  }
  const offsets = new Map<string, number>();
  for (const [key, list] of residuals) {
    offsets.set(key, median(list) * (list.length / (list.length + 8)));
  }
  return {
    intercept: beta[0],
    tvlCoef: beta[1],
    chainCoef: beta[2],
    offsets,
    peerCount: peers.length,
    asOf,
  };
}

/** Days between the snapshot date and the day DefiLlama began tracking p. */
export function ageInDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const listed = new Date(p.listed_at + "T00:00:00Z").getTime();
  const at = new Date(asOf + "T00:00:00Z").getTime();
  return Math.max(0, (at - listed) / DAY_MS);
}

/**
 * Seven-day TVL growth moves the value a little: fast growers are worth
 * a bit more, sharp shrinkers a bit less. Bounded to +/-0.25 log points
 * so one hot week can never dominate the TVL term.
 */
export function growthAdjustment(p: Protocol): number {
  return clamp(0.012 * (p.change_7d ?? 0), -0.25, 0.25);
}

/**
 * A protocol listed long ago with still no token has had more time to
 * launch one and has not, so it is marked down a little; a recently
 * listed one is untouched. Bounded to -0.20 log points.
 */
export function ageAdjustment(p: Protocol, asOf: string): number {
  const days = ageInDays(p, asOf);
  if (days === null) return 0;
  return clamp(-0.06 * Math.log1p(days / 365), -0.2, 0);
}

/** The chain-reach multiplier: how much being on many chains is worth. */
export function chainMultiplier(model: FittedModel, p: Protocol): number {
  return Math.exp(model.chainCoef * Math.log1p(p.chains.length));
}

export function valueBreakdown(model: FittedModel, p: Protocol): ValueBreakdown {
  const baseLog = model.intercept + model.tvlCoef * Math.log(p.tvl_usd);
  const chainMult = chainMultiplier(model, p);
  const categoryOffset = model.offsets.get(p.category ?? "") ?? 0;
  const growth = growthAdjustment(p);
  const age = ageAdjustment(p, model.asOf);
  const impliedLog =
    baseLog + Math.log(chainMult) + categoryOffset + growth + age;
  return {
    baseValueUsd: Math.round(Math.exp(baseLog)),
    chainMultiplier: chainMult,
    categoryOffset,
    categoryMultiplier: Math.exp(categoryOffset),
    growthAdjustment: growth,
    ageAdjustment: age,
    impliedValueUsd: Math.max(1, Math.round(Math.exp(impliedLog))),
  };
}

export function impliedValueUsd(model: FittedModel, p: Protocol): number {
  return valueBreakdown(model, p).impliedValueUsd;
}

/**
 * Board selection: every watchlist protocol, plus the radar-eligible
 * pre-token protocols outside the watchlist with the most TVL, up to 198
 * rows in all. Ranking is by implied value, not by TVL.
 */
export function selectBoardProtocols(
  protocols: Protocol[],
  watchlist: string[],
  targetRows = 198,
): Protocol[] {
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, p);
  }
  const extras = protocols
    .filter((p) => isRadarEligible(p) && !chosen.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  for (const p of extras) {
    if (chosen.size >= targetRows) break;
    chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

export function buildBoardRows(
  model: FittedModel,
  protocols: Protocol[],
  watchlist: string[],
): BoardRow[] {
  const watch = new Set(watchlist);
  const selected = selectBoardProtocols(protocols, watchlist);
  const scored = selected.map((p) => ({
    protocol: p,
    breakdown: valueBreakdown(model, p),
  }));
  scored.sort((a, b) => b.breakdown.impliedValueUsd - a.breakdown.impliedValueUsd);
  return scored.map((entry, index) => {
    const p = entry.protocol;
    return {
      slug: p.slug,
      name: p.name,
      rank: index + 1,
      implied_value_usd: entry.breakdown.impliedValueUsd,
      farm_steps: buildFarmPlan(p),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      watchlist: watch.has(p.slug),
      breakdown: entry.breakdown,
    };
  });
}

// ---------------------------------------------------------------------------
// Farm plans: 8 steps each. Every step states what it costs and how long it
// takes. Steps 2, 3 and 7 come from the protocol's category family; the rest
// are the same honest routine for every protocol (fund, repeat, spread
// across chains, follow announcements, review monthly). No protocol name is
// ever hardcoded here: everything is built from the snapshot row.
// ---------------------------------------------------------------------------

export function formatUsd(value: number): string {
  if (value >= 1e9) return "$" + (value / 1e9).toFixed(2) + "B";
  if (value >= 1e6) return "$" + (value / 1e6).toFixed(1) + "M";
  if (value >= 1e3) return "$" + (value / 1e3).toFixed(1) + "K";
  return "$" + Math.round(value);
}

interface FamilyPlan {
  actionOne: string;
  actionTwo: string;
  watch: string;
}

function familyFor(category: string | null): FamilyPlan {
  switch (category) {
    case "Dexs":
      return {
        actionOne:
          "Swap a small amount through the exchange on its main chain, using two different token pairs so the volume is real trading, not a single wash trade.",
        actionTwo:
          "Add liquidity to one of its pools with a modest position and keep it open for several weeks so the position earns fees while it ages.",
        watch:
          "Watch for a points program, trading competition or fee-share announcement: exchanges usually reward sustained traders and liquidity providers first.",
      };
    case "Lending":
    case "Collateral Management":
    case "CDP":
      return {
        actionOne:
          "Supply collateral to the lending market and leave it supplied for several weeks, so the position shows as a real lender rather than a flash deposit.",
        actionTwo:
          "Borrow a small amount against the supplied collateral and repay part of it, which exercises both sides of the market the protocol is built for.",
        watch:
          "Watch for borrow incentives, new collateral types or a points program: lending protocols usually reward both suppliers and borrowers.",
      };
    case "Yield":
    case "Yield Aggregator":
    case "Farm":
    case "Liquidity Manager":
      return {
        actionOne:
          "Deposit funds into one of its yield vaults or strategies and leave the deposit working for several weeks so the position compounds.",
        actionTwo:
          "Try a second vault or strategy with a different asset so the activity covers more than one of the protocol's products.",
        watch:
          "Watch for new vaults, strategy changes or a points program: yield protocols usually reward depositors who stay through a full cycle.",
      };
    case "Bridge":
    case "Cross Chain Bridge":
    case "Canonical Bridge":
      return {
        actionOne:
          "Bridge a modest amount between two chains the protocol supports, moving real value across rather than a dust amount.",
        actionTwo:
          "Bridge again in the opposite direction a week later, and try a second route or destination chain so the usage is not a single crossing.",
        watch:
          "Watch for new supported chains, bridge fee rebates or a points program: bridges usually reward repeat crossers across many routes.",
      };
    case "Liquid Staking":
    case "Liquid Restaking":
    case "Restaking":
    case "Staking Pool":
      return {
        actionOne:
          "Stake a modest amount through the protocol and hold the liquid staking receipt in your wallet instead of selling it straight away.",
        actionTwo:
          "Use the staking receipt in one of its supported DeFi positions, such as supplying it as collateral, so the stake does a second job.",
        watch:
          "Watch for restaking options, new validator sets or a points program: staking protocols usually reward holders who keep the receipt working.",
      };
    case "Derivatives":
    case "Options":
    case "Leveraged Farming":
    case "Basis Trading":
    case "Prediction Market":
      return {
        actionOne:
          "Open a small, carefully sized position on the protocol's main market with funds you can afford to lose, and set a clear exit level before you open it.",
        actionTwo:
          "Close the first position and open a second one on a different market or expiry, so the activity covers more than one of its products.",
        watch:
          "Watch for trading competitions, fee rebates or a points program: trading protocols usually reward repeat traders, not one-off bets.",
      };
    case "RWA":
    case "Indexes":
    case "Token Locker":
      return {
        actionOne:
          "Take a modest position in the protocol's main real-world or index product and hold it for several weeks, since these products are built for holding.",
        actionTwo:
          "Add a second, smaller position in a different product of the same protocol so the activity spans more than one of its offerings.",
        watch:
          "Watch for new asset listings, yield announcements or a points program: these protocols usually reward early holders of new products.",
      };
    case "NFT Marketplace":
      return {
        actionOne:
          "List or buy a low-priced item on the marketplace so the wallet shows a real completed trade, not just a visit to the front page.",
        actionTwo:
          "Make a second trade in a different collection a week later, and place a bid as well as a buy, so the activity covers more than one action type.",
        watch:
          "Watch for trading rewards, creator drops or a points program: marketplaces usually reward wallets that trade across collections.",
      };
    case "Payments":
    case "Privacy":
      return {
        actionOne:
          "Send a real payment through the protocol to a second wallet you control, using the amount you would actually pay for something.",
        actionTwo:
          "Repeat the payment a week later for a different amount and, where the protocol supports it, on a second chain it runs on.",
        watch:
          "Watch for merchant integrations, fee discounts or a points program: payment protocols usually reward repeat senders first.",
      };
    case "Launchpad":
    case "Governance Incentives":
      return {
        actionOne:
          "Join the protocol's current sale or governance round with a modest amount, and vote or stake in the round if the protocol asks for it.",
        actionTwo:
          "Take part in a second round or proposal a week later, so the record shows repeat participation rather than a single entry.",
        watch:
          "Watch for the next sale, vote or incentive round: launchpads and governance programs usually reward wallets that show up every round.",
      };
    case "AI Agents":
    case "Decentralized AI":
      return {
        actionOne:
          "Run the protocol's agent or model feature with a real task and keep the output, so the usage is a genuine job rather than a page view.",
        actionTwo:
          "Run a second, different task a few days later, and try the feature on a second chain or interface the protocol offers.",
        watch:
          "Watch for new agent capabilities, usage credits or a points program: AI protocols usually reward wallets that run real workloads.",
      };
    case "Chain":
      return {
        actionOne:
          "Move funds onto the chain and use one of its native applications, so the wallet is active on the chain itself rather than just holding its token.",
        actionTwo:
          "Use a second native application on the same chain a week later, so the activity covers more than one of the chain's own products.",
        watch:
          "Watch for ecosystem grants, new native applications or a points program: chains usually reward wallets that use the ecosystem broadly.",
      };
    default:
      return {
        actionOne:
          "Use the protocol's main feature with a modest real amount, and keep the position open for several weeks so the activity is sustained.",
        actionTwo:
          "Use a second feature of the same protocol a week later, so the record shows breadth across its products rather than a single action.",
        watch:
          "Watch for a points program, new features or a token announcement: protocols usually reward early users who keep coming back.",
      };
  }
}

export function buildFarmPlan(p: Protocol): string[] {
  const family = familyFor(p.category);
  const mainChain = p.chains[0] ?? "its main chain";
  const secondChain =
    p.chains.length > 1 ? p.chains[1] : p.chains[0] ?? "its main chain";
  const tvlText = formatUsd(p.tvl_usd);
  return [
    `Set up a fresh wallet and fund it with about $50 to $100 on ${mainChain} for gas and a first position in ${p.name}, which holds about ${tvlText} in TVL. Cost: about $50 to $100 plus gas. Time: about 20 minutes.`,
    `${family.actionOne} Cost: about $20 to $50 plus gas. Time: about 30 minutes.`,
    `${family.actionTwo} Cost: about $20 to $50 plus gas. Time: about 30 minutes.`,
    `Repeat the core action once a week for at least four weeks so the activity in ${p.name} looks sustained rather than a one-off visit. Cost: gas only, about $1 to $3 a week. Time: about 15 minutes a week.`,
    `Use ${p.name} on a second chain, ${secondChain}, so the activity spans ${p.chains.length} chain${p.chains.length === 1 ? "" : "s"} instead of one. Cost: about $10 to $25 plus gas. Time: about 30 minutes.`,
    `Follow ${p.name}'s announcements at least once a week so you catch points, quests or new features early, and check the position is still healthy. Cost: $0. Time: about 10 minutes a week.`,
    `What to watch: ${family.watch} Cost: $0. Time: about 10 minutes a week.`,
    `Once a month, review the position in ${p.name}, compare its value with what you put in, and revoke any token approvals you no longer use. Cost: gas only, about $1. Time: about 15 minutes a month.`,
  ];
}
