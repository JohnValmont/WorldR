/**
 * Reads the real rows a credit rating needs. The rules are in credit.rules.ts.
 * Every query takes `conn` (the global db or a transaction), and the independent
 * reads run together (one round trip each, not one after another).
 */
import { Knex } from 'knex';
import { CREDIT_HISTORY_MONTHS } from '../constants/credit';
import { OWED_COMPANY_LOAN_STATUSES, OWED_PERSONAL_LOAN_STATUSES } from '../constants/companyAssets';
import { companyBalanceSheet, CompanyBalanceSheet } from './banking.rules';
import { CompanyCreditInputs, MonthResult, PersonalCreditInputs } from './credit.rules';

export interface CompanyCreditData {
  inputs: CompanyCreditInputs;
  balanceSheet: CompanyBalanceSheet;
  /** Every bank loan the company still owes (active and defaulted), oldest first. */
  owedLoans: any[];
  /** Average monthly operating profit over the history months, or null with no month closed. */
  avgMonthlyProfit: number | null;
}

export async function loadCompanyCredit(conn: Knex | Knex.Transaction, companyId: string): Promise<CompanyCreditData> {
  const [finances, owedLoans, facilities, reports] = await Promise.all([
    conn('company_finances').where({ company_id: companyId }).first(),
    conn('banking_active_loans')
      .where({ borrower_type: 'company', borrower_id: companyId })
      .whereIn('status', OWED_COMPANY_LOAN_STATUSES)
      .orderBy('created_at', 'asc'),
    // Older company debt (company_finances.debt), paid by the business month.
    conn('company_debt_facilities').where({ company_id: companyId, status: 'active' }).where('months_remaining', '>', 0),
    conn('manufacturing_arc_reports').where({ company_id: companyId })
      .orderBy([{ column: 'world_year', order: 'desc' }, { column: 'world_month', order: 'desc' }])
      .limit(CREDIT_HISTORY_MONTHS)
      .select('gross_revenue', 'net_profit'),
  ]);

  const cash = Number(finances?.available_cash || 0);
  const loansOwed = owedLoans.reduce((s: number, l: any) => s + Number(l.remaining_principal || 0), 0);
  const balanceSheet = companyBalanceSheet(Number(finances?.company_value || 0), Number(finances?.debt || 0), loansOwed);

  // Defaulted bank loans are owed but no longer collected each month.
  const monthlyDebtService =
    owedLoans.filter((l: any) => l.status === 'ACTIVE').reduce((s: number, l: any) => s + Number(l.monthly_payment || 0), 0)
    + facilities.reduce((s: number, f: any) => s + Number(f.monthly_payment || 0), 0);

  const history: MonthResult[] = reports.map((r: any) => ({ revenue: Number(r.gross_revenue || 0), profit: Number(r.net_profit || 0) }));

  return {
    inputs: {
      totalAssets: balanceSheet.totalAssets,
      totalLiabilities: balanceSheet.totalLiabilities,
      cash,
      monthlyDebtService,
      history,
      missedPayments: owedLoans.reduce((m: number, l: any) => Math.max(m, Number(l.missed_payments || 0)), 0),
      hasDefault: owedLoans.some((l: any) => l.status === 'DEFAULTED'),
    },
    balanceSheet,
    owedLoans,
    avgMonthlyProfit: history.length ? history.reduce((s, m) => s + m.profit, 0) / history.length : null,
  };
}

export interface PersonalCreditData {
  inputs: PersonalCreditInputs;
  owedLoans: any[];
}

export async function loadPersonalCredit(conn: Knex | Knex.Transaction, characterId: string): Promise<PersonalCreditData> {
  const [finances, owedLoans] = await Promise.all([
    conn('character_finances').where({ character_id: characterId }).first(),
    conn('character_debt_facilities').where({ character_id: characterId }).whereIn('status', OWED_PERSONAL_LOAN_STATUSES),
  ]);
  return {
    inputs: {
      netWorth: Number(finances?.net_worth || 0),
      cash: Number(finances?.cash_in_hand || 0),
      owed: owedLoans.reduce((s: number, l: any) => s + Number(l.remaining_principal || 0), 0),
      monthlyPayment: owedLoans.filter((l: any) => l.status === 'active').reduce((s: number, l: any) => s + Number(l.monthly_payment || 0), 0),
      missedPayments: owedLoans.reduce((m: number, l: any) => Math.max(m, Number(l.missed_payments || 0)), 0),
      hasDefault: owedLoans.some((l: any) => l.status === 'defaulted'),
    },
    owedLoans,
  };
}
