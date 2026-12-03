/**
 * Credit ratings from real numbers. Pure functions: the database work is in
 * credit.service.ts, the numbers in constants/credit.ts, tests in tests/credit.test.ts.
 *
 * The same functions grade the borrower on the Banks screens, price a loan and
 * decide whether the bank lends, so what a player sees is what the bank uses.
 */
import {
  COMPANY_FACTOR_WEIGHTS, COMPANY_LOAN_REFUSED_TIERS, CREDIT_MIN_HISTORY_MONTHS, DEBT_COVER_BANDS,
  LEVERAGE_BANDS, LIQUIDITY_BANDS, MARGIN_BANDS, MAX_POST_LOAN_LEVERAGE, MaxBand, MIN_DEBT_COVER_FOR_NEW_LOAN, MinBand,
  NO_HISTORY_FACTOR_SCORE, NO_TRACK_RECORD_SCORE_CAP, PERSONAL_COVER_BANDS, PERSONAL_FACTOR_WEIGHTS,
  RATE_PREMIUM_BY_TIER, RATING_TIERS, RECORD_BANDS, RatingTier,
} from '../constants/credit';
import { PERSONAL_LOAN_MIN, PERSONAL_LOAN_REFUSED_RATINGS } from '../constants/banking';
import { personalLoanAllowed } from './banking.rules';

export interface RatingFactor {
  key: string;
  label: string;
  /** The measured number (a ratio or a count), or null when there is nothing to measure. */
  value: number | null;
  /** One plain sentence: what was measured. */
  detail: string;
  score: number;
  weight: number;
}

export interface CreditRating {
  tier: RatingTier;
  score: number;
  factors: RatingFactor[];
  /** Plain-sentence reasons the score or tier was held down (no track record, a default). */
  limits: string[];
}

/** One closed month of a company's results (manufacturing_arc_reports). */
export interface MonthResult { revenue: number; profit: number }

export interface CompanyCreditInputs {
  totalAssets: number;
  totalLiabilities: number;
  cash: number;
  /** Payments due each month on every loan the company is still paying. */
  monthlyDebtService: number;
  /** Latest months first or last, any order; at most CREDIT_HISTORY_MONTHS are passed in. */
  history: MonthResult[];
  /** Most payments missed in a row on any of the company's loans. */
  missedPayments: number;
  hasDefault: boolean;
}

