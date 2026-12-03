'use client';
import React, { useState, useEffect } from 'react';
import BankPortal from './BankPortal';
import LoanSchedule, { BankLoan, fetchMyLoans } from './LoanSchedule';
import CreditFactors, { RATING_TONE } from './CreditFactors';
import { Landmark, ArrowRight } from 'lucide-react';
import { api, companyApi } from '@/lib/api';

export type GlobalSidebarTab = 'institutions' | 'profile' | 'debt';

/**
 * Banks: the player's nation's state bank (GET /banks), their credit profile and
 * every loan they owe. Every figure, rate and limit comes from the server.
 */
export default function BanksTab({ company, onRefresh }: { company: any, playerCash?: number, onRefresh?: () => void }) {
  const [activeSidebarTab, setActiveSidebarTab] = useState<GlobalSidebarTab>('institutions');
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);

  const [personalDossier, setPersonalDossier] = useState<any>(null);
  const [corporateDossier, setCorporateDossier] = useState<any>(null);
  // The banks the player can borrow from, with their money and loan terms.
  const [banks, setBanks] = useState<any[]>([]);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Every bank loan the player owes, personal and company (GET /banks/loans).
  const [loans, setLoans] = useState<BankLoan[]>([]);
  const [loansError, setLoansError] = useState<string | null>(null);

  const reloadLoans = () => fetchMyLoans()
    .then(list => { setLoans(list); setLoansError(null); })
    .catch(err => {
      console.error('Failed to load loans:', err);
      setLoansError(err?.response?.data?.error || 'Could not load your loans. Try again in a moment.');
    });

  const reloadBanks = () => api.get('/banks')
    .then(res => { setBanks(res.data?.banks || []); setBanksError(null); })
    .catch(err => {
      console.error('Failed to load banks:', err);
      setBanksError(err?.response?.data?.error || 'Could not load the banks. Try again in a moment.');
    });

  const reloadPersonal = () => api.get('/banks/dossier/personal')
    .then(res => setPersonalDossier(res.data))
    .catch(err => console.error('Failed to load personal dossier:', err));

  const reloadCorporate = (companyId: string) => api.get(`/banks/dossier/${companyId}`)
    .then(res => { setCorporateDossier(res.data); setLoadError(null); })
    .catch(err => {
      console.error('Failed to load corporate dossier:', err);
      setLoadError(err?.response?.data?.error || 'Backend failed to return portfolio data.');
    });

  const [myCompanies, setMyCompanies] = useState<any[]>([]);
  const [activeCompany, setActiveCompany] = useState<any>(company);

  useEffect(() => {
    if (company && !activeCompany) {
      setActiveCompany(company);
    }
  }, [company, activeCompany]);

  useEffect(() => {
    companyApi.getMy().then(res => {
      const list = res.data.filter((c: any) => c.industry_id !== 'finance' && c.status !== 'DELETED' && !c.name?.includes('[DELETED'));
      setMyCompanies(list);
      // The Business page clears its selected company on every tab but Companies, so
      // `company` is usually null here. Borrow for the player's operating company (a
      // character has at most one); the "Borrowing for" picker can still change it.
      setActiveCompany((prev: any) => prev || list[0] || null);
    }).catch(err => console.error(err));
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    if (!activeCompany?.id) setCorporateDossier(null);
    Promise.all([
      reloadPersonal(),
      activeCompany?.id ? reloadCorporate(activeCompany.id) : Promise.resolve(),
      reloadLoans(),
      reloadBanks(),
    ]).then(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [activeCompany?.id]);

  // After a loan is paid out: the cash, the ratings, the loans and the bank's money all changed.
  const refreshAfterLoan = async () => {
    await Promise.all([
      reloadPersonal(),
      activeCompany?.id ? reloadCorporate(activeCompany.id) : Promise.resolve(),
      reloadLoans(),
      reloadBanks(),
    ]);
    onRefresh?.();
  };

  if (loading) {
    return (
      <div role="status" className="flex h-full items-center justify-center w-full min-h-[500px]">
        <div className="flex flex-col items-center gap-4 animate-pulse">
          <Landmark size={32} className="text-accent" aria-hidden />
          <div className="text-[11px] text-ink-dim uppercase tracking-widest">Loading the bank…</div>
        </div>
      </div>
    );
  }

  const selectedBank = banks.find(b => b.id === selectedBankId) || null;
  const homeBankName: string | null = banks[0]?.name ?? null;

  // Handle sub-routing
  const renderContent = () => {
    if (activeSidebarTab === 'institutions') {
      if (selectedBank) {
        return (
          <BankPortal
            bank={selectedBank}
            company={activeCompany}
            personalDossier={personalDossier}
            corporateDossier={corporateDossier}
            loadError={loadError}
            loans={loans}
            loansError={loansError}
            onBack={() => { setSelectedBankId(null); reloadLoans(); }}
            onLoanTaken={refreshAfterLoan}
          />
        );
      } else {
        return (
          <FinancialDistrict
            banks={banks}
            error={banksError}
            onRetry={reloadBanks}
            onSelectBank={setSelectedBankId}
          />
        );
      }
    }

    if (activeSidebarTab === 'profile') {
      return (
        <FinancialProfile
          company={activeCompany}
          bankName={homeBankName}
          personalDossier={personalDossier}
          corporateDossier={corporateDossier}
          loadError={loadError}
          loans={loans}
          loansError={loansError}
        />
      );
    }

    if (activeSidebarTab === 'debt') {
      return (
        <div className="pt-5 md:pt-0 md:pl-8 space-y-6 animate-slide-in">
          <div>
            <h2 className="font-serif text-2xl font-bold text-ink">Active debt schedule</h2>
            <p className="text-sm text-ink-dim mt-1">Your personal loan and the bank loans of every company you own.</p>
          </div>
          {loansError ? (
            <div role="alert" className="bg-surface border border-line rounded-card p-6 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-bad">{loansError}</span>
              <button type="button" onClick={() => reloadLoans()} className="btn-secondary text-xs px-3 py-1.5">Try again</button>
            </div>
          ) : (
            <LoanSchedule
              loans={loans}
              emptyMessage="When you or one of your companies borrows from a bank, each loan appears here with what is left to pay, the monthly payment and when it ends."
              emptyAction={banks[0] ? {
                label: 'Open a bank',
                onClick: () => { setActiveSidebarTab('institutions'); setSelectedBankId(banks[0].id); },
              } : undefined}
            />
          )}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="flex flex-col">
      {/* Optional Top Bar if needed, but since it's full screen, it's covered by sidebar layout */}
      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        
        {/* ── MASTER SIDEBAR ── */}
        <nav aria-label="Bank sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-line pb-2 md:w-[220px] md:flex-col md:border-b-0 md:border-r md:pb-0 md:pr-4">
          {myCompanies.length > 0 && (
            <div className="mb-3 hidden flex-col gap-1.5 md:flex">
              <label htmlFor="bank-company" className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Borrowing for</label>
              <select
                  id="bank-company"
                  className="terminal-input !py-2 !text-[13px]"
                  value={activeCompany?.id || ''}
                  onChange={(e) => {
                    const found = myCompanies.find(c => c.id === e.target.value);
                    if (found) setActiveCompany(found);
                  }}
                >
                  {myCompanies.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
            </div>
          )}

          {(['institutions', 'profile', 'debt'] as const).map((tab) => {
            const isActive = activeSidebarTab === tab;
            return (
              <button
                key={tab}
                onClick={() => {
                  setActiveSidebarTab(tab);
                  // Optional: if they click institutions again, reset to marketplace view
                  if (tab === 'institutions' && activeSidebarTab === 'institutions') {
                    setSelectedBankId(null);
                  }
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`whitespace-nowrap rounded-control px-3.5 py-2.5 text-left text-[13px] font-medium transition-colors
                  ${isActive
                    ? 'bg-accent/10 text-accent'
                    : 'text-ink-dim hover:bg-white/5 hover:text-ink'}`}
              >
                {tab === 'institutions' ? 'Banks' :
                 tab === 'profile' ? 'Credit profile' :
                 'Debt schedule'}
              </button>
            );
          })}
        </nav>

        {/* ── MAIN CONTENT AREA ── */}
        <div className="min-w-0 flex-1">
          {renderContent()}
        </div>

      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// INSTITUTIONS MARKETPLACE (FINANCIAL DISTRICT)
// ─────────────────────────────────────────────────────────────────────────────
function FinancialDistrict({ banks, error, onRetry, onSelectBank }: { banks: any[]; error: string | null; onRetry: () => void; onSelectBank: (id: string) => void }) {
  return (
    <div className="flex flex-col animate-slide-in w-full pb-10 pt-5 md:pt-0 md:pl-8 space-y-8">
      <div>
        <h2 className="font-serif text-2xl font-bold text-ink mb-2">Banks</h2>
        <p className="text-sm text-ink-dim">You borrow from your nation&apos;s state bank: personal loans for you, and loans for companies based in your nation.</p>
      </div>

      {error ? (
        <div role="alert" className="bg-surface border border-line rounded-card p-6 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-bad">{error}</span>
          <button type="button" onClick={onRetry} className="btn-secondary text-xs px-3 py-1.5">Try again</button>
        </div>
      ) : banks.length === 0 ? (
        <p className="bg-surface border border-line rounded-card p-6 text-sm text-ink-dim">Your nation has no bank open yet.</p>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {banks.map((bank: any) => (
            <li key={bank.id}>
              <button
                type="button"
                onClick={() => onSelectBank(bank.id)}
                className="group flex h-full w-full flex-col rounded-card border border-line bg-surface p-6 text-left transition-colors hover:border-line-strong"
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 shrink-0 rounded-control bg-raised border border-line flex items-center justify-center text-accent">
                    <Landmark size={20} aria-hidden />
                  </div>
                  <div className="font-serif font-bold text-ink text-lg leading-tight">{bank.name}</div>
                </div>
                {bank.description && <p className="text-[13px] text-ink-dim mb-4 leading-relaxed">{bank.description}</p>}
                <dl className="mb-6 flex-1 space-y-1 text-[12px]">
                  <div className="flex justify-between"><dt className="text-ink-faint">Base rate</dt><dd className="font-mono text-ink">{pct(bank.baseRate)}</dd></div>
                  <div className="flex justify-between"><dt className="text-ink-faint">Money left to lend</dt><dd className="font-mono text-ink">{billions(bank.availableLiquidity)}</dd></div>
                </dl>
                <div className="pt-4 border-t border-line flex justify-between items-center">
                  <span className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">Open the bank</span>
                  <ArrowRight size={14} className="text-ink-faint group-hover:text-ink transition-colors transform group-hover:translate-x-1" aria-hidden />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FINANCIAL PROFILE
// ─────────────────────────────────────────────────────────────────────────────
function FinancialProfile({ company, bankName, personalDossier, corporateDossier, loadError, loans, loansError }: any) {
  // Every figure here comes from the bank's dossiers, which read real rows (cash, net
  // worth, book value, company debt, loans still owed). Players read every number as
  // a fact, so a missing figure is left out with a line saying when it will appear;
  // nothing is scaled, floored or filled in.
  const companyDossier = company && corporateDossier ? corporateDossier : null;
  // Loans come from GET /banks/loans, the one source for every loan screen.
  const allLoans: BankLoan[] = loans || [];
  const personalLoans = allLoans.filter(l => l.borrower === 'personal');
  const companyLoans = company ? allLoans.filter(l => l.borrower === 'company' && l.companyId === company.id) : [];

  return (
    <div className="flex w-full animate-slide-in flex-col gap-6 pb-10 pt-5 md:pl-8 md:pt-0">
      <div>
        <h2 className="mb-1 font-serif text-2xl font-bold text-ink">Credit profile</h2>
        <p className="text-[14px] text-ink-dim">What {bankName || 'your nation\'s bank'} sees when you ask for a loan. Figures are from your accounts as they stand now.</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ProfileCard kicker="Personal" title="You" dossier={personalDossier}
          missing="Your personal credit file could not be loaded. Reopen the Banks tab to try again.">
          {personalDossier && (
            <>
              <dl>
                <Figure label="Cash in hand" value={money(personalDossier.metrics?.capacity)} />
                <Figure label="Net worth" value={money(personalDossier.metrics?.capital)} hint="Cash, company book value and shares, less what you owe." />
                {!loansError && <Figure label="Owed to the bank" value={money(owed(personalLoans))} />}
                {!loansError && <Figure label="Monthly repayments" value={money(monthly(personalLoans))} />}
                {personalDossier.personalLoanLimit !== undefined && (
                  <Figure label="Personal loan limit" value={money(personalDossier.personalLoanLimit)} hint="The most the bank will lend you personally, set by your net worth." />
                )}
              </dl>
              <LoanList loans={personalLoans} error={loansError}
                empty="No personal loan. If you borrow from the bank, the loan and what is left to repay appear here." />
            </>
          )}
        </ProfileCard>

        {!company ? (
          <section aria-label="Company credit" className="rounded-card border border-line bg-surface p-6">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Company</div>
            <p className="mt-3 text-[14px] text-ink-dim">You don&apos;t run a company yet. Once you open one, its balance sheet and bank loans appear here.</p>
          </section>
        ) : (
          <ProfileCard kicker="Company" title={company.name} dossier={companyDossier}
            missing={loadError ? `The company's credit file could not be loaded: ${loadError}` : "The company's credit file could not be loaded. Reopen the Banks tab to try again."}>
            {companyDossier && <CompanyFigures dossier={companyDossier} loans={companyLoans} loansError={loansError} />}
          </ProfileCard>
        )}
      </div>
    </div>
  );
}

function CompanyFigures({ dossier, loans, loansError }: { dossier: any; loans: BankLoan[]; loansError: string | null }) {
  const m = dossier.metrics || {};
  const assets = Number(m.totalAssets) || 0;
  const liabilities = Number(m.totalLiabilities) || 0;
  const share = assets > 0 ? Math.min(1, liabilities / assets) : null;
  return (
    <>
      <dl>
        <Figure label="Cash" value={money(m.capacity)} />
        <Figure label="Total assets" value={money(assets)} hint="Cash, cars in stock, land, owned plants and lines, shares held." />
        <Figure label="Liabilities" value={money(liabilities)} hint="Company debt plus bank loans still owed." />
        <Figure label="Book value" value={money(m.equity)} hint="Assets less liabilities." />
        {!loansError && <Figure label="Monthly repayments" value={money(monthly(loans))} />}
        {m.avgMonthlyProfit != null
          ? <Figure label="Average monthly profit" value={money(m.avgMonthlyProfit)} hint={`Over the last ${m.monthsOfHistory} closed month${m.monthsOfHistory === 1 ? '' : 's'}, before loan payments.`} />
          : <Figure label="Average monthly profit" value="—" hint="Appears once the company closes its first month." />}
        {m.maxBorrow != null && <Figure label="Most you can borrow now" value={money(m.maxBorrow)} hint={`Until debts reach ${Math.round(m.maxLeverage * 100)}% of assets. After ${m.minHistoryMonths} closed months, profit must also cover the loan payments.`} />}
      </dl>

      <div className="mt-5">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Debt to assets</span>
          {share !== null && <span className="font-mono text-[14px] font-semibold text-ink">{(share * 100).toFixed(1)}%</span>}
        </div>
        {share === null ? (
          <p className="mt-2 text-[13px] text-ink-faint">Appears once the company owns something: cash, cars, land or a plant.</p>
        ) : (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-raised" aria-hidden="true">
            <div className={`h-full rounded-full ${share >= 0.8 ? 'bg-bad' : share >= 0.5 ? 'bg-warn' : 'bg-good'}`} style={{ width: `${share * 100}%` }} />
          </div>
        )}
      </div>

      <LoanList loans={loans} error={loansError}
        empty="No bank loans. Facilities you take from a bank appear here with what is left to repay." />
    </>
  );
}

function ProfileCard({ kicker, title, dossier, missing, children }: { kicker: string; title: string; dossier: any; missing: string; children: React.ReactNode }) {
  return (
    <section aria-label={`${kicker} credit`} className="rounded-card border border-line bg-surface p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">{kicker}</div>
          <h3 className="mt-1 truncate text-[18px] font-semibold text-ink">{title}</h3>
        </div>
        {dossier?.ratingTier && (
          <div className="shrink-0 text-right">
            <div className={`font-serif text-3xl font-bold leading-none ${RATING_TONE[dossier.ratingTier] || 'text-bad'}`}>{dossier.ratingTier}</div>
            <div className="mt-1 text-[12px] text-ink-dim">Score {dossier.riskScore}/100</div>
          </div>
        )}
      </div>
      <div className="mt-4">
        {dossier ? children : <p className="text-[14px] text-ink-dim">{missing}</p>}
      </div>
      {dossier?.rating && (
        <div className="mt-6 border-t border-line pt-4">
          <CreditFactors rating={dossier.rating} />
        </div>
      )}
    </section>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-2.5 last:border-0">
      <dt>
        <div className="text-[13px] text-ink-dim">{label}</div>
        {hint && <div className="text-[12px] text-ink-faint">{hint}</div>}
      </dt>
      <dd className="font-mono text-[14px] font-semibold text-ink">{value}</dd>
    </div>
  );
}

const FACILITY_NAME: Record<string, string> = {
  personal: 'Personal loan', revolver: 'Revolving credit', term: 'Term loan', trade: 'Trade finance',
};

function LoanList({ loans, error, empty }: { loans: BankLoan[]; error: string | null; empty: string }) {
  return (
    <div className="mt-5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Bank loans</div>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-bad">{error}</p>
      ) : loans.length === 0 ? (
        <p className="mt-2 text-[13px] text-ink-faint">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {loans.map(l => {
            const defaulted = l.status === 'defaulted';
            const left = defaulted ? '' : l.monthsLeft === null ? ' · not repaid at this payment' : ` · ${l.monthsLeft} month${l.monthsLeft === 1 ? '' : 's'} left`;
            return (
              <li key={`${l.borrower}-${l.id}`} className="rounded-control border border-line bg-raised px-3.5 py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13px] font-medium text-ink">
                    {FACILITY_NAME[l.facilityType] || l.facilityType}
                    {defaulted && <span className="ml-2 text-[12px] font-semibold text-bad">Defaulted</span>}
                  </span>
                  <span className="font-mono text-[14px] font-semibold text-ink">{money(l.remaining)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-[12px] text-ink-dim">
                  <span>{defaulted ? 'No payments collected' : `${money(l.monthlyPayment)} a month${left}`}</span>
                  <span>{(l.yearlyRate * 100).toFixed(2)}% a year</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const pct = (r: number) => `${(Number(r) * 100).toFixed(2)}%`;
const billions = (v: number) => `$${(Number(v) / 1e9).toFixed(2)}B`;

function money(v: unknown): string {
  const n = Math.round(Number(v) || 0);
  return `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
}
const owed = (loans: BankLoan[]) => loans.reduce((s, l) => s + l.remaining, 0);
// A defaulted loan is still owed, but the bank no longer collects a monthly payment on it.
const monthly = (loans: BankLoan[]) => loans.filter(l => l.status !== 'defaulted').reduce((s, l) => s + l.monthlyPayment, 0);

