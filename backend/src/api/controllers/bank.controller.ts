import { Knex } from 'knex';
import { refreshCompanyValue } from '../services/companyValue';
import { Request, Response, NextFunction } from 'express';
import { db } from '../../config/database';
import { randomUUID } from 'crypto';
import {
  AmortizationType, BANK_DEFAULT_AFTER_MISSES, BANK_ID, COMPANY_LOAN_MAX_TERM, COMPANY_LOAN_MIN_TERM, CompanyFacilityType,
  DEFAULT_BASE_RATE, LIQUIDITY_SQUEEZE_PREMIUM, LIQUIDITY_SQUEEZE_SHARE, MANUFACTURING_RATE_DISCOUNT,
  PERSONAL_LOAN_MIN, PERSONAL_LOAN_REFUSED_RATINGS, PERSONAL_LOAN_SPREAD, PERSONAL_LOAN_TERM_MONTHS,
} from '../constants/banking';
import {
  facilityBaseRate, isCompanyFacility, loanStateFromRow, LoanKind, monthlyPayment, parseAmortization, parseLoanAmount, parseTerm,
  personalLoanAllowed, personalLoanLimit, projectLoan,
} from '../services/banking.rules';
import { CreditRating, decideCompanyLoan, LoanDecision, maxBorrowByLeverage, rateCompany, ratePersonal } from '../services/credit.rules';
import { loadCompanyCredit, loadPersonalCredit } from '../services/credit.service';
import { CREDIT_MIN_HISTORY_MONTHS, MAX_POST_LOAN_LEVERAGE } from '../constants/credit';

/**
 * One bank loan as the loan screens show it. Defaulted loans are listed (still
 * owed) but have no schedule: the monthly tick only collects active loans.
 */
function loanView(row: any, kind: LoanKind, bankNames: Map<string, string>) {
  const defaulted = String(row.status).toLowerCase() === 'defaulted';
  const plan = defaulted ? null : projectLoan(loanStateFromRow(row, kind));
  return {
    id: String(row.id),
    borrower: kind,
    companyId: kind === 'company' ? String(row.borrower_id) : null,
    companyName: kind === 'company' ? (row.company_name ?? null) : null,
    bankId: row.bank_id ?? BANK_ID,
    bankName: bankNames.get(row.bank_id ?? BANK_ID) ?? 'State Bank',
    facilityType: String(row.facility_type),
    principal: Number(row.principal_amount),
    remaining: Number(row.remaining_principal),
    yearlyRate: Number(row.interest_rate),
    monthlyPayment: Number(row.monthly_payment),
    amortization: kind === 'company' && row.amortization_type === 'balloon' ? 'balloon' : 'amortizing',
    missedPayments: Number(row.missed_payments || 0),
    missesUntilDefault: Math.max(0, BANK_DEFAULT_AFTER_MISSES - Number(row.missed_payments || 0)),
    status: defaulted ? 'defaulted' : 'active',
    monthsLeft: plan?.monthsLeft ?? null,
    dueNextYear: plan?.dueNextYear ?? 0,
    finalPayment: plan?.finalPayment ?? null,
  };
}

// ── Helper: resolve calling character from user session ─────────────────────
async function getActiveCharacter(userId: number) {
  const activeInstance = await db('world_instances').where({ status: 'active' }).first();
  if (!activeInstance) throw new Error('No active world instance');
  const character = await db('characters')
    .where({ user_id: userId, status: 'active', world_instance_id: activeInstance.id })
    .first();
  return character || null;
}

export class BankController {

