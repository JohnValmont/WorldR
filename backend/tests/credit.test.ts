/**
 * Credit ratings come from real numbers and behave like a bank would.
 * Rules: services/credit.rules.ts. Numbers: constants/credit.ts.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CompanyCreditInputs, decideCompanyLoan, decidePersonalLoan, maxBorrowByLeverage, MonthResult, PersonalCreditInputs,
  rateCompany, ratePersonal, tierForScore, withNewLoan,
} from '../src/api/services/credit.rules';
import { personalLoanLimit } from '../src/api/services/banking.rules';
import {
  PERSONAL_LOAN_MAX, PERSONAL_LOAN_MIN, PERSONAL_LOAN_NET_WORTH_SHARE, PERSONAL_LOAN_REFUSED_RATINGS,
} from '../src/api/constants/banking';
import {
  COMPANY_FACTOR_WEIGHTS, CREDIT_MIN_HISTORY_MONTHS, MAX_POST_LOAN_LEVERAGE, MIN_DEBT_COVER_FOR_NEW_LOAN, NO_TRACK_RECORD_SCORE_CAP,
  PERSONAL_FACTOR_WEIGHTS, RATE_PREMIUM_BY_TIER, RATING_TIERS,
} from '../src/api/constants/credit';

const months = (n: number, revenue: number, profit: number): MonthResult[] => Array.from({ length: n }, () => ({ revenue, profit }));

/** A firm worth `equity` with no debt and no closed months (what createCompany makes). */
const newFirm = (equity = 600_000): CompanyCreditInputs => ({
  totalAssets: equity, totalLiabilities: 0, cash: equity, monthlyDebtService: 0, history: [], missedPayments: 0, hasDefault: false,
});
/** An established firm: $10M assets, $3M owed, $150k a month in payments, 6 closed months. */
const established = (monthlyProfit: number, revenue = 2_000_000): CompanyCreditInputs => ({
  totalAssets: 10_000_000, totalLiabilities: 3_000_000, cash: 2_000_000, monthlyDebtService: 150_000,
  history: months(6, revenue, monthlyProfit), missedPayments: 0, hasDefault: false,
});
const person = (over: Partial<PersonalCreditInputs> = {}): PersonalCreditInputs => ({
  netWorth: 1_000_000, cash: 1_000_000, owed: 0, monthlyPayment: 0, missedPayments: 0, hasDefault: false, ...over,
});

describe('The rating scale', () => {
  it('weights add up to the whole score', () => {
    const sum = (w: Record<string, number>) => Object.values(w).reduce((s, x) => s + x, 0);
    assert.ok(Math.abs(sum(COMPANY_FACTOR_WEIGHTS) - 1) < 1e-9);
    assert.ok(Math.abs(sum(PERSONAL_FACTOR_WEIGHTS) - 1) < 1e-9);
  });
  it('tiers follow the score thresholds, and a worse tier always pays more interest', () => {
    for (const t of RATING_TIERS) {
      assert.equal(tierForScore(t.minScore), t.tier);
    }
    assert.equal(tierForScore(RATING_TIERS[RATING_TIERS.length - 1].minScore - 1), 'D');
    const order = [...RATING_TIERS.map(t => t.tier), 'D' as const];
    for (let i = 1; i < order.length; i++) assert.ok(RATE_PREMIUM_BY_TIER[order[i]] > RATE_PREMIUM_BY_TIER[order[i - 1]]);
  });
});

describe('Companies are rated on their real books', () => {
  it('an unproven firm is never AAA, however clean its books', () => {
    const r = rateCompany(newFirm());
    assert.ok(r.score <= NO_TRACK_RECORD_SCORE_CAP);
    assert.notEqual(r.tier, 'AAA');
    assert.equal(r.limits.length, 1, 'the screen is told why the score is held down');
  });
  it('a firm that has closed enough profitable months can reach AAA', () => {
    const firm = { ...newFirm(5_000_000), history: months(CREDIT_MIN_HISTORY_MONTHS, 1_000_000, 200_000) };
    assert.equal(rateCompany(firm).tier, 'AAA');
  });
  it('the same books rate higher when the business makes money than when it loses it', () => {
    const profitable = rateCompany(established(400_000));
    const losing = rateCompany(established(-200_000));
    assert.ok(profitable.score > losing.score);
    assert.ok(profitable.score - losing.score >= 20, 'profit is a large part of the grade');
  });
  it('borrowing more never improves the rating', () => {
    let firm = established(300_000);
    let last = rateCompany(firm).score;
    for (let i = 0; i < 6; i++) {
      firm = withNewLoan(firm, 1_000_000, 30_000);
      const score = rateCompany(firm).score;
      assert.ok(score <= last, `loan ${i + 1}: ${score} > ${last}`);
      last = score;
    }
  });
  it('a missed payment lowers the rating; a default makes it D', () => {
    const clean = rateCompany(established(300_000)).score;
    assert.ok(rateCompany({ ...established(300_000), missedPayments: 1 }).score < clean);
    assert.equal(rateCompany({ ...established(300_000), hasDefault: true }).tier, 'D');
  });
  it('every factor says in words what it measured', () => {
    for (const f of rateCompany(established(300_000)).factors) assert.ok(f.detail.length > 0, f.key);
  });
  it('the old example: a $600k firm with a $2M loan (77% debt) is no longer AAA', () => {
    const firm = withNewLoan(newFirm(600_000), 2_000_000, 62_442);
    const r = rateCompany(firm);
    assert.ok(['B', 'CCC'].includes(r.tier), `got ${r.tier} (${r.score})`);
  });
});

