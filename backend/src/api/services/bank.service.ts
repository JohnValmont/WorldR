/**
 * The state banks: which bank a borrower uses, how much it can still lend, and
 * what the screens show about it. Pure rules are in banking.rules.ts; numbers in
 * constants/banking.ts.
 *
 * People borrow from their own nation's bank (characters.motherland_country_id),
 * companies from the bank of the nation they are in (companies.country_id).
 */
import { Knex } from 'knex';
import {
  COMPANY_FACILITY_DEFAULT_AMOUNT, COMPANY_FACILITY_NAMES, COMPANY_FACILITY_SPREAD, COMPANY_FACILITY_TYPES,
  COMPANY_LOAN_MAX_TERM, COMPANY_LOAN_MIN_TERM, DEFAULT_BASE_RATE, LIQUIDITY_SQUEEZE_PREMIUM, LIQUIDITY_SQUEEZE_SHARE,
  MANUFACTURING_RATE_DISCOUNT, NATION_BANKS, PERSONAL_LOAN_DEFAULT_AMOUNT, PERSONAL_LOAN_MAX, PERSONAL_LOAN_MIN,
  PERSONAL_LOAN_NET_WORTH_SHARE, PERSONAL_LOAN_SPREAD, PERSONAL_LOAN_TERM_MONTHS, TERM_FACILITY_FIXED_RATE,
} from '../constants/banking';
import { BankLending, bankLending, facilityBaseRate } from './banking.rules';

type Conn = Knex | Knex.Transaction;

export interface BankState {
  id: string;
  name: string;
  countryId: string | null;
  baseRate: number;
  lending: BankLending;
}

/** The bank of a nation, or undefined if that nation has none. */
export async function bankRowForCountry(conn: Conn, countryId: string | null | undefined) {
  if (!countryId) return undefined;
  return conn('banking_institutions').where({ country_id: countryId, status: 'ACTIVE' }).first();
}

/**
 * Principal still owed to a bank: company and personal loans, active and
 * defaulted (a defaulted loan's money has not come back).
 */
async function principalOwedTo(conn: Conn, bankId: string): Promise<number> {
  const [company, personal] = await Promise.all([
    conn('banking_active_loans').where({ bank_id: bankId }).whereIn('status', ['ACTIVE', 'DEFAULTED'])
      .sum('remaining_principal as owed').first(),
    conn('character_debt_facilities').where({ bank_id: bankId }).whereIn('status', ['active', 'defaulted'])
      .sum('remaining_principal as owed').first(),
  ]);
  return Number(company?.owed || 0) + Number(personal?.owed || 0);
}

/** A bank's money and what it can still lend. */
export async function bankState(conn: Conn, row: any): Promise<BankState> {
  const lent = await principalOwedTo(conn, String(row.id));
  return {
    id: String(row.id),
    name: String(row.name),
    countryId: row.country_id ?? null,
    baseRate: row.base_lending_rate != null ? Number(row.base_lending_rate) : DEFAULT_BASE_RATE,
    lending: bankLending({
      deposits: Number(row.total_deposits || 0),
      treasury: Number(row.base_treasury_injection || 0),
      reserveRatio: Number(row.reserve_requirement_ratio || 0),
    }, lent),
  };
}

export async function bankStateForCountry(conn: Conn, countryId: string | null | undefined): Promise<BankState | undefined> {
  const row = await bankRowForCountry(conn, countryId);
  return row ? bankState(conn, row) : undefined;
}

/**
 * What the bank screens show about a bank: its money, its rates and the terms of
 * each loan it offers. Every number comes from here, so nothing is written twice.
 */
export function bankView(s: BankState) {
  const spec = s.countryId ? NATION_BANKS[s.countryId] : undefined;
  return {
    id: s.id,
    name: s.name,
    countryId: s.countryId,
    description: spec?.description ?? null,
    baseRate: s.baseRate,
    totalAssets: s.lending.totalAssets,
    availableLiquidity: s.lending.available,
    availableShare: s.lending.availableShare,
    squeezed: s.lending.squeezed,
    squeezeShare: LIQUIDITY_SQUEEZE_SHARE,
    squeezePremium: LIQUIDITY_SQUEEZE_PREMIUM,
    manufacturingDiscount: MANUFACTURING_RATE_DISCOUNT,
    companyFacilities: COMPANY_FACILITY_TYPES.map(type => ({
      type,
      name: COMPANY_FACILITY_NAMES[type],
      // 'fixed': the yearly rate is set; 'spread': the bank's base rate plus this much.
      rate: type === 'term'
        ? { kind: 'fixed' as const, value: TERM_FACILITY_FIXED_RATE }
        : { kind: 'spread' as const, value: COMPANY_FACILITY_SPREAD[type] },
      rateToday: facilityBaseRate(type, s.baseRate),
      defaultAmount: COMPANY_FACILITY_DEFAULT_AMOUNT[type],
      minTerm: COMPANY_LOAN_MIN_TERM,
      maxTerm: COMPANY_LOAN_MAX_TERM,
    })),
    personalLoan: {
      spread: PERSONAL_LOAN_SPREAD,
      rateToday: s.baseRate + PERSONAL_LOAN_SPREAD,
      termMonths: PERSONAL_LOAN_TERM_MONTHS,
      min: PERSONAL_LOAN_MIN,
      max: PERSONAL_LOAN_MAX,
      netWorthShare: PERSONAL_LOAN_NET_WORTH_SHARE,
      defaultAmount: PERSONAL_LOAN_DEFAULT_AMOUNT,
    },
  };
}
