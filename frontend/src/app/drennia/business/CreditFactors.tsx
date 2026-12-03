'use client';
/**
 * Why a borrower has the rating it has: every factor the bank scored, from the
 * server's credit rules (backend services/credit.rules.ts). Nothing is scored
 * here; the screen only shows what the server measured.
 */
import React from 'react';

export interface RatingFactor {
  key: string;
  label: string;
  value: number | null;
  detail: string;
  score: number;
  weight: number;
}
export interface CreditRating {
  tier: string;
  score: number;
  factors: RatingFactor[];
  limits: string[];
}

export const RATING_TONE: Record<string, string> = {
  AAA: 'text-good', BBB: 'text-accent', B: 'text-accent', CCC: 'text-bad', D: 'text-bad',
};

const scoreTone = (s: number) => (s >= 80 ? 'bg-good' : s >= 50 ? 'bg-accent' : 'bg-bad');

export default function CreditFactors({ rating, heading = 'Why this rating' }: { rating: CreditRating; heading?: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-faint">{heading}</div>
      <ul className="mt-2 divide-y divide-line">
        {rating.factors.map(f => (
          <li key={f.key} className="py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] text-ink">{f.label}</span>
              <span className="shrink-0 font-mono text-[12px] text-ink-dim">
                {f.score}/100 <span className="text-ink-faint">· {Math.round(f.weight * 100)}% of grade</span>
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
              <div className={`h-full rounded-full ${scoreTone(f.score)}`} style={{ width: `${f.score}%` }} />
            </div>
            <p className="mt-1 text-[12px] text-ink-dim">{f.detail}</p>
          </li>
        ))}
      </ul>
      {rating.limits.map(l => (
        <p key={l} className="mt-2 text-[12px] text-warn">{l}</p>
      ))}
    </div>
  );
}
