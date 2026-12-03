/**
 * The state banks: loan limits and repayment.
 *
 * Every bank loan is repaid monthly by the economy tick (economyTick.service.ts):
 * interest on what is still owed plus some principal. A borrower who cannot pay
 * misses the month (the interest is added to the debt); BANK_DEFAULT_AFTER_MISSES
 * misses in a row and the loan is in default, and the borrower can't borrow again.
 */

/**
 * One state bank per starter nation, keyed by countries.id. People borrow from
 * their own nation's bank and companies from the bank of the nation they are in.
 * The rows (and each bank's money) are in database/migrations/0118_nation_banks.sql;
 * tests/nationBanks.test.ts keeps them in step with STARTER_NATIONS. A new nation
 * needs an entry here and a row in a migration.
 */
export interface NationBankSpec { id: string; name: string; description: string }
export const NATION_BANKS: Record<string, NationBankSpec> = {
  drennia: {
    id: 'drennia-national',
    name: 'State Bank of Drennia',
    description: 'Drennia\'s government-owned bank. It makes personal loans to Drennians and lends to companies based in Drennia.',
  },
  westmark: {
    id: 'westmark-national',
    name: 'Free Ports Bank of Westmark',
    description: 'Westmark\'s government-owned bank. It makes personal loans to Westmarkers and lends to companies based in Westmark.',
  },
  eryndor: {
    id: 'eryndor-national',
    name: 'Royal Bank of Eryndor',
    description: 'Eryndor\'s government-owned bank. It makes personal loans to Eryndorans and lends to companies based in Eryndor.',
  },
};
/** Loans with no bank_id recorded were made by Drennia's bank, the only bank at the time. */
export const LEGACY_BANK_ID = 'drennia-national';

/** Company facilities and their yearly rate (spread over the bank's base rate, or fixed). */
export const COMPANY_FACILITY_TYPES = ['revolver', 'term', 'trade'] as const;
export type CompanyFacilityType = typeof COMPANY_FACILITY_TYPES[number];
export const COMPANY_FACILITY_SPREAD: Record<CompanyFacilityType, number> = { revolver: 0.035, term: 0, trade: 0.02 };
/** The term facility has a fixed yearly rate instead of a spread. */
export const TERM_FACILITY_FIXED_RATE = 0.0725;
/** Names the screens show for each company facility. */
export const COMPANY_FACILITY_NAMES: Record<CompanyFacilityType, string> = {
  revolver: 'Revolving credit', term: 'Term loan', trade: 'Trade finance',
};
/** The amount a loan application opens with (never above what the borrower may borrow). */
export const COMPANY_FACILITY_DEFAULT_AMOUNT: Record<CompanyFacilityType, number> = {
  revolver: 2_000_000, term: 5_000_000, trade: 1_000_000,
};
export const COMPANY_LOAN_DEFAULT_TERM = 36;
export const COMPANY_LOAN_MIN_TERM = 6;
export const COMPANY_LOAN_MAX_TERM = 120;
export const AMORTIZATION_TYPES = ['amortizing', 'balloon'] as const;
export type AmortizationType = typeof AMORTIZATION_TYPES[number];

/** Used only if the bank's row has no base rate. */
export const DEFAULT_BASE_RATE = 0.05;
/** When the bank has less than this share of its money left to lend, every company loan costs more. */
export const LIQUIDITY_SQUEEZE_SHARE = 0.30;
export const LIQUIDITY_SQUEEZE_PREMIUM = 0.02;
/** Yearly rate discount for car makers (state mandate). */
export const MANUFACTURING_RATE_DISCOUNT = 0.01;
/** Personal loans: one at a time, 60 months, base rate + 6%. */
export const PERSONAL_LOAN_TERM_MONTHS = 60;
export const PERSONAL_LOAN_SPREAD = 0.06;
/** Most a character may borrow: this share of net worth, never above the hard cap. */
export const PERSONAL_LOAN_NET_WORTH_SHARE = 0.5;
export const PERSONAL_LOAN_MAX = 5_000_000;
export const PERSONAL_LOAN_MIN = 1_000;
/** The amount a personal loan application opens with (never above the borrower's limit). */
export const PERSONAL_LOAN_DEFAULT_AMOUNT = 100_000;
/** Ratings too weak for a personal loan. */
export const PERSONAL_LOAN_REFUSED_RATINGS = ['D', 'CCC'];

/** Consecutive missed monthly payments before a loan is in default. */
export const BANK_DEFAULT_AFTER_MISSES = 2;

/** The loan schedule screen: "due in the next year" covers this many monthly payments. */
export const LOAN_SCHEDULE_YEAR_MONTHS = 12;
/**
 * A projection stops after this many months. A loan whose payment no longer covers
 * its interest never ends; the screen says so instead of looping forever.
 */
export const LOAN_PROJECTION_MAX_MONTHS = 600;
