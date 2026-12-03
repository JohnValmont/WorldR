'use client';
import React, { useState, useEffect } from 'react';
import { Landmark, ShieldCheck, TrendingUp, Wallet, Activity, ChevronLeft, Target, Building2, User, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { api } from '@/lib/api';
import LoanSchedule, { BankLoan } from './LoanSchedule';
import CreditFactors, { RATING_TONE } from './CreditFactors';

const COLORS = ['#4B6382', '#E8B84B', '#4FB286', '#8F3D3D', '#D9625A', '#868994'];

const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-US')}`;
const pctRate = (r: number) => `${(r * 100).toFixed(2)}%`;

export default function BankPortal({ bank, company, playerCash, personalDossier, corporateDossier, institutionData, loadError, loans, loansError, onBack, getRatingColor, onTakeLoan, isSubmitting: parentIsSubmitting, myCompanies, onSelectCompany }: any) {
  const [activeTab, setActiveTab] = useState<'portfolio' | 'apply' | 'debt'>('portfolio');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [selectedFacility, setSelectedFacility] = useState<string | null>(null);
  
  const [loanAmount, setLoanAmount] = useState<number>(0);
  const [loanTenor, setLoanTenor] = useState<number>(36);
  const [loanPurpose, setLoanPurpose] = useState<string>('expansion');
  const [amortizationType, setAmortizationType] = useState<string>('amortizing');
  
  const [isUnderwriting, setIsUnderwriting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [underwritingResult, setUnderwritingResult] = useState<any>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  // Hardcode base rate for now, fallback to generic if undefined
  const baseRate = institutionData?.baseLendingRate || 0.05;

  // A facility's opening amount, never above what the company can borrow now.
  const suggestedAmount = (amount: number) => {
    const max = corporateDossier?.metrics?.maxBorrow;
    return typeof max === 'number' ? Math.max(0, Math.min(amount, max)) : amount;
  };

  const handleFacilitySelect = (type: string, defaultAmount: number) => {
    setSelectedFacility(type);
    setLoanAmount(defaultAmount);
    setWizardStep(2);
  };

  // Ask the bank for its decision on these terms: the same rules takeLoan applies
  // (POST /banks/loan/:companyId/quote, read-only).
  const handleRequestQuote = async () => {
    setWizardStep(3);
    setIsUnderwriting(true);
    setUnderwritingResult(null);
    setQuoteError(null);
    try {
      const res = await api.post(`/banks/loan/${company.id}/quote`, {
        facilityType: selectedFacility,
        principalAmount: loanAmount,
        term: loanTenor,
        amortizationType,
      });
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
    try {
      const res = await api.post(`/banks/loan/${company.id}/take`, { 
        facilityType: selectedFacility, 
        principalAmount: loanAmount,
        term: loanTenor,
        amortizationType,
        purpose: loanPurpose
      });
      alert(`Loan Secured! Monthly Payment: $${res.data.monthlyPayment}`);
      onBack(); // Refresh by going back
    } catch (err: any) {
      alert(`Error: ${err.response?.data?.error || err.message}`);
      setIsSubmitting(false);
    }
  };

  const renderPortfolioSnapshot = () => {
    if (!company) {
      return (
        <div className="w-full bg-[#13161E] border border-zinc-800 rounded-lg p-10 flex flex-col items-center justify-center min-h-[300px]">
          <ShieldCheck size={48} className="text-zinc-600 mb-4" />
          <h2 className="text-xl font-serif text-zinc-100 mb-2">No Corporate Profile Found</h2>
          <p className="text-zinc-500 text-center max-w-md">You must own an active company to access the Corporate Treasury Portal.</p>
        </div>
      );
    }

    const d = corporateDossier?.metrics;
    if (!d) return <div>Loading portfolio...</div>;

    const actualCash = Math.max(0, d.capacity);
    const actualFixedAssets = Math.max(0, d.totalAssets - d.capacity);
    const totalDisplayAssets = actualCash + actualFixedAssets || 1;

    const pieData = [
      { name: 'Operating Cash', value: actualCash },
      { name: 'Fixed Assets', value: actualFixedAssets }
    ].filter(v => v.value > 0);

    return (
      <div className="w-full animate-slide-in space-y-6">
        <div className="bg-[#13161E] border border-zinc-800 rounded-lg overflow-hidden">
          <div className="border-b border-zinc-800 p-4 bg-[#1B1F29] flex items-center justify-between">
            <h3 className=" text-xs uppercase tracking-widest text-[#E8B84B]">Your Corporate Relationship</h3>
          </div>
          <div className="p-6 grid grid-cols-4 gap-6">
            <div>
              <div className="text-[10px] font-mono text-zinc-500 mb-1">TOTAL FACILITIES</div>
              <div className="text-xl font-serif font-bold text-zinc-100">${(d.totalLiabilities || 0).toLocaleString('en-US')}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono text-zinc-500 mb-1">ASSETS (COLLATERAL)</div>
              <div className="text-xl font-serif font-bold text-[#4FB286]">${(d.totalAssets || 0).toLocaleString('en-US')}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono text-zinc-500 mb-1">EQUITY (BOOK VALUE)</div>
              <div className="text-xl font-serif font-bold text-zinc-100">${(d.equity || 0).toLocaleString('en-US')}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono text-zinc-500 mb-1">AVG MONTHLY PROFIT</div>
              <div className="text-xl font-serif font-bold text-zinc-100">{d.avgMonthlyProfit != null ? money(d.avgMonthlyProfit) : '—'}</div>
              <div className="text-[11px] text-ink-faint">{d.avgMonthlyProfit != null ? `Last ${d.monthsOfHistory} closed month${d.monthsOfHistory === 1 ? '' : 's'}` : 'No month closed yet'}</div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-[#13161E] border border-zinc-800 rounded-lg p-6">
            <h4 className=" text-xs uppercase tracking-widest text-zinc-400 mb-4 border-b border-zinc-800 pb-2">Asset Diversification</h4>
            <div className="flex items-center h-40">
              <div className="w-1/2 h-full relative">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={pieData} innerRadius={40} outerRadius={60} paddingAngle={5} dataKey="value" stroke="none">
                      {pieData.map((entry, index) => <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />)}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: '#1E1B14', border: '1px solid #262B36', fontSize: '11px', color: '#ECEAE4' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-1/2 space-y-3">
                {pieData.map((entry, index) => (
                  <div key={index} className="flex justify-between items-center text-xs font-mono">
                    <span className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }}></div>
                      <span className="text-zinc-400">{entry.name}</span>
                    </span>
                    <span className="text-zinc-200">{Math.round((entry.value / totalDisplayAssets) * 100)}%</span>
                  </div>
                ))}
                <div className="pt-4 mt-4 border-t border-zinc-800 flex justify-between items-center text-xs font-mono text-zinc-500">
                  <span>Collateral Coverage (LTV):</span>
                  <span className={d.ltv > 0.8 ? 'text-[#D9625A]' : 'text-zinc-300'}>{(d.ltv * 100).toFixed(1)}%</span>
                </div>
              </div>
            </div>
          </div>
          
          <div className="bg-[#13161E] border border-zinc-800 rounded-lg p-6">
            <div className="flex items-baseline justify-between border-b border-line pb-2 mb-3">
              <h4 className="text-xs uppercase tracking-widest text-ink-dim">Your rating</h4>
              {corporateDossier?.rating && (
                <span className={`font-serif text-xl font-bold ${RATING_TONE[corporateDossier.rating.tier] || 'text-bad'}`}>
                  {corporateDossier.rating.tier} <span className="font-sans text-[12px] font-normal text-ink-dim">{corporateDossier.rating.score}/100</span>
                </span>
              )}
            </div>
            {corporateDossier?.rating
              ? <CreditFactors rating={corporateDossier.rating} heading="What the bank measured" />
              : <p className="text-sm text-ink-dim">The rating appears once the company's credit file loads.</p>}
          </div>
        </div>
      </div>
    );
  };

  const renderApplicationWizard = () => {
    return (
      <div className="w-full bg-[#13161E] border border-zinc-800 rounded-lg p-6 animate-slide-in min-h-[500px]">
        {/* WIZARD HEADER */}
        <div className="border-b border-zinc-800 pb-4 mb-6 flex justify-between items-center">
          <h3 className="font-serif text-xl text-[#ECEAE4]">Credit Application</h3>
          <div className="flex gap-4 font-mono text-xs text-zinc-500">
            <span className={wizardStep === 1 ? 'text-[#E8B84B]' : ''}>1. FACILITY</span>
            <span>&gt;</span>
            <span className={wizardStep === 2 ? 'text-[#E8B84B]' : ''}>2. TERMS</span>
            <span>&gt;</span>
            <span className={wizardStep === 3 ? 'text-[#E8B84B]' : ''}>3. UNDERWRITING</span>
          </div>
        </div>

        {/* STEP 1 */}
        {wizardStep === 1 && (
          <div className="animate-fade-in space-y-6">
            <div className="text-xs uppercase tracking-widest text-zinc-400 mb-1">Select Capital Type</div>
            {corporateDossier?.metrics?.maxBorrow != null && (
              <p className="mb-4 text-sm text-ink-dim">
                This company can borrow up to <span className="font-mono text-ink">{money(corporateDossier.metrics.maxBorrow)}</span> now, across all facilities.
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              
              <div className="bg-[#1B1F29] border border-zinc-800 p-6 rounded hover:border-[#4B6382] transition-colors cursor-pointer" onClick={() => handleFacilitySelect('revolver', suggestedAmount(2000000))}>
                <div className="flex items-center gap-3 mb-4">
                  <Activity className="text-[#4B6382]" size={20} />
                  <span className="font-bold text-sm text-[#ECEAE4]">Revolving Credit Facility</span>
                </div>
                <div className="space-y-2 mb-6">
                  <div className="flex justify-between text-xs font-mono"><span className="text-zinc-500">Rate:</span><span className="text-zinc-300">Base + 3.50%</span></div>
                </div>
                <button className="w-full py-2 bg-[#4B6382]/10 text-[#4B6382] border border-[#4B6382] rounded text-xs font-mono">SELECT</button>
              </div>

              <div className="bg-[#1B1F29] border border-zinc-800 p-6 rounded hover:border-[#E8B84B] transition-colors cursor-pointer" onClick={() => handleFacilitySelect('term', suggestedAmount(5000000))}>
                <div className="flex items-center gap-3 mb-4">
                  <Building2 className="text-[#E8B84B]" size={20} />
                  <span className="font-bold text-sm text-[#ECEAE4]">Term Loan (CapEx)</span>
                </div>
                <div className="space-y-2 mb-6">
                  <div className="flex justify-between text-xs font-mono"><span className="text-zinc-500">Rate:</span><span className="text-zinc-300">Fixed 7.25%</span></div>
                </div>
                <button className="w-full py-2 bg-[#E8B84B]/10 text-[#E8B84B] border border-[#E8B84B] rounded text-xs font-mono">SELECT</button>
              </div>

              <div className="bg-[#1B1F29] border border-zinc-800 p-6 rounded hover:border-[#4FB286] transition-colors cursor-pointer" onClick={() => handleFacilitySelect('trade', suggestedAmount(1000000))}>
                <div className="flex items-center gap-3 mb-4">
                  <Wallet className="text-[#4FB286]" size={20} />
                  <span className="font-bold text-sm text-[#ECEAE4]">Trade Finance</span>
                </div>
                <div className="space-y-2 mb-6">
                  <div className="flex justify-between text-xs font-mono"><span className="text-zinc-500">Rate:</span><span className="text-zinc-300">Base + 2.00%</span></div>
                </div>
                <button className="w-full py-2 bg-[#4FB286]/10 text-[#4FB286] border border-[#4FB286] rounded text-xs font-mono">SELECT</button>
              </div>

            </div>
          </div>
        )}

        {/* STEP 2 */}
        {wizardStep === 2 && (
          <div className="animate-fade-in space-y-8">
            <div className="bg-[#1B1F29] border border-zinc-800 rounded p-6">
              <h4 className=" text-xs uppercase tracking-widest text-zinc-400 mb-6 border-b border-zinc-800 pb-2">Desired Terms</h4>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                <div>
                  <label className="block text-[10px] font-mono text-zinc-500 mb-2">AMOUNT ($)</label>
                  <input 
                    type="text" 
                    className="w-full bg-[#0B0D12] border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 font-mono outline-none focus:border-[#E8B84B]"
                    value={loanAmount}
                    onChange={(e) => setLoanAmount(Number(e.target.value.replace(/,/g, '')))}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-zinc-500 mb-2">TENOR (MONTHS)</label>
                  <select 
                    className="w-full bg-[#0B0D12] border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 font-mono outline-none focus:border-[#E8B84B]"
                    value={loanTenor}
                    onChange={(e) => setLoanTenor(Number(e.target.value))}
                  >
                    <option value={12}>12 Months</option>
                    <option value={24}>24 Months</option>
                    <option value={36}>36 Months</option>
                    <option value={48}>48 Months</option>
                    <option value={60}>60 Months</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-zinc-500 mb-2">PURPOSE</label>
                  <select 
                    className="w-full bg-[#0B0D12] border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 font-mono outline-none focus:border-[#E8B84B]"
                    value={loanPurpose}
                    onChange={(e) => setLoanPurpose(e.target.value)}
                  >
                    <option value="expansion">Expansion</option>
                    <option value="refinance">Refinance</option>
                    <option value="working_capital">Working Capital</option>
                    <option value="equipment">Equipment Purchase</option>
                  </select>
                </div>
              </div>

              <div className="mb-6">
                <label className="block text-[10px] font-mono text-zinc-500 mb-2">AMORTIZATION SCHEDULE</label>
                <select 
                  className="w-full bg-[#0B0D12] border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 font-mono outline-none focus:border-[#E8B84B]"
                  value={amortizationType}
                  onChange={(e) => setAmortizationType(e.target.value)}
                >
                  <option value="amortizing">Standard Monthly Amortization (P+I)</option>
                  <option value="balloon">Interest Only / Balloon Payment at Maturity</option>
                </select>
              </div>

              <div className="rounded-control border border-line bg-raised p-4 flex gap-3 text-sm text-ink-dim">
                <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
                <p>
                  {amortizationType === 'balloon'
                    ? 'Balloon: you pay only interest each month and the whole amount in the last month.'
                    : 'Amortizing: each monthly payment covers interest and part of the amount, so the loan is paid off by the end.'}
                  {corporateDossier?.metrics?.maxBorrow != null && <> The most this company can borrow now is {money(corporateDossier.metrics.maxBorrow)}.</>}
                </p>
              </div>
            </div>

            <div className="flex justify-between">
              <button onClick={() => setWizardStep(1)} className="px-6 py-2 bg-[#1B1F29] border border-zinc-700 text-zinc-300 font-mono text-xs rounded hover:bg-zinc-800">BACK</button>
              <button onClick={handleRequestQuote} className="px-6 py-2 bg-[#E8B84B] text-black font-bold font-mono text-xs rounded hover:bg-[#D5AE55]">GET THE BANK'S DECISION</button>
            </div>
          </div>
        )}

        {/* STEP 3: the bank's decision (server quote) */}
        {wizardStep === 3 && (
          <div className="animate-fade-in space-y-6">
            {isUnderwriting ? (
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
                          {money(loanAmount)} at {(underwritingResult.interestRate * 100).toFixed(2)}% a year: {money(underwritingResult.monthlyPayment)} a month for {loanTenor} months.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="rounded-card border border-line bg-surface p-5">
                    <div className="flex items-baseline justify-between">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">Rating with this loan</div>
                      <div className={`font-serif text-2xl font-bold ${RATING_TONE[underwritingResult.rating.tier] || 'text-bad'}`}>
                        {underwritingResult.rating.tier} <span className="font-sans text-[12px] font-normal text-ink-dim">{underwritingResult.rating.score}/100</span>
                      </div>
                    </div>
                    <div className="mt-3"><CreditFactors rating={underwritingResult.rating} heading="What the bank measured" /></div>
                  </div>
                  <div className="rounded-card border border-line bg-surface p-5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">How the rate is set</div>
                    <dl className="mt-2 divide-y divide-line text-[13px]">
                      <div className="flex justify-between py-2"><dt className="text-ink-dim">Facility rate</dt><dd className="font-mono text-ink">{pctRate(underwritingResult.baseRate)}</dd></div>
                      {underwritingResult.adjustments.map((a: any) => (
                        <div key={a.label} className="flex justify-between py-2"><dt className="text-ink-dim">{a.label}</dt><dd className="font-mono text-ink">{a.rate >= 0 ? '+' : '−'}{pctRate(Math.abs(a.rate))}</dd></div>
                      ))}
                      <div className="flex justify-between py-2 font-semibold"><dt className="text-ink">Your rate</dt><dd className="font-mono text-ink">{pctRate(underwritingResult.interestRate)}</dd></div>
                    </dl>
                    <p className="mt-3 text-[12px] text-ink-faint">The most this company can borrow now is {money(underwritingResult.maxPrincipal)}.</p>
                  </div>
                </div>
              </>
            )}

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

  return (
    <div className="flex flex-col h-full animate-slide-in p-6 md:p-8 max-w-6xl mx-auto w-full">
      {/* Top Navigation Bar */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between border-b border-zinc-800 pb-6 mb-6">
        <div className="flex items-center min-w-0">
          <button type="button" onClick={onBack} aria-label="Back to banking institutions" className="mr-4 p-2 hover:bg-zinc-800 rounded transition-colors text-zinc-400 hover:text-zinc-100 flex items-center justify-center border border-zinc-700">
            <ChevronLeft size={16} />
          </button>
          <div className="w-10 h-10 rounded border border-zinc-800 flex items-center justify-center mr-4 bg-[#0B0D12]" style={{ color: bank.color }}>
            <Landmark size={20} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h2 className="font-serif text-2xl font-bold text-zinc-100 m-0 leading-tight tracking-wide uppercase">
                {bank.name}
              </h2>
              <span className="bg-info/10 text-info border border-info/30 px-2 py-0.5 rounded text-[10px] font-mono tracking-widest font-bold">GOVERNMENT-OWNED</span>
              <span className="bg-zinc-800 text-zinc-300 border border-zinc-700 px-2 py-0.5 rounded text-[10px] font-mono tracking-widest">RATING: {corporateDossier?.ratingTier || 'N/A'}</span>
            </div>
            
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 mt-2">
              <div className="text-[11px] uppercase tracking-[0.1em] text-zinc-500">
                Base Rate: <span className="text-zinc-200">{(baseRate * 100).toFixed(1)}%</span>
              </div>
              <div className="text-[11px] uppercase tracking-[0.1em] text-zinc-500">
                Liquidity Pool: <span className="text-zinc-200">${((institutionData?.availableLiquidity || 0)/1000000000).toFixed(2)}B</span>
              </div>
            </div>
          </div>
        </div>
        
          <div className="flex bg-[#13161E] p-1 rounded-md border border-zinc-800 mt-4 lg:mt-0">
            <button onClick={() => setActiveTab('portfolio')} className={`px-4 py-1.5 text-[11px] tracking-widest uppercase rounded transition-colors ${activeTab === 'portfolio' ? 'bg-[#262B36] text-zinc-100 shadow' : 'text-zinc-500 hover:text-zinc-300'}`}>PORTFOLIO</button>
            <button onClick={() => setActiveTab('apply')} className={`px-4 py-1.5 text-[11px] tracking-widest uppercase rounded transition-colors ${activeTab === 'apply' ? 'bg-[#262B36] text-[#E8B84B] shadow' : 'text-zinc-500 hover:text-zinc-300'}`}>APPLY FOR CREDIT</button>
            <button onClick={() => setActiveTab('debt')} className={`px-4 py-1.5 text-[11px] tracking-widest uppercase rounded transition-colors ${activeTab === 'debt' ? 'bg-[#262B36] text-zinc-100 shadow' : 'text-zinc-500 hover:text-zinc-300'}`}>ACTIVE DEBT</button>
          </div>
        </div>

        {/* Liquidity Pool Gauge */}
        <div className="bg-[#13161E] border border-zinc-800 p-3 rounded flex items-center gap-4 mb-6" title={`National Liquidity Pool: $${((institutionData?.availableLiquidity || 0)/1000000000).toFixed(2)}B remaining. High demand increases rates.`}>
          <div className="text-[10px] font-mono text-zinc-500 whitespace-nowrap">LIQUIDITY POOL</div>
          <div className="flex-1 h-2 bg-zinc-800 rounded-full overflow-hidden">
            <div 
              className={`h-full ${((institutionData?.availableLiquidity || 0)/(institutionData?.totalAssets || 1)) < 0.3 ? 'bg-[#D9625A]' : 'bg-[#4FB286]'}`}
              style={{ width: `${((institutionData?.availableLiquidity || 0)/(institutionData?.totalAssets || 1)) * 100}%` }}
            />
          </div>
          <div className="text-[10px] font-mono font-bold text-zinc-300">{(((institutionData?.availableLiquidity || 0)/(institutionData?.totalAssets || 1)) * 100).toFixed(1)}% AVAILABLE</div>
        </div>
      <div className="flex-1 overflow-y-auto pb-10">
        {activeTab === 'portfolio' && renderPortfolioSnapshot()}
        {activeTab === 'apply' && renderApplicationWizard()}
        {activeTab === 'debt' && renderDebtSchedule()}
      </div>

      {/* Audit Trail Footer */}
      <div className="text-center mt-auto pt-6 border-t border-zinc-800/50">
        <div className="text-[10px] text-zinc-600 tracking-widest uppercase flex items-center justify-center gap-2">
          <ShieldCheck size={10} />
          <span>Last reviewed by Drennia Financial Authority • LIVE SYSTEM</span>
        </div>
      </div>
    </div>
  );
}
