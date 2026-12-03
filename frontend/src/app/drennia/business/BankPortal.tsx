'use client';
/**
 * One state bank: the company's standing with it, a loan application (company
 * facilities and the personal loan) and the loans owed to it. Every rate, limit
 * and figure comes from the server: the bank (GET /banks), the dossiers, and the
 * quote endpoints, which run the same checks as taking the loan.
 */
import React, { useState } from 'react';
import { Landmark, ShieldCheck, Wallet, Activity, ChevronLeft, Building2, User, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { api } from '@/lib/api';
import LoanSchedule, { BankLoan } from './LoanSchedule';
import CreditFactors, { RATING_TONE } from './CreditFactors';
import Tabs from '@/components/ui/Tabs';
import { color } from '@/lib/design/tokens';

// Asset pie: one colour per slice (cash, fixed assets), from the design tokens.
const ASSET_COLORS = [color.info, color.accent];

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-US')}`;
const pctRate = (r: number) => `${(r * 100).toFixed(2)}%`;
const billions = (v: number) => `$${(Number(v) / 1e9).toFixed(2)}B`;

type FacilityType = 'revolver' | 'term' | 'trade' | 'personal';

/** Each facility's colour, as whole class names so the build keeps them. */
const FACILITY_TONE: Record<FacilityType, { icon: string; hover: string; button: string }> = {
  revolver: { icon: 'text-info', hover: 'hover:border-info', button: 'bg-info/10 text-info border-info' },
  term: { icon: 'text-accent', hover: 'hover:border-accent', button: 'bg-accent/10 text-accent border-accent' },
  trade: { icon: 'text-good', hover: 'hover:border-good', button: 'bg-good/10 text-good border-good' },
  personal: { icon: 'text-ink', hover: 'hover:border-line-strong', button: 'bg-raised text-ink border-line-strong' },
};
const FACILITY_ICON: Record<FacilityType, React.ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>> = {
  revolver: Activity, term: Building2, trade: Wallet, personal: User,
};

interface BankPortalProps {
  bank: any;
  company: any;
  personalDossier: any;
  corporateDossier: any;
  loadError: string | null;
  loans: BankLoan[];
  loansError: string | null;
  onBack: () => void;
  /** Called once a loan is paid out, so the cash, ratings and loans reload. */
  onLoanTaken: () => Promise<void> | void;
}

export default function BankPortal({ bank, company, personalDossier, corporateDossier, loadError, loans, loansError, onBack, onLoanTaken }: BankPortalProps) {
  const [activeTab, setActiveTab] = useState<'portfolio' | 'apply' | 'debt'>('portfolio');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [selectedFacility, setSelectedFacility] = useState<FacilityType | null>(null);

  const [loanAmount, setLoanAmount] = useState<number>(0);
  const [loanTenor, setLoanTenor] = useState<number>(36);
  const [loanPurpose, setLoanPurpose] = useState<string>('expansion');
  const [amortizationType, setAmortizationType] = useState<string>('amortizing');

  const [isUnderwriting, setIsUnderwriting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [underwritingResult, setUnderwritingResult] = useState<any>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [takeError, setTakeError] = useState<string | null>(null);
  const [taken, setTaken] = useState<{ amount: number; monthlyPayment: number; interestRate: number; personal: boolean } | null>(null);

  const isPersonal = selectedFacility === 'personal';
  const facility = bank.companyFacilities?.find((f: any) => f.type === selectedFacility) ?? null;
  const personalLimit: number | null = typeof personalDossier?.personalLoanLimit === 'number' ? personalDossier.personalLoanLimit : null;
  const companyMax: number | null = typeof corporateDossier?.metrics?.maxBorrow === 'number' ? corporateDossier.metrics.maxBorrow : null;
  // The company borrows from the bank of its own nation; a foreign bank shows its terms only.
  const companyBanksHere = !!company && corporateDossier?.bankId === bank.id;
  const personBanksHere = personalDossier?.bankId === bank.id;

  // A loan's opening amount, never above what the borrower may borrow now.
  const openingAmount = (type: FacilityType) => {
    if (type === 'personal') {
      const d = bank.personalLoan.defaultAmount;
      return personalLimit != null ? Math.max(0, Math.min(d, personalLimit)) : d;
    }
    const d = bank.companyFacilities.find((f: any) => f.type === type)?.defaultAmount ?? 0;
    return companyMax != null ? Math.max(0, Math.min(d, companyMax)) : d;
  };

  const resetApplication = () => {
    setWizardStep(1);
    setSelectedFacility(null);
    setUnderwritingResult(null);
    setQuoteError(null);
    setTakeError(null);
    setTaken(null);
  };

  const handleFacilitySelect = (type: FacilityType) => {
    setSelectedFacility(type);
    setLoanAmount(openingAmount(type));
    setTakeError(null);
    setTaken(null);
    setWizardStep(2);
  };

  const loanRequest = () => isPersonal
    ? { url: '/banks/loan/personal', body: { facilityType: 'personal', principalAmount: loanAmount } }
    : {
        url: `/banks/loan/${company.id}`,
        body: { facilityType: selectedFacility, principalAmount: loanAmount, term: loanTenor, amortizationType, purpose: loanPurpose },
      };

  // Ask the bank for its decision on these terms: the same checks as taking the
  // loan (POST .../quote is read-only).
  const handleRequestQuote = async () => {
    setWizardStep(3);
    setIsUnderwriting(true);
    setUnderwritingResult(null);
    setQuoteError(null);
    setTakeError(null);
    try {
      const { url, body } = loanRequest();
      const res = await api.post(`${url}/quote`, body);
      setUnderwritingResult(res.data);
    } catch (err: any) {
      setQuoteError(err?.response?.data?.error || 'The bank could not give a decision. Try again in a moment.');
    } finally {
      setIsUnderwriting(false);
    }
  };

  const handleFinalSubmit = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setTakeError(null);
    try {
      const { url, body } = loanRequest();
      const res = await api.post(`${url}/take`, body);
      setTaken({ amount: loanAmount, monthlyPayment: res.data.monthlyPayment, interestRate: res.data.interestRate, personal: isPersonal });
      await onLoanTaken();
    } catch (err: any) {
      setTakeError(err?.response?.data?.error || 'The loan could not be paid out. Try again in a moment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderPortfolioSnapshot = () => {
    if (!company) {
      return (
        <div className="w-full bg-surface border border-line rounded-card p-10 flex flex-col items-center justify-center min-h-[300px] text-center">
          <ShieldCheck size={40} className="text-ink-faint mb-4" aria-hidden />
          <h3 className="text-xl font-serif text-ink mb-2">No company yet</h3>
          <p className="text-ink-dim max-w-md">Once you run a company, its standing with the bank appears here. You can still apply for a personal loan.</p>
          <button type="button" onClick={() => setActiveTab('apply')} className="btn-secondary mt-5 px-4 py-2 text-xs">Apply for a personal loan</button>
        </div>
      );
    }

    const d = corporateDossier?.metrics;
    if (!d) {
      return loadError
        ? <p role="alert" className="bg-surface border border-line rounded-card p-6 text-sm text-bad">The company&apos;s credit file could not be loaded: {loadError}</p>
        : <p role="status" className="text-sm text-ink-dim">Loading the company&apos;s credit file…</p>;
    }

    const actualCash = Math.max(0, d.capacity);
    const actualFixedAssets = Math.max(0, d.totalAssets - d.capacity);
    const totalDisplayAssets = actualCash + actualFixedAssets || 1;

    const pieData = [
      { name: 'Cash', value: actualCash },
      { name: 'Other assets', value: actualFixedAssets },
    ].filter(v => v.value > 0);

    return (
      <div className="w-full animate-slide-in space-y-6">
        {corporateDossier?.bankId && !companyBanksHere && (
          <p className="rounded-control border border-line bg-raised p-4 text-sm text-ink-dim">
            {company.name} is not based in this bank&apos;s nation, so it borrows from its own nation&apos;s bank.
          </p>
        )}
        <div className="bg-surface border border-line rounded-card overflow-hidden">
          <div className="border-b border-line p-4 bg-raised flex items-center justify-between">
            <h3 className="text-xs uppercase tracking-widest text-accent">{company.name}</h3>
          </div>
          <dl className="p-6 grid grid-cols-2 md:grid-cols-4 gap-6">
            <div>
              <dt className="text-[10px] font-mono uppercase text-ink-dim mb-1">Liabilities</dt>
              <dd className="text-xl font-serif font-bold text-ink">{money(d.totalLiabilities || 0)}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-ink-dim mb-1">Assets</dt>
              <dd className="text-xl font-serif font-bold text-ink">{money(d.totalAssets || 0)}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-ink-dim mb-1">Book value</dt>
              <dd className="text-xl font-serif font-bold text-ink">{money(d.equity || 0)}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-ink-dim mb-1">Avg monthly profit</dt>
              <dd className="text-xl font-serif font-bold text-ink">{d.avgMonthlyProfit != null ? money(d.avgMonthlyProfit) : '—'}</dd>
              <dd className="text-[11px] text-ink-faint">{d.avgMonthlyProfit != null ? `Last ${d.monthsOfHistory} closed month${d.monthsOfHistory === 1 ? '' : 's'}` : 'No month closed yet'}</dd>
            </div>
          </dl>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-surface border border-line rounded-card p-6">
            <h4 className="text-xs uppercase tracking-widest text-ink-dim mb-4 border-b border-line pb-2">What the company owns</h4>
            <div className="flex items-center h-40">
              <div className="w-1/2 h-full relative" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart accessibilityLayer={false}>
                    <Pie data={pieData} rootTabIndex={-1} innerRadius={40} outerRadius={60} paddingAngle={5} dataKey="value" stroke="none">
                      {pieData.map((entry, index) => <Cell key={`cell-${index}`} fill={ASSET_COLORS[index % ASSET_COLORS.length]} />)}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-1/2 space-y-3">
                {pieData.map((entry, index) => (
                  <div key={entry.name} className="flex justify-between items-center text-xs font-mono">
                    <span className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ASSET_COLORS[index % ASSET_COLORS.length] }} aria-hidden="true" />
                      <span className="text-ink-dim">{entry.name}</span>
                    </span>
                    <span className="text-ink">{Math.round((entry.value / totalDisplayAssets) * 100)}%</span>
                  </div>
                ))}
                <div className="pt-4 mt-4 border-t border-line flex justify-between items-center text-xs font-mono text-ink-dim">
                  <span>Debt to assets:</span>
                  <span className={d.maxLeverage != null && d.ltv > d.maxLeverage ? 'text-bad' : 'text-ink'}>{(d.ltv * 100).toFixed(1)}%</span>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-surface border border-line rounded-card p-6">
            <div className="flex items-baseline justify-between border-b border-line pb-2 mb-3">
              <h4 className="text-xs uppercase tracking-widest text-ink-dim">Company rating</h4>
              {corporateDossier?.rating && (
                <span className={`font-serif text-xl font-bold ${RATING_TONE[corporateDossier.rating.tier] || 'text-bad'}`}>
                  {corporateDossier.rating.tier} <span className="font-sans text-[12px] font-normal text-ink-dim">{corporateDossier.rating.score}/100</span>
                </span>
              )}
            </div>
            {corporateDossier?.rating
              ? <CreditFactors rating={corporateDossier.rating} heading="What the bank measured" />
              : <p className="text-sm text-ink-dim">The rating appears once the company&apos;s credit file loads.</p>}
          </div>
        </div>
      </div>
    );
  };

  /** "Base + 3.50% · 8.50% today" or "Fixed 7.25%", from the bank's own terms. */
  const rateText = (rate: { kind: 'fixed' | 'spread'; value: number }, today: number) =>
    rate.kind === 'fixed' ? `Fixed ${pctRate(rate.value)}` : `Base + ${pctRate(rate.value)} · ${pctRate(today)} today`;

  const FacilityCard = ({ type, name, rate, rateToday, lines, lock }: {
    type: FacilityType; name: string; rate: { kind: 'fixed' | 'spread'; value: number }; rateToday: number;
    lines?: [string, string][]; lock?: string | null;
  }) => {
    const tone = FACILITY_TONE[type];
    const Icon = FACILITY_ICON[type];
    const body = (
      <>
        <span className="flex items-center gap-3 mb-4">
          <Icon className={lock ? 'text-ink-faint' : tone.icon} size={20} aria-hidden />
          <span className="font-bold text-sm text-ink">{name}</span>
        </span>
        <span className="block space-y-2 mb-6 text-xs font-mono">
          <span className="flex justify-between gap-3"><span className="text-ink-dim">Rate</span><span className="text-right text-ink">{rateText(rate, rateToday)}</span></span>
          {lines?.map(([k, v]) => (
            <span key={k} className="flex justify-between gap-3"><span className="text-ink-dim">{k}</span><span className="text-right text-ink">{v}</span></span>
          ))}
        </span>
      </>
    );
    if (lock) {
      // Locked: visible, dashed, with the reason (design system).
      return (
        <div className="rounded-card border border-dashed border-line-strong bg-raised p-6">
          {body}
          <p className="text-[12px] text-ink-dim">{lock}</p>
        </div>
      );
    }
    return (
      <button type="button" onClick={() => handleFacilitySelect(type)} className={`group rounded-card border border-line bg-raised p-6 text-left transition-colors ${tone.hover}`}>
        {body}
        <span className={`block w-full py-2 rounded-control border text-center text-xs font-mono ${tone.button}`}>Choose</span>
      </button>
    );
  };

  const companyLock = !company ? 'Open a company to borrow for it.'
    : !corporateDossier ? 'The company\'s credit file has not loaded. Reopen the Banks tab to try again.'
    : !companyBanksHere ? `${company.name} borrows from the bank of its own nation.` : null;
  const personalLock = !personalDossier ? 'Your credit file has not loaded. Reopen the Banks tab to try again.'
    : !personBanksHere ? 'Personal loans come from your own nation\'s bank.'
    : personalDossier.personalLoanLock ?? null;

  const renderApplicationWizard = () => {
    return (
      <div className="w-full bg-surface border border-line rounded-card p-6 animate-slide-in min-h-[500px]">
        {/* WIZARD HEADER */}
        <div className="border-b border-line pb-4 mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <h3 className="font-serif text-xl text-ink">Credit application</h3>
          <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs uppercase text-ink-faint" aria-label="Application steps">
            {(['Loan', 'Terms', 'Decision'] as const).map((label, i) => (
              <li key={label} className="flex items-center gap-3">
                {i > 0 && <span aria-hidden="true">&gt;</span>}
                <span className={wizardStep === i + 1 ? 'text-accent' : ''} aria-current={wizardStep === i + 1 ? 'step' : undefined}>{i + 1}. {label}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* STEP 1: which loan */}
        {wizardStep === 1 && (
          <div className="animate-fade-in space-y-8">
            <section aria-labelledby="company-loans">
              <h4 id="company-loans" className="text-xs uppercase tracking-widest text-ink-dim mb-1">For {company ? company.name : 'a company'}</h4>
              {companyBanksHere && companyMax != null && (
                <p className="mb-4 text-sm text-ink-dim">
                  This company can borrow up to <span className="font-mono text-ink">{money(companyMax)}</span> now, across all its loans.
                </p>
              )}
              <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-6">
                {bank.companyFacilities.map((f: any) => (
                  <FacilityCard key={f.type} type={f.type} name={f.name} rate={f.rate} rateToday={f.rateToday} lock={companyLock}
                    lines={[['Term', `${f.minTerm}–${f.maxTerm} months`]]} />
                ))}
              </div>
            </section>

            <section aria-labelledby="personal-loans">
              <h4 id="personal-loans" className="text-xs uppercase tracking-widest text-ink-dim mb-3">For you</h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <FacilityCard type="personal" name="Personal loan" rate={{ kind: 'spread', value: bank.personalLoan.spread }} rateToday={bank.personalLoan.rateToday}
                  lock={personalLock}
                  lines={[
                    ['Term', `${bank.personalLoan.termMonths} months`],
                    ['You can borrow', personalLimit != null ? `up to ${money(personalLimit)}` : '—'],
                  ]} />
              </div>
            </section>
          </div>
        )}

        {/* STEP 2: terms */}
        {wizardStep === 2 && (
          <div className="animate-fade-in space-y-8">
            <div className="bg-raised border border-line rounded-card p-6">
              <h4 className="text-xs uppercase tracking-widest text-ink-dim mb-6 border-b border-line pb-2">
                {isPersonal ? 'Personal loan' : facility?.name}
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                <div>
                  <label htmlFor="loan-amount" className="block text-[10px] font-mono text-ink-dim mb-2">AMOUNT ($)</label>
                  <input
                    id="loan-amount"
                    type="text"
                    inputMode="numeric"
                    className="w-full bg-bg border border-line-strong rounded-control px-3 py-2 text-sm text-ink font-mono outline-none focus:border-accent"
                    value={loanAmount}
                    onChange={(e) => setLoanAmount(Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
                  />
                </div>
                {isPersonal ? (
                  <div>
                    <div className="block text-[10px] font-mono text-ink-dim mb-2">TERM</div>
                    <div className="py-2 text-sm font-mono text-ink">{bank.personalLoan.termMonths} months, repaid monthly</div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label htmlFor="loan-tenor" className="block text-[10px] font-mono text-ink-dim mb-2">TERM (MONTHS)</label>
                      <select
                        id="loan-tenor"
                        className="w-full bg-bg border border-line-strong rounded-control px-3 py-2 text-sm text-ink font-mono outline-none focus:border-accent"
                        value={loanTenor}
                        onChange={(e) => setLoanTenor(Number(e.target.value))}
                      >
                        {[12, 24, 36, 48, 60].filter(m => !facility || (m >= facility.minTerm && m <= facility.maxTerm)).map(m => (
                          <option key={m} value={m}>{m} months</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="loan-purpose" className="block text-[10px] font-mono text-ink-dim mb-2">PURPOSE</label>
                      <select
                        id="loan-purpose"
                        className="w-full bg-bg border border-line-strong rounded-control px-3 py-2 text-sm text-ink font-mono outline-none focus:border-accent"
                        value={loanPurpose}
                        onChange={(e) => setLoanPurpose(e.target.value)}
                      >
                        <option value="expansion">Expansion</option>
                        <option value="refinance">Refinance</option>
                        <option value="working_capital">Working capital</option>
                        <option value="equipment">Equipment</option>
                      </select>
                    </div>
                  </>
                )}
              </div>

              {!isPersonal && (
                <div className="mb-6">
                  <label htmlFor="loan-amortization" className="block text-[10px] font-mono text-ink-dim mb-2">REPAYMENT</label>
                  <select
                    id="loan-amortization"
                    className="w-full bg-bg border border-line-strong rounded-control px-3 py-2 text-sm text-ink font-mono outline-none focus:border-accent"
                    value={amortizationType}
                    onChange={(e) => setAmortizationType(e.target.value)}
                  >
                    <option value="amortizing">Monthly: interest and part of the amount</option>
                    <option value="balloon">Interest only, whole amount in the last month</option>
                  </select>
                </div>
              )}

              <div className="rounded-control border border-line bg-surface p-4 flex gap-3 text-sm text-ink-dim">
                <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
                <p>
                  {isPersonal
                    ? `Each monthly payment covers interest and part of the amount, so the loan is paid off in ${bank.personalLoan.termMonths} months.`
                    : amortizationType === 'balloon'
                      ? 'Balloon: you pay only interest each month and the whole amount in the last month.'
                      : 'Amortizing: each monthly payment covers interest and part of the amount, so the loan is paid off by the end.'}
                  {isPersonal
                    ? personalLimit != null && <> The most you can borrow personally is {money(personalLimit)}.</>
                    : companyMax != null && <> The most this company can borrow now is {money(companyMax)}.</>}
                </p>
              </div>
            </div>

            <div className="flex justify-between">
              <button type="button" onClick={() => setWizardStep(1)} className="btn-secondary px-6 py-2 text-xs">Back</button>
              <button type="button" onClick={handleRequestQuote} disabled={loanAmount <= 0} className="btn-primary px-6 py-2 text-xs disabled:cursor-not-allowed">Get the bank&apos;s decision</button>
            </div>
          </div>
        )}

        {/* STEP 3: the bank's decision (server quote), then the payout */}
        {wizardStep === 3 && (
          <div className="animate-fade-in space-y-6">
            {taken ? (
              <div role="status" className="rounded-card border border-good/30 bg-good/10 p-5">
                <div className="flex items-start gap-3">
                  <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-good" aria-hidden />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-good">Loan paid out</div>
                    <p className="mt-1 text-sm text-ink">
                      {money(taken.amount)} is now in {taken.personal ? 'your cash' : `${company?.name}'s cash`}.
                      {' '}You repay {money(taken.monthlyPayment)} a month at {pctRate(taken.interestRate)} a year; the bank collects it at each month end.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-3">
                      <button type="button" onClick={() => setActiveTab('debt')} className="btn-secondary px-4 py-2 text-xs">See your loans</button>
                      <button type="button" onClick={resetApplication} className="btn-secondary px-4 py-2 text-xs">New application</button>
                    </div>
                  </div>
                </div>
              </div>
            ) : isUnderwriting ? (
              <p role="status" className="py-16 text-center text-sm text-ink-dim">Asking the bank…</p>
            ) : quoteError ? (
              <div role="alert" className="rounded-card border border-line bg-surface p-6 text-sm text-bad">{quoteError}</div>
            ) : underwritingResult && (
              <>
                <div className={`rounded-card border p-4 ${underwritingResult.approved ? 'border-good/30 bg-good/10' : 'border-bad/30 bg-bad/10'}`}>
                  <div className="flex items-start gap-3">
                    {underwritingResult.approved
                      ? <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-good" aria-hidden />
                      : <AlertTriangle size={22} className="mt-0.5 shrink-0 text-bad" aria-hidden />}
                    <div className="min-w-0">
                      <div className={`text-sm font-semibold ${underwritingResult.approved ? 'text-good' : 'text-bad'}`}>
                        {underwritingResult.approved ? 'The bank will lend on these terms' : 'The bank will not lend on these terms'}
                      </div>
                      {underwritingResult.reason && <p className="mt-1 text-sm text-ink">{underwritingResult.reason}</p>}
                      {underwritingResult.approved && (
                        <p className="mt-1 text-sm text-ink">
                          {money(loanAmount)} at {pctRate(underwritingResult.interestRate)} a year: {money(underwritingResult.monthlyPayment)} a month for {isPersonal ? underwritingResult.termMonths : loanTenor} months.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="rounded-card border border-line bg-surface p-5">
                    <div className="flex items-baseline justify-between">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">{isPersonal ? 'Your rating' : 'Rating with this loan'}</div>
                      <div className={`font-serif text-2xl font-bold ${RATING_TONE[underwritingResult.rating.tier] || 'text-bad'}`}>
                        {underwritingResult.rating.tier} <span className="font-sans text-[12px] font-normal text-ink-dim">{underwritingResult.rating.score}/100</span>
                      </div>
                    </div>
                    <div className="mt-3"><CreditFactors rating={underwritingResult.rating} heading="What the bank measured" /></div>
                  </div>
                  <div className="rounded-card border border-line bg-surface p-5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">How the rate is set</div>
                    <dl className="mt-2 divide-y divide-line text-[13px]">
                      <div className="flex justify-between py-2"><dt className="text-ink-dim">{isPersonal ? 'Bank base rate' : 'Facility rate'}</dt><dd className="font-mono text-ink">{pctRate(underwritingResult.baseRate)}</dd></div>
                      {underwritingResult.adjustments.map((a: any) => (
                        <div key={a.label} className="flex justify-between py-2"><dt className="text-ink-dim">{a.label}</dt><dd className="font-mono text-ink">{a.rate >= 0 ? '+' : '−'}{pctRate(Math.abs(a.rate))}</dd></div>
                      ))}
                      <div className="flex justify-between py-2 font-semibold"><dt className="text-ink">Your rate</dt><dd className="font-mono text-ink">{pctRate(underwritingResult.interestRate)}</dd></div>
                    </dl>
                    <p className="mt-3 text-[12px] text-ink-faint">
                      {isPersonal ? 'The most you can borrow personally is ' : 'The most this company can borrow now is '}{money(underwritingResult.maxPrincipal)}.
                    </p>
                  </div>
                </div>
              </>
            )}

            {takeError && <p role="alert" className="rounded-card border border-bad/30 bg-bad/10 p-4 text-sm text-bad">{takeError}</p>}

            {!taken && (
              <div className="flex justify-between pt-2">
                <button type="button" onClick={() => setWizardStep(2)} className="btn-secondary px-6 py-2 text-xs">Back</button>
                <button
                  type="button"
                  disabled={!underwritingResult?.approved || isSubmitting}
                  onClick={handleFinalSubmit}
                  className="btn-primary px-6 py-2 text-xs disabled:cursor-not-allowed"
                >
                  {isSubmitting ? 'Paying out…' : 'Accept and take the loan'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderDebtSchedule = () => {
    // Real loans at this bank (GET /banks/loans), personal and company.
    const atThisBank: BankLoan[] = (loans || []).filter((l: BankLoan) => l.bankId === bank.id);
    return (
      <div className="w-full animate-slide-in space-y-4">
        <h3 className="font-serif text-xl text-ink">Active debt</h3>
        {loansError ? (
          <p role="alert" className="bg-surface border border-line rounded-card p-6 text-sm text-bad">{loansError}</p>
        ) : (
          <LoanSchedule
            loans={atThisBank}
            showLender={false}
            emptyMessage="Loans you take from this bank appear here, with what is left to pay, the monthly payment and when each one ends."
            emptyAction={{ label: 'Apply for credit', onClick: () => setActiveTab('apply') }}
          />
        )}
      </div>
    );
  };

  const share = Number(bank.availableShare) || 0;

  return (
    <div className="flex flex-col animate-slide-in w-full pt-5 md:pt-0 md:pl-8">
      {/* Header: back link, then the bank's name with its badges and rates. Stacks on phones. */}
      <header className="border-b border-line pb-5 mb-4 space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-ink-dim hover:text-ink transition-colors">
          <ChevronLeft size={16} aria-hidden />
          All banks
        </button>
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 shrink-0 rounded-control border border-line bg-bg flex items-center justify-center text-accent">
            <Landmark size={20} aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-xl sm:text-2xl font-bold text-ink leading-tight tracking-wide uppercase">{bank.name}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="bg-info/10 text-info border border-info/30 px-2 py-0.5 rounded text-[10px] font-mono tracking-widest font-bold">GOVERNMENT-OWNED</span>
              {companyBanksHere && corporateDossier?.ratingTier && (
                <span className="bg-raised text-ink-dim border border-line px-2 py-0.5 rounded text-[10px] font-mono tracking-widest">COMPANY RATING: {corporateDossier.ratingTier}</span>
              )}
            </div>
            <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[11px] uppercase tracking-[0.1em] text-ink-faint">
              <div className="flex gap-1.5"><dt>Base rate</dt><dd className="font-mono text-ink">{pctRate(bank.baseRate)}</dd></div>
              <div className="flex gap-1.5"><dt>Money left to lend</dt><dd className="font-mono text-ink">{billions(bank.availableLiquidity)}</dd></div>
            </dl>
          </div>
        </div>
      </header>

      <Tabs
        inset="none"
        label={`${bank.name} sections`}
        className="mb-6"
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as 'portfolio' | 'apply' | 'debt')}
        tabs={[
          { id: 'portfolio', label: 'Portfolio' },
          { id: 'apply', label: 'Apply for credit' },
          { id: 'debt', label: 'Active debt' },
        ]}
      />

      {/* The bank's money: below squeezeShare left, company loans cost squeezePremium more. */}
      <div className="bg-surface border border-line p-3 rounded-card mb-6">
        <div className="flex items-center gap-4">
          <div className="text-[10px] font-mono text-ink-dim whitespace-nowrap">MONEY LEFT TO LEND</div>
          <div className="flex-1 h-2 bg-overlay rounded-full overflow-hidden" aria-hidden="true">
            <div className={`h-full ${bank.squeezed ? 'bg-bad' : 'bg-good'}`} style={{ width: `${Math.min(100, share * 100)}%` }} />
          </div>
          <div className="text-[10px] font-mono font-bold text-ink">{(share * 100).toFixed(1)}%</div>
        </div>
        <p className="mt-2 text-[12px] text-ink-faint">
          {bank.squeezed
            ? `The bank is short of money: company loans cost ${pctRate(bank.squeezePremium)} more until more than ${Math.round(bank.squeezeShare * 100)}% of its money is free again.`
            : `If less than ${Math.round(bank.squeezeShare * 100)}% of the bank's money is left to lend, company loans cost ${pctRate(bank.squeezePremium)} more.`}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto pb-10">
        {activeTab === 'portfolio' && renderPortfolioSnapshot()}
        {activeTab === 'apply' && renderApplicationWizard()}
        {activeTab === 'debt' && renderDebtSchedule()}
      </div>
    </div>
  );
}