export interface PersonalCreditInputs {
  netWorth: number;
  cash: number;
  owed: number;
  monthlyPayment: number;
  missedPayments: number;
  hasDefault: boolean;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const months = (n: number) => `${n >= 100 ? '100+' : n.toFixed(1)} month${n.toFixed(1) === '1.0' ? '' : 's'}`;

const averageProfit = (h: MonthResult[]) => (h.length ? h.reduce((s, m) => s + m.profit, 0) / h.length : 0);

export function scoreHigherBetter(value: number, bands: MinBand[]): number {
  for (const b of bands) if (value >= b.min) return b.score;
  return 0;
}
export function scoreLowerBetter(value: number, bands: MaxBand[]): number {
  for (const b of bands) if (value <= b.max) return b.score;
  return 0;
}

export function tierForScore(score: number): RatingTier {
  for (const t of RATING_TIERS) if (score >= t.minScore) return t.tier;
  return 'D';
}

function combine(factors: RatingFactor[]): number {
  const total = factors.reduce((s, f) => s + f.score * f.weight, 0);
  return Math.max(0, Math.min(100, Math.round(total)));
}

function recordFactor(missed: number, hasDefault: boolean, weight: number): RatingFactor {
  return {
    key: 'record', label: 'Repayment record', value: missed, weight,
    score: hasDefault ? 0 : scoreLowerBetter(missed, RECORD_BANDS),
    detail: hasDefault ? 'A loan is in default.'
      : missed === 0 ? 'No missed payments.'
      : `${missed} payment${missed === 1 ? '' : 's'} missed in a row.`,
  };
}

export function rateCompany(i: CompanyCreditInputs): CreditRating {
  const w = COMPANY_FACTOR_WEIGHTS;
  const n = i.history.length;
  const revenue = i.history.reduce((s, m) => s + m.revenue, 0);
  const profit = i.history.reduce((s, m) => s + m.profit, 0);
  const avgProfit = n ? profit / n : 0;
  // A month's operating costs are what revenue did not turn into profit.
  const avgCosts = n ? Math.max(0, (revenue - profit) / n) : 0;

  const leverage = i.totalAssets > 0 ? i.totalLiabilities / i.totalAssets : (i.totalLiabilities > 0 ? Infinity : 0);
  const leverageF: RatingFactor = {
    key: 'leverage', label: 'Debt to assets', weight: w.leverage,
    value: Number.isFinite(leverage) ? leverage : null,
    score: scoreLowerBetter(leverage, LEVERAGE_BANDS),
    detail: !Number.isFinite(leverage) ? 'Owes money but owns nothing.'
      : `Liabilities are ${pct(leverage)} of assets.`,
  };

  let coverF: RatingFactor;
  if (i.monthlyDebtService <= 0) {
    coverF = { key: 'debtCover', label: 'Loan payments covered by profit', value: null, weight: w.debtCover, score: 100, detail: 'No loan payments due.' };
  } else if (!n) {
    coverF = { key: 'debtCover', label: 'Loan payments covered by profit', value: null, weight: w.debtCover, score: NO_HISTORY_FACTOR_SCORE,
      detail: `${money(i.monthlyDebtService)} a month in loan payments; no month closed yet to measure profit.` };
  } else {
    const cover = avgProfit / i.monthlyDebtService;
    coverF = { key: 'debtCover', label: 'Loan payments covered by profit', value: cover, weight: w.debtCover,
      score: scoreHigherBetter(cover, DEBT_COVER_BANDS),
      detail: `Average monthly profit ${money(avgProfit)} against ${money(i.monthlyDebtService)} in loan payments (${cover.toFixed(2)}x).` };
  }

  const outflow = avgCosts + Math.max(0, i.monthlyDebtService);
  let liquidityF: RatingFactor;
  if (outflow <= 0) {
    liquidityF = { key: 'liquidity', label: 'Cash cover', value: null, weight: w.liquidity, score: i.cash > 0 ? 100 : 0,
      detail: i.cash > 0 ? `${money(i.cash)} in cash and no monthly bills yet.` : 'No cash.' };
  } else {
    const m = Math.max(0, i.cash) / outflow;
    liquidityF = { key: 'liquidity', label: 'Cash cover', value: m, weight: w.liquidity,
      score: scoreHigherBetter(m, LIQUIDITY_BANDS),
      detail: `Cash covers ${months(m)} of costs and loan payments (${money(outflow)} a month).` };
  }

  let marginF: RatingFactor;
  if (!n) {
    marginF = { key: 'margin', label: 'Profit margin', value: null, weight: w.margin, score: NO_HISTORY_FACTOR_SCORE, detail: 'No month closed yet.' };
  } else if (revenue <= 0) {
    marginF = { key: 'margin', label: 'Profit margin', value: null, weight: w.margin, score: profit < 0 ? 0 : scoreHigherBetter(0, MARGIN_BANDS),
      detail: `No sales in the last ${n} month${n === 1 ? '' : 's'}${profit < 0 ? `; lost ${money(-profit)}` : ''}.` };
  } else {
    const margin = profit / revenue;
    marginF = { key: 'margin', label: 'Profit margin', value: margin, weight: w.margin,
      score: scoreHigherBetter(margin, MARGIN_BANDS),
      detail: `${pct(margin)} of ${money(revenue)} in sales over the last ${n} month${n === 1 ? '' : 's'}.` };
  }

  const factors = [leverageF, coverF, liquidityF, marginF, recordFactor(i.missedPayments, i.hasDefault, w.record)];
  let score = combine(factors);
  const limits: string[] = [];
  if (n < CREDIT_MIN_HISTORY_MONTHS && score > NO_TRACK_RECORD_SCORE_CAP) {
    score = NO_TRACK_RECORD_SCORE_CAP;
    limits.push(`Held at ${NO_TRACK_RECORD_SCORE_CAP} until the company has closed ${CREDIT_MIN_HISTORY_MONTHS} months (${n} so far).`);
  }
  let tier = tierForScore(score);
  if (i.hasDefault) { tier = 'D'; limits.push('Rated D while a loan is in default.'); }
  return { tier, score, factors, limits };
}

export function ratePersonal(i: PersonalCreditInputs): CreditRating {
  const w = PERSONAL_FACTOR_WEIGHTS;
  const gross = i.netWorth + i.owed; // net worth already has loans taken off
  const leverage = i.owed <= 0 ? 0 : gross > 0 ? i.owed / gross : Infinity;
  const leverageF: RatingFactor = {
    key: 'leverage', label: 'Debt to wealth', weight: w.leverage,
    value: Number.isFinite(leverage) ? leverage : null,
    score: scoreLowerBetter(leverage, LEVERAGE_BANDS),
    detail: i.owed <= 0 ? 'No personal bank loans.'
      : !Number.isFinite(leverage) ? 'Owes more than everything you own.'
      : `Bank loans are ${pct(leverage)} of what you own.`,
  };
  let coverF: RatingFactor;
  if (i.monthlyPayment <= 0) {
    coverF = { key: 'cover', label: 'Cash cover', value: null, weight: w.cover, score: i.cash >= 0 ? 100 : 0,
      detail: i.cash >= 0 ? 'No loan payments due.' : 'Cash is below zero.' };
  } else {
    const m = Math.max(0, i.cash) / i.monthlyPayment;
    coverF = { key: 'cover', label: 'Cash cover', value: m, weight: w.cover, score: scoreHigherBetter(m, PERSONAL_COVER_BANDS),
      detail: `Cash covers ${months(m)} of loan payments (${money(i.monthlyPayment)} a month).` };
  }
  const factors = [leverageF, coverF, recordFactor(i.missedPayments, i.hasDefault, w.record)];
  const score = combine(factors);
  const limits: string[] = [];
  let tier = tierForScore(score);
  if (i.hasDefault) { tier = 'D'; limits.push('Rated D while a loan is in default.'); }
  return { tier, score, factors, limits };
}

/**
 * The most a company can borrow before liabilities pass MAX_POST_LOAN_LEVERAGE of
 * assets. Borrowed cash is an asset too, so a loan L gives (liabilities + L) /
 * (assets + L); solving for the limit gives the formula below.
 */
export function maxBorrowByLeverage(totalAssets: number, totalLiabilities: number, maxLeverage = MAX_POST_LOAN_LEVERAGE): number {
  const room = (maxLeverage * totalAssets - totalLiabilities) / (1 - maxLeverage);
  return Math.max(0, Math.floor(room));
}

/** The company as it would stand the day a loan is paid out. */
export function withNewLoan(i: CompanyCreditInputs, principal: number, monthlyPayment: number): CompanyCreditInputs {
  return {
    ...i,
    totalAssets: i.totalAssets + principal,
    totalLiabilities: i.totalLiabilities + principal,
    cash: i.cash + principal,
    monthlyDebtService: i.monthlyDebtService + monthlyPayment,
  };
}

export interface LoanDecision {
  approved: boolean;
  /** Why it was refused (plain sentence), or null. */
  reason: string | null;
  maxPrincipal: number;
  /** The rating with the new loan counted: it sets the rate premium. */
  rating: CreditRating;
  ratePremium: number;
}

/**
 * Whether the bank lends `principal`, judged on the company as it would be with
 * the loan. `estimatedPayment` is the monthly payment at the facility's base rate.
 */
export function decideCompanyLoan(i: CompanyCreditInputs, principal: number, estimatedPayment: number): LoanDecision {
  const maxPrincipal = maxBorrowByLeverage(i.totalAssets, i.totalLiabilities);
  const rating = rateCompany(withNewLoan(i, principal, estimatedPayment));
  const ratePremium = RATE_PREMIUM_BY_TIER[rating.tier];
  let reason: string | null = null;
  if (i.hasDefault) reason = 'The bank will not lend to a company that has defaulted on a loan.';
  else if (principal > maxPrincipal) {
    reason = maxPrincipal > 0
      ? `With this loan, debts would pass ${pct(MAX_POST_LOAN_LEVERAGE)} of assets. The most you can borrow now is ${money(maxPrincipal)}.`
      : `Debts are already at or above ${pct(MAX_POST_LOAN_LEVERAGE)} of assets, so the bank will not lend more.`;
  } else if (i.history.length >= CREDIT_MIN_HISTORY_MONTHS
    && averageProfit(i.history) < MIN_DEBT_COVER_FOR_NEW_LOAN * (i.monthlyDebtService + estimatedPayment)) {
    const avg = averageProfit(i.history);
    reason = `Average monthly profit over the last ${i.history.length} months (${money(avg)}) does not cover the loan payments `
      + `this loan would bring to (${money(i.monthlyDebtService + estimatedPayment)} a month).`;
  } else if (COMPANY_LOAN_REFUSED_TIERS.includes(rating.tier)) {
    reason = `With this loan the company would be rated ${rating.tier}, and the bank does not lend at that rating.`;
  }
  return { approved: reason === null, reason, maxPrincipal, rating, ratePremium };
}

export interface PersonalLoanDecision {
  approved: boolean;
  /** Why it was refused (plain sentence), or null. */
  reason: string | null;
  /** The most this person may borrow (PERSONAL_LOAN_NET_WORTH_SHARE of net worth, capped). */
  limit: number;
  /** The rating as it stands now. */
  rating: CreditRating;
}

/**
 * Whether the bank makes a personal loan of `principal`. One personal loan at a
 * time, none after a default or at a refused rating, and only within the limit.
 * The quote and the loan itself both call this, so what a player is told is
 * what the bank does. (Whether the bank has the money is checked by the caller.)
 */
export function decidePersonalLoan(i: PersonalCreditInputs, principal: number, hasOpenLoan: boolean): PersonalLoanDecision {
  const rating = ratePersonal(i);
  const { ok, limit } = personalLoanAllowed(principal, i.netWorth);
  let reason: string | null = null;
  if (i.hasDefault) reason = 'The bank will not lend to you after a default.';
  else if (PERSONAL_LOAN_REFUSED_RATINGS.includes(rating.tier)) {
    reason = `Your credit rating is ${rating.tier}; the bank does not make personal loans at that rating.`;
  } else if (hasOpenLoan) reason = 'You already have a personal loan. Repay it first.';
  else if (!ok) {
    reason = limit < PERSONAL_LOAN_MIN
      ? 'Your net worth is too low for a personal loan.'
      : `You can borrow ${money(PERSONAL_LOAN_MIN)} to ${money(limit)}.`;
  }
  return { approved: reason === null, reason, limit, rating };
}