  // ── GET /banks/loans ───────────────────────────────────────────────────────
  // Every bank loan the player owes: their personal loan and the loans of every
  // company they own. Read-only (unlike the dossiers, it writes no rating rows).
  static async getMyLoans(req: Request, res: Response, next: NextFunction) {
    try {
      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const [personalRows, companyRows, banks] = await Promise.all([
        db('character_debt_facilities').where({ character_id: character.id }).whereIn('status', ['active', 'defaulted']),
        db('banking_active_loans as l')
          .joinRaw('JOIN companies AS c ON c.id::text = l.borrower_id')
          .where('c.owner_character_id', character.id)
          .where('l.borrower_type', 'company')
          .whereIn('l.status', ['ACTIVE', 'DEFAULTED'])
          .select('l.*', 'c.name as company_name'),
        db('banking_institutions').select('id', 'name'),
      ]);
      const bankNames = new Map<string, string>(banks.map((b: any) => [String(b.id), String(b.name)]));

      const loans = [
        ...personalRows.map((r: any) => loanView(r, 'personal', bankNames)),
        ...companyRows.map((r: any) => loanView(r, 'company', bankNames)),
      ];
      res.json({
        loans,
        totals: {
          remaining: loans.reduce((sum, l) => sum + l.remaining, 0),
          dueNextYear: loans.reduce((sum, l) => sum + l.dueNextYear, 0),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // ── GET /banks/institution/:bankId ─────────────────────────────────────────
  static async getInstitutionData(req: Request, res: Response, next: NextFunction) {
    try {
      const { bankId } = req.params;
      const bank = await db('banking_institutions').where({ id: bankId }).first();
      if (!bank) return res.status(404).json({ error: 'Bank not found' });

      const deposits = Number(bank.total_deposits);
      const treasury = Number(bank.base_treasury_injection);
      const rr = Number(bank.reserve_requirement_ratio);

      const totalAssets = deposits + treasury;
      const reserveRequired = totalAssets * rr;

      const loans = await db('banking_active_loans')
        .where({ bank_id: bankId, status: 'ACTIVE' })
        .sum('remaining_principal as total_lent');

      const totalLent = Number(loans[0]?.total_lent || 0);
      const maxLendable = totalAssets - reserveRequired;
      const availableLiquidity = maxLendable - totalLent;

      res.json({
        id: bank.id,
        name: bank.name,
        totalAssets,
        availableLiquidity,
        baseLendingRate: Number(bank.base_lending_rate),
      });
    } catch (error) {
      next(error);
    }
  }

  // ── GET /banks/dossier/:companyId ──────────────────────────────────────────
  // The company's credit rating and every figure behind it (credit.rules.ts).
  static async getCreditDossier(req: Request, res: Response, next: NextFunction) {
    try {
      const { companyId } = req.params;
      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const company = await db('companies').where({ id: companyId }).first();
      if (!company) return res.status(404).json({ error: 'Company not found' });
      if (company.owner_character_id !== character.id) {
        return res.status(403).json({ error: 'Unauthorized: company does not belong to this character' });
      }

      const [credit, bank] = await Promise.all([
        loadCompanyCredit(db, companyId),
        db('banking_institutions').where({ id: BANK_ID }).first(),
      ]);
      const rating = rateCompany(credit.inputs);
      await saveRatingHistory('company_credit_ratings', 'company_id', companyId, rating);

      const { totalAssets, totalLiabilities, equity, ltv } = credit.balanceSheet;
      res.json({
        ratingTier: rating.tier,
        riskScore: rating.score,
        rating,
        metrics: {
          capacity: credit.inputs.cash,
          totalAssets,
          totalLiabilities,
          equity,
          ltv,
          monthlyDebtService: credit.inputs.monthlyDebtService,
          avgMonthlyProfit: credit.avgMonthlyProfit,
          monthsOfHistory: credit.inputs.history.length,
          maxBorrow: maxBorrowByLeverage(totalAssets, totalLiabilities),
          // The lending limits, so screens never write these numbers themselves.
          maxLeverage: MAX_POST_LOAN_LEVERAGE,
          minHistoryMonths: CREDIT_MIN_HISTORY_MONTHS,
        },
        activeLoans: credit.owedLoans,
        baseRate: bank ? Number(bank.base_lending_rate) : DEFAULT_BASE_RATE,
      });
    } catch (error) {
      next(error);
    }
  }

  // ── POST /banks/loan/:companyId/quote ─────────────────────────────────────
  // Read-only: what the bank would decide for this loan, with the same rules
  // takeLoan applies. Nothing is written.
  static async quoteLoan(req: Request, res: Response, next: NextFunction) {
    try {
      const request = parseCompanyLoanRequest(req.body);
      if ('error' in request) return res.status(400).json({ error: request.error });
      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const outcome = await assessCompanyLoan(db, req.params.companyId, character.id, request);
      if ('status' in outcome) return res.status(outcome.status).json(outcome.body);
      res.json(quoteView(outcome));
    } catch (error) {
      next(error);
    }
  }

  // ── POST /banks/loan/:companyId/take ──────────────────────────────────────
  // Every check and both writes (cash, loan) happen in one transaction with the
  // company's balance locked, so a failed request never leaves money behind.
  // The economy tick collects the monthly payment (economyTick.service.ts).
  static async takeLoan(req: Request, res: Response, next: NextFunction) {
    try {
      const { companyId } = req.params;
      const request = parseCompanyLoanRequest(req.body);
      if ('error' in request) return res.status(400).json({ error: request.error });
      const purpose = req.body?.purpose;

      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const outcome = await db.transaction(async (trx) => {
        const finances = await trx('company_finances').where({ company_id: companyId }).forUpdate().first();
        if (!finances) return { status: 404, body: { error: 'Company finances not found' } };

        const assessed = await assessCompanyLoan(trx, companyId, character.id, request);
        if ('status' in assessed) return assessed;
        if (!assessed.decision.approved) return { status: 400, body: { error: assessed.decision.reason } };

        const { facilityType, principalAmount, term, amortizationType } = request;
        const clock = await trx('world_clock').first();
        const currentCash = Number(finances.available_cash || 0);

        await trx('company_finances').where({ company_id: companyId }).increment('available_cash', principalAmount);
        await trx('banking_active_loans').insert({
          bank_id: BANK_ID,
          borrower_type: 'company',
          borrower_id: companyId,
          facility_type: facilityType,
          principal_amount: principalAmount,
          remaining_principal: principalAmount,
          interest_rate: assessed.interestRate,
          monthly_payment: assessed.monthlyPayment,
          next_payment_arc: (clock?.current_month || 0) + 1,
          amortization_type: amortizationType,
          purpose: typeof purpose === 'string' ? purpose.slice(0, 200) : 'general',
          term_months: term,
          months_remaining: term,
          missed_payments: 0,
        });
        await trx('company_ledger').insert({
          company_id: companyId,
          game_year: clock?.current_year || 0,
          game_month: clock?.current_month || 0,
          game_day: clock?.current_day || 1,
          entry_type: 'loan_drawdown', // borrowed money, not revenue
          amount: principalAmount,
          balance_after: currentCash + principalAmount,
          description: `Loan Disbursement (${facilityType.toUpperCase()})`,
        });
        await refreshCompanyValue(trx, companyId);
        return { status: 200, body: { message: 'Loan secured successfully.', monthlyPayment: assessed.monthlyPayment, interestRate: assessed.interestRate } };
      });
      return res.status(outcome.status).json(outcome.body);
    } catch (error) {
      next(error);
    }
  }

  // ── GET /banks/dossier/personal ───────────────────────────────────────────
  static async getPersonalCreditDossier(req: Request, res: Response, next: NextFunction) {
    try {
      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const [credit, bank] = await Promise.all([
        loadPersonalCredit(db, character.id),
        db('banking_institutions').where({ id: BANK_ID }).first(),
      ]);
      const rating = ratePersonal(credit.inputs);
      await saveRatingHistory('character_credit_ratings', 'character_id', character.id, rating);

      res.json({
        ratingTier: rating.tier,
        riskScore: rating.score,
        rating,
        metrics: {
          capacity: credit.inputs.cash,
          capital: credit.inputs.netWorth,
          owed: credit.inputs.owed,
          monthlyPayment: credit.inputs.monthlyPayment,
        },
        baseRate: bank ? Number(bank.base_lending_rate) : DEFAULT_BASE_RATE,
        // What the bank will lend you personally, and what you owe it.
        personalLoanLimit: personalLoanLimit(credit.inputs.netWorth),
        activeLoans: credit.owedLoans,
      });
    } catch (error) {
      next(error);
    }
  }

  // ── POST /banks/loan/personal/take ────────────────────────────────────────
  // One personal loan at a time, capped by net worth (constants/banking.ts).
  // Cash and loan are written together; the economy tick collects repayments.
  static async takePersonalLoan(req: Request, res: Response, next: NextFunction) {
    try {
      const facilityType = req.body?.facilityType ?? 'personal';
      if (facilityType !== 'personal') return res.status(400).json({ error: 'Unknown facility type.' });
      const principalAmount = parseLoanAmount(req.body?.principalAmount);
      if (principalAmount === null) return res.status(400).json({ error: 'Enter a loan amount in whole dollars above zero.' });

      const character = await getActiveCharacter(req.user!.id);
      if (!character) return res.status(404).json({ error: 'Character not found' });

      const outcome = await db.transaction(async (trx) => {
        const finances = await trx('character_finances').where({ character_id: character.id }).forUpdate().first();
        if (!finances) return { status: 404, body: { error: 'Character finances not found' } };

        // The rating as it stands now, from the same rule the Banks screen shows
        // (it used to read the last rating saved by opening that screen).
        const credit = await loadPersonalCredit(trx, character.id);
        if (credit.inputs.hasDefault) return { status: 400, body: { error: 'The bank will not lend to you after a default.' } };
        const rating = ratePersonal(credit.inputs);
        if (PERSONAL_LOAN_REFUSED_RATINGS.includes(rating.tier)) {
          return { status: 400, body: { error: `Your credit rating is ${rating.tier}; the bank does not make personal loans at that rating.` } };
        }
        if (credit.owedLoans.length) return { status: 400, body: { error: 'You already have a personal loan. Repay it first.' } };

        const { ok, limit } = personalLoanAllowed(principalAmount, Number(finances.net_worth || 0));
        if (!ok) {
          return { status: 400, body: { error: limit < PERSONAL_LOAN_MIN
            ? 'Your net worth is too low for a personal loan.'
            : `You can borrow $${PERSONAL_LOAN_MIN.toLocaleString('en-US')} to $${limit.toLocaleString('en-US')}.` } };
        }

        const bank = await trx('banking_institutions').where({ id: BANK_ID }).first();
        const interestRate = Number(bank?.base_lending_rate ?? DEFAULT_BASE_RATE) + PERSONAL_LOAN_SPREAD;
        const pmt = monthlyPayment(principalAmount, interestRate, PERSONAL_LOAN_TERM_MONTHS);

        await trx('character_finances').where({ character_id: character.id }).increment('cash_in_hand', principalAmount);
        await trx('character_debt_facilities').insert({
          id: randomUUID(),
          character_id: character.id,
          bank_id: BANK_ID,
          facility_type: 'personal',
          principal_amount: principalAmount,
          remaining_principal: principalAmount,
          interest_rate: interestRate,
          term_months: PERSONAL_LOAN_TERM_MONTHS,
          months_remaining: PERSONAL_LOAN_TERM_MONTHS,
          monthly_payment: pmt,
          missed_payments: 0,
          status: 'active',
        });
        return { status: 200, body: { message: 'Personal loan secured successfully.', monthlyPayment: pmt } };
      });
      return res.status(outcome.status).json(outcome.body);
    } catch (error) {
      next(error);
    }
  }
}

// ── Company loan assessment (shared by quote and take) ───────────────────────

interface CompanyLoanRequest {
  facilityType: CompanyFacilityType;
  principalAmount: number;
  term: number;
  amortizationType: AmortizationType;
}

function parseCompanyLoanRequest(body: any): CompanyLoanRequest | { error: string } {
  const facilityType = body?.facilityType;
  const principalAmount = parseLoanAmount(body?.principalAmount);
  const term = parseTerm(body?.term);
  const amortizationType = parseAmortization(body?.amortizationType);
  if (!isCompanyFacility(facilityType)) return { error: 'Invalid facility type.' };
  if (principalAmount === null) return { error: 'Enter a loan amount in whole dollars above zero.' };
  if (term === null) return { error: `The term must be ${COMPANY_LOAN_MIN_TERM} to ${COMPANY_LOAN_MAX_TERM} months.` };
  if (amortizationType === null) return { error: 'Repayment must be amortizing or balloon.' };
  return { facilityType, principalAmount, term, amortizationType };
}

interface CompanyLoanAssessment {
  decision: LoanDecision;
  interestRate: number;
  monthlyPayment: number;
  baseRate: number;
  adjustments: { label: string; rate: number }[];
}

/**
 * Everything the bank checks before a company loan: ownership, an existing
 * facility of the same type, the bank's own money, and the company's rating and
 * debt limit with the new loan counted (credit.rules decideCompanyLoan).
 */
async function assessCompanyLoan(
  conn: Knex | Knex.Transaction, companyId: string, characterId: string, r: CompanyLoanRequest,
): Promise<CompanyLoanAssessment | { status: number; body: { error: string } }> {
  const [company, existing, bank, lent, credit] = await Promise.all([
    conn('companies').where({ id: companyId }).first(),
    conn('banking_active_loans').where({ borrower_type: 'company', borrower_id: companyId, facility_type: r.facilityType, status: 'ACTIVE' }).first(),
    conn('banking_institutions').where({ id: BANK_ID }).first(),
    conn('banking_active_loans').where({ bank_id: BANK_ID, status: 'ACTIVE' }).sum('remaining_principal as total_lent'),
    loadCompanyCredit(conn, companyId),
  ]);
  if (!company) return { status: 404, body: { error: 'Company not found' } };
  if (company.owner_character_id !== characterId) return { status: 403, body: { error: 'Unauthorized' } };
  if (existing) return { status: 400, body: { error: 'You already have an active facility of this type.' } };
  if (!bank) return { status: 503, body: { error: 'The bank is closed.' } };

  const bankAssets = Number(bank.total_deposits) + Number(bank.base_treasury_injection);
  const available = bankAssets - bankAssets * Number(bank.reserve_requirement_ratio) - Number(lent[0]?.total_lent || 0);
  if (r.principalAmount > available) return { status: 400, body: { error: 'The bank does not have enough money to fund this loan.' } };

  const baseRate = facilityBaseRate(r.facilityType, Number(bank.base_lending_rate));
  const estimate = monthlyPayment(r.principalAmount, baseRate, r.term, r.amortizationType);
  const decision = decideCompanyLoan(credit.inputs, r.principalAmount, estimate);

  const adjustments: { label: string; rate: number }[] = [{ label: `Rating ${decision.rating.tier}`, rate: decision.ratePremium }];
  if (bankAssets > 0 && available / bankAssets < LIQUIDITY_SQUEEZE_SHARE) adjustments.push({ label: 'The bank is short of money', rate: LIQUIDITY_SQUEEZE_PREMIUM });
  if (company.industry_id === 'manufacturing') adjustments.push({ label: 'Car maker discount', rate: -MANUFACTURING_RATE_DISCOUNT });
  const interestRate = baseRate + adjustments.reduce((s, a) => s + a.rate, 0);
  return { decision, interestRate, monthlyPayment: monthlyPayment(r.principalAmount, interestRate, r.term, r.amortizationType), baseRate, adjustments };
}

function quoteView(a: CompanyLoanAssessment) {
  return {
    approved: a.decision.approved,
    reason: a.decision.reason,
    maxPrincipal: a.decision.maxPrincipal,
    rating: a.decision.rating,
    baseRate: a.baseRate,
    adjustments: a.adjustments,
    interestRate: a.interestRate,
    monthlyPayment: a.monthlyPayment,
  };
}

/** One rating row per borrower per month. The table is missing on very old databases. */
async function saveRatingHistory(table: 'company_credit_ratings' | 'character_credit_ratings', idColumn: 'company_id' | 'character_id', id: string, rating: CreditRating) {
  try {
    const clock = await db('world_clock').first();
    if (!clock) return;
    await db(table).insert({
      [idColumn]: id,
      world_year: clock.current_year,
      world_month: clock.current_month,
      rating_tier: rating.tier,
      risk_score: rating.score,
    }).onConflict([idColumn, 'world_year', 'world_month']).merge();
  } catch (_ratingErr) {
    // Non-fatal: rating history is a record, nothing reads it to decide a loan.
  }
}