describe('How much a company may borrow', () => {
  it('debts may reach MAX_POST_LOAN_LEVERAGE of assets, counting the borrowed cash as an asset', () => {
    const equity = 600_000;
    const max = maxBorrowByLeverage(equity, 0);
    // L / (equity + L) = cap  →  L = equity × cap / (1 − cap)
    assert.ok(Math.abs(max / equity - MAX_POST_LOAN_LEVERAGE / (1 - MAX_POST_LOAN_LEVERAGE)) < 1e-6);
    const after = withNewLoan(newFirm(equity), max, 0);
    assert.ok(after.totalLiabilities / after.totalAssets <= MAX_POST_LOAN_LEVERAGE + 1e-9);
  });
  it('the $25M "rescue" collateral is gone: a $600k firm cannot borrow $20M', () => {
    const d = decideCompanyLoan(newFirm(600_000), 20_000_000, 600_000);
    assert.equal(d.approved, false);
    assert.ok(d.maxPrincipal < 20_000_000 / 5);
    assert.match(d.reason ?? '', /most you can borrow/);
  });
  it('a loan up to the limit is approved for a sound firm, and a bigger one is refused', () => {
    const firm = established(300_000);
    const max = decideCompanyLoan(firm, 1, 0).maxPrincipal;
    assert.equal(decideCompanyLoan(firm, max, 40_000).approved, true);
    assert.equal(decideCompanyLoan(firm, max + 1, 40_000).approved, false);
  });
  it('the loan is priced on the rating WITH the loan, so a bigger loan never costs less', () => {
    const firm = established(300_000);
    const small = decideCompanyLoan(firm, 500_000, 15_000);
    const big = decideCompanyLoan(firm, 15_000_000, 450_000);
    assert.ok(big.ratePremium >= small.ratePremium);
  });
  it('a firm with a track record must earn its loan payments: a loss-making firm gets no new loan', () => {
    const losing = established(-150_000);
    const d = decideCompanyLoan(losing, 1_000_000, 30_000);
    assert.equal(d.approved, false);
    assert.match(d.reason ?? '', /does not cover/);
  });
  it('profit must cover payments at least MIN_DEBT_COVER_FOR_NEW_LOAN times, new loan included', () => {
    const firm = established(300_000); // $150k already due each month
    const room = 300_000 / MIN_DEBT_COVER_FOR_NEW_LOAN - 150_000;
    assert.equal(decideCompanyLoan(firm, 1_000_000, room).approved, true);
    assert.equal(decideCompanyLoan(firm, 1_000_000, room + 1).approved, false);
  });
  it('a new firm (no closed month) is judged on assets alone, so it can borrow to get started', () => {
    assert.equal(decideCompanyLoan(newFirm(600_000), 1_500_000, 45_000).approved, true);
  });
  it('a company in default is refused', () => {
    assert.equal(decideCompanyLoan({ ...established(300_000), hasDefault: true }, 100_000, 3_000).approved, false);
  });
});

describe('People are rated on their real finances', () => {
  it('no debt and money in the bank is top grade', () => {
    assert.equal(ratePersonal(person()).tier, 'AAA');
  });
  it('more debt against the same wealth rates lower', () => {
    const light = ratePersonal(person({ owed: 100_000, monthlyPayment: 2_000 })).score;
    const heavy = ratePersonal(person({ owed: 4_000_000, netWorth: 500_000, monthlyPayment: 80_000, cash: 100_000 })).score;
    assert.ok(heavy < light);
  });
  it('a default makes it D', () => {
    assert.equal(ratePersonal(person({ owed: 50_000, monthlyPayment: 1_000, hasDefault: true })).tier, 'D');
  });
});

describe('Personal loans: one rule for the quote and the loan', () => {
  it('a sound person can borrow up to their limit, and not a dollar more', () => {
    const p = person({ netWorth: 1_000_000 });
    const limit = personalLoanLimit(p.netWorth);
    assert.equal(limit / p.netWorth, Math.min(PERSONAL_LOAN_NET_WORTH_SHARE, PERSONAL_LOAN_MAX / p.netWorth));
    assert.equal(decidePersonalLoan(p, limit, false).approved, true);
    const over = decidePersonalLoan(p, limit + 1, false);
    assert.equal(over.approved, false);
    assert.equal(over.limit, limit, 'the screen is told the limit');
  });
  it('below the minimum is refused', () => {
    assert.equal(decidePersonalLoan(person(), PERSONAL_LOAN_MIN - 1, false).approved, false);
  });
  it('one personal loan at a time', () => {
    const d = decidePersonalLoan(person(), 10_000, true);
    assert.equal(d.approved, false);
    assert.match(d.reason ?? '', /already have a personal loan/);
  });
  it('no loan after a default, or at a refused rating', () => {
    assert.equal(decidePersonalLoan(person({ owed: 10_000, monthlyPayment: 300, hasDefault: true }), 10_000, false).approved, false);
    const broke = person({ netWorth: 100_000, cash: 0, owed: 2_000_000, monthlyPayment: 60_000, missedPayments: 1 });
    const d = decidePersonalLoan(broke, 10_000, false);
    assert.ok(PERSONAL_LOAN_REFUSED_RATINGS.includes(d.rating.tier), `expected a refused rating, got ${d.rating.tier}`);
    assert.equal(d.approved, false);
  });
});
