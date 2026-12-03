/**
 * Credit ratings: how the State Bank grades a company or a person, and how much
 * a company may borrow. Every input is a real row (balance sheet, monthly
 * reports, loans and their payment record); these are only the weights and
 * thresholds. Rules: services/credit.rules.ts. Tests: tests/credit.test.ts.
 */

export type RatingTier = 'AAA' | 'BBB' | 'B' | 'CCC' | 'D';

/** Score (0-100) needed for each tier, best first. Below the last one is D. */
export const RATING_TIERS: { tier: RatingTier; minScore: number }[] = [
  { tier: 'AAA', minScore: 80 },
  { tier: 'BBB', minScore: 60 },
  { tier: 'B', minScore: 40 },
  { tier: 'CCC', minScore: 20 },
];

/**
 * A band list maps a measured value to a score. For "higher is better" factors
 * the first band whose `min` the value reaches wins; for "lower is better" the
 * first band whose `max` the value stays under-or-at wins. Anything past the
 * last band scores 0.
 */
export type MinBand = { min: number; score: number };
export type MaxBand = { max: number; score: number };

// ── Company ──────────────────────────────────────────────────────────────────

/** Monthly reports (manufacturing_arc_reports) the bank reads: the latest this many. */
export const CREDIT_HISTORY_MONTHS = 6;
/**
 * Until a company has closed this many months, it has no real track record: its
 * score can't pass NO_TRACK_RECORD_SCORE_CAP (an unproven firm is never AAA).
 */
export const CREDIT_MIN_HISTORY_MONTHS = 3;
export const NO_TRACK_RECORD_SCORE_CAP = 75;
/** Score for a factor that needs a month's results when none exist yet. */
export const NO_HISTORY_FACTOR_SCORE = 40;

/** Weights of the company factors (sum to 1). */
export const COMPANY_FACTOR_WEIGHTS = {
  leverage: 0.30,      // liabilities / assets
  debtCover: 0.25,     // average monthly operating profit / monthly loan payments
  liquidity: 0.20,     // months of bills (costs + loan payments) the cash covers
  margin: 0.15,        // net profit / revenue over the history months
  record: 0.10,        // missed payments on the company's loans
} as const;

/** Liabilities / assets. Lower is better. */
export const LEVERAGE_BANDS: MaxBand[] = [
  { max: 0.25, score: 100 },
  { max: 0.50, score: 80 },
  { max: 0.65, score: 60 },
  { max: 0.80, score: 35 },
  { max: 0.90, score: 15 },
];
/** Monthly operating profit / monthly loan payments. Higher is better. */
export const DEBT_COVER_BANDS: MinBand[] = [
  { min: 2.0, score: 100 },
  { min: 1.5, score: 80 },
  { min: 1.25, score: 60 },
  { min: 1.0, score: 35 },
  { min: 0.5, score: 15 },
];
/** Months of monthly bills the cash covers. Higher is better. */
export const LIQUIDITY_BANDS: MinBand[] = [
  { min: 6, score: 100 },
  { min: 3, score: 80 },
  { min: 1.5, score: 60 },
  { min: 0.75, score: 35 },
  { min: 0.0001, score: 15 },
];
/** Net profit / revenue. Higher is better. */
export const MARGIN_BANDS: MinBand[] = [
  { min: 0.15, score: 100 },
  { min: 0.08, score: 80 },
  { min: 0.02, score: 60 },
  { min: -0.05, score: 35 },
  { min: -0.20, score: 15 },
];
/** Payments missed in a row on the borrower's loans (BANK_DEFAULT_AFTER_MISSES defaults). Lower is better. */
export const RECORD_BANDS: MaxBand[] = [
  { max: 0, score: 100 },
  { max: 1, score: 40 },
];

/** A company loan is refused if, with the new loan, liabilities would pass this share of assets. */
export const MAX_POST_LOAN_LEVERAGE = 0.80;
/**
 * A company with a track record (CREDIT_MIN_HISTORY_MONTHS closed months) must
 * earn at least this many times its monthly loan payments, new loan included,
 * on average over the history months. Without it, borrowed cash would make a
 * loss-making firm look healthy (the cash itself counts as cover). New firms
 * have no profit to measure yet and are judged on their assets alone.
 */
export const MIN_DEBT_COVER_FOR_NEW_LOAN = 1.0;
/** Ratings (with the new loan counted) the bank won't lend to. */
export const COMPANY_LOAN_REFUSED_TIERS: RatingTier[] = ['D'];
/** Extra yearly interest by rating (with the new loan counted). */
export const RATE_PREMIUM_BY_TIER: Record<RatingTier, number> = {
  AAA: 0.005,
  BBB: 0.015,
  B: 0.03,
  CCC: 0.05,
  D: 0.08,
};

// ── Personal ─────────────────────────────────────────────────────────────────

export const PERSONAL_FACTOR_WEIGHTS = {
  leverage: 0.40,      // bank loans owed / (net worth + loans owed)
  cover: 0.30,         // months of loan payments the cash covers
  record: 0.30,        // missed payments on personal loans
} as const;
/** Months of personal loan payments the cash covers. Higher is better. */
export const PERSONAL_COVER_BANDS: MinBand[] = [
  { min: 12, score: 100 },
  { min: 6, score: 80 },
  { min: 3, score: 60 },
  { min: 1, score: 35 },
  { min: 0.0001, score: 15 },
];
