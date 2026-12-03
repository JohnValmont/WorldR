'use client';
// Plan a rally: one district, one voter group, one message, one size.
// Every number on this sheet comes from the server (GET /politics/desk/rally/options
// and /preview, rally.service.ts); nothing is estimated here.
import React, { useEffect, useMemo, useState } from 'react';
import { politicsApi } from '@/lib/api';
import type { RallyDistrict, RallyOptions, RallyPreview, RallyResult, RallySizeKey } from './types';
import { Btn, Chip, Label, LockedBtn, Sheet, T, money, pct, signed, useFloor } from './kit';

const OUTCOME: Record<string, { label: string; color: string }> = {
  triumph: { label: 'Triumph', color: T.good },
  good: { label: 'Good night', color: T.good },
  flop: { label: 'Flop', color: T.accent },
  gaffe: { label: 'Gaffe', color: T.bad },
};

/** How a group takes a message (reaction -1..+1 from the server). */
function reactionWord(r: number): { text: string; color: string } {
  if (r >= 0.6) return { text: 'love it', color: T.good };
  if (r >= 0.25) return { text: 'like it', color: T.good };
  if (r > -0.1) return { text: 'shrug', color: T.dim };
  if (r > -0.4) return { text: 'dislike it', color: T.bad };
  return { text: 'hate it', color: T.bad };
}

/** The nearest seat change for your party in a district, in plain words. */
function seatLine(d: { gain: number; hold: number | null }): { text: string; close: boolean } {
  if (d.hold !== null && d.hold <= d.gain) return { text: `a seat is ${d.hold.toFixed(1)} pts from being lost`, close: d.hold < 2 };
  if (d.gain >= 100) return { text: 'you hold every seat', close: false };
  return { text: `${d.gain.toFixed(1)} pts from one more seat`, close: d.gain < 2 };
}
const nearest = (d: RallyDistrict) => (d.hold === null ? d.gain : Math.min(d.gain, d.hold));

function Radio({ checked, onSelect, children, id, label }: { checked: boolean; onSelect: () => void; children: React.ReactNode; id: string; label: string }) {
  return (
    <button type="button" role="radio" aria-checked={checked} aria-label={label} id={id} onClick={onSelect}
      className="text-left rounded-xl p-2.5 transition-colors hover:brightness-125"
      style={{ background: checked ? T.accentSoft : T.raised, border: `1px solid ${checked ? T.accent : T.line}` }}>
      {children}
    </button>
  );
}

export function RallyPlanner({ onClose, onHeld }: { onClose: () => void; onHeld: (r: RallyResult) => void }) {
  const { desk, act, busy } = useFloor();
  const segs = desk.desk.segments;
  const segShort = (k: string) => segs.find(s => s.key === k)?.short ?? k;
  const ap = desk.me?.ap.current ?? 0;

  const [opts, setOpts] = useState<RallyOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [districtId, setDistrictId] = useState('');
  const [segment, setSegment] = useState('');
  const [message, setMessage] = useState('');
  const [size, setSize] = useState<RallySizeKey>('rally');
  const [preview, setPreview] = useState<RallyPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  /** Bumped after a rally so the preview is asked again (repeats and ground changed). */
  const [heldCount, setHeldCount] = useState(0);

  const load = async () => {
    try {
      const o: RallyOptions = await politicsApi.rallyOptions();
      setOpts(o);
      return o;
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.response?.data?.message || 'Could not load the rally planner.');
      return null;
    }
  };

  // First load: your own district if you stand somewhere, else the closest seat;
  // its biggest voter group; the message that group likes best.
  useEffect(() => {
    load().then(o => {
      if (!o || !o.districts.length) return;
      const sorted = [...o.districts].sort((a, b) => nearest(a) - nearest(b));
      const d = o.districts.find(x => x.id === o.myDistrictId) ?? sorted[0];
      setDistrictId(d.id);
      const seg = Object.entries(d.groups).sort((a, b) => b[1] - a[1])[0]?.[0] ?? segs[0]?.key;
      setSegment(seg);
      const best = [...o.messages].sort((a, b) => (b.reactions[seg] ?? 0) - (a.reactions[seg] ?? 0))[0];
      if (best) setMessage(best.axis);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Preview whenever the plan changes (the server computes it from the real poll).
  useEffect(() => {
    if (!districtId || !segment || !message) return;
    let live = true;
    setPreviewing(true);
    politicsApi.rallyPreview({ districtId, segment, message, size })
      .then((p: RallyPreview) => { if (live) { setPreview(p); setError(null); } })
      .catch((e: any) => { if (live) setError(e?.response?.data?.error || e?.response?.data?.message || 'Could not preview this rally.'); })
      .finally(() => { if (live) setPreviewing(false); });
    return () => { live = false; };
  }, [districtId, segment, message, size, heldCount]);

  const districts = useMemo(() => {
    if (!opts) return [];
    return [...opts.districts].sort((a, b) =>
      (a.id === opts.myDistrictId ? -1 : b.id === opts.myDistrictId ? 1 : 0) || nearest(a) - nearest(b) || a.name.localeCompare(b.name));
  }, [opts]);
  const district = opts?.districts.find(d => d.id === districtId) ?? null;
  const sizeDef = opts?.sizes.find(s => s.key === size) ?? null;
  const msgDef = opts?.messages.find(m => m.axis === message) ?? null;

  const hold = async () => {
    if (!districtId || !segment || !message) return;
    const r: RallyResult | undefined = await act(() => politicsApi.rally({ districtId, segment, message, size }), (res: RallyResult) => res.text);
    if (r && r.outcome) {
      onHeld(r);
      await load();
      setHeldCount(n => n + 1);
    }
  };

  return (
    <Sheet title="Plan a rally" kicker="Campaign" wide onClose={onClose}>
      {!opts && !error && <p className="text-sm" style={{ color: T.dim }}>Loading districts…</p>}
      {error && <p className="text-sm mb-3" role="alert" style={{ color: T.bad }}>{error}</p>}
      {opts && (
        <div className="space-y-5">
          <p className="text-sm leading-relaxed" style={{ color: T.dim }}>
            A rally builds your party's <b style={{ color: T.text }}>ground game</b> in one district: extra campaign strength there with the group you speak to.
            It fades {pct(opts.fadeRate)} a month, so rallies close to the election count most. A little of it echoes nationwide as support.
            {opts.campaign && <span style={{ color: T.accent }}> The campaign is on: rallies count {opts.mults.campaign}×.</span>}
          </p>

          {/* 1. Where */}
          <section aria-labelledby="rally-where">
            <Label><span id="rally-where">1 · Where</span></Label>
            <select id="rally-district" aria-labelledby="rally-where" value={districtId} onChange={e => setDistrictId(e.target.value)}
              className="mt-1.5 w-full rounded-xl px-3 py-2 text-sm" style={{ background: T.raised, color: T.text, border: `1px solid ${T.lineStrong}` }}>
              {districts.map(d => {
                const s = seatLine(d);
                return (
                  <option key={d.id} value={d.id}>
                    {d.id === opts.myDistrictId ? '★ ' : ''}{d.name} · you poll {pct(d.share)} · {s.text}{d.ralliedThisMonth ? ` · rallied ${d.ralliedThisMonth}× this month` : ''}
                  </option>
                );
              })}
            </select>
            {district && (
              <div className="mt-2 rounded-xl p-3" style={{ background: T.raised, border: `1px solid ${T.line}` }}>
                <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: T.dim }}>
                  {district.region && <span>{district.region}</span>}
                  <span>· {district.seats} seats</span>
                  <span>· you are projected {district.projectedSeats}</span>
                  {district.id === opts.myDistrictId && <Chip color={T.accent}>Your district: rallies here go {opts.mults.homeDistrict}× further</Chip>}
                  {seatLine(district).close && <Chip color={T.accent}>Seat in play</Chip>}
                </div>
                <div className="mt-2 grid grid-cols-5 gap-1.5" role="list" aria-label="Who lives here and your ground game">
                  {segs.map(s => (
                    <div key={s.key} role="listitem" className="text-center">
                      <div className="text-[10px] uppercase tracking-wider" style={{ color: T.faint }}>{s.short}</div>
                      <div className="font-mono text-sm" style={{ color: T.text }}>{pct(district.groups[s.key] ?? 0)}</div>
                      <div className="text-[10px]" style={{ color: (district.ground[s.key] ?? 0) < 0 ? T.bad : T.faint }} title="Your party's ground game with this group here">
                        ground {signed(district.ground[s.key] ?? 0, 0)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 2. Who */}
          <section>
            <Label><span id="rally-who">2 · Who you speak to</span></Label>
            <div role="radiogroup" aria-labelledby="rally-who" className="mt-1.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {segs.map(s => (
                <Radio key={s.key} id={`rally-seg-${s.key}`} label={s.label} checked={segment === s.key} onSelect={() => setSegment(s.key)}>
                  <div className="text-sm font-semibold" style={{ color: T.text }}>{s.short}</div>
                  <div className="text-[11px]" style={{ color: T.faint }}>{district ? `${pct(district.groups[s.key] ?? 0)} here` : ''}</div>
                  {opts.homeGroup === s.key && <div className="text-[10px] uppercase tracking-wider" style={{ color: T.accent }}>home group</div>}
                </Radio>
              ))}
            </div>
          </section>

          {/* 3. What */}
          <section>
            <Label><span id="rally-what">3 · Your message</span></Label>
            <div role="radiogroup" aria-labelledby="rally-what" className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              {opts.messages.map(m => {
                const r = reactionWord(m.reactions[segment] ?? 0);
                return (
                  <Radio key={m.axis} id={`rally-msg-${m.axis}`} label={`${m.topic}: ${m.slogan}`} checked={message === m.axis} onSelect={() => setMessage(m.axis)}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold" style={{ color: T.text }}>“{m.slogan}”</span>
                      <span className="text-[11px] whitespace-nowrap" style={{ color: r.color }}>{segShort(segment)} {r.text}</span>
                    </div>
                    <div className="text-[11px]" style={{ color: T.faint }}>{m.topic}</div>
                  </Radio>
                );
              })}
            </div>
            {msgDef && (
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="How everyone else in the district takes it">
                {segs.filter(s => s.key !== segment).map(s => {
                  const r = reactionWord(msgDef.reactions[s.key] ?? 0);
                  return <Chip key={s.key} color={r.color}>{s.short} {r.text}</Chip>;
                })}
              </div>
            )}
          </section>

          {/* 4. How big */}
          <section>
            <Label><span id="rally-size">4 · How big</span></Label>
            <div role="radiogroup" aria-labelledby="rally-size" className="mt-1.5 grid gap-1.5 sm:grid-cols-3">
              {opts.sizes.map(s => (
                <Radio key={s.key} id={`rally-size-${s.key}`} label={s.label} checked={size === s.key} onSelect={() => setSize(s.key)}>
                  <div className="text-sm font-semibold" style={{ color: T.text }}>{s.label}</div>
                  <div className="text-[11px]" style={{ color: T.dim }}>
                    {s.ap} energy{s.funds > 0 ? ` · ${money(s.funds)} ${opts.paidBy === 'party' ? 'party funds' : 'of yours'}` : ' · free'}
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: T.faint }}>
                    {s.outcomes.length === 1 ? 'No risk' : s.outcomes.map(o => `${OUTCOME[o.key]?.label ?? o.key} ${pct(o.chance)}`).join(' · ')}
                  </div>
                </Radio>
              ))}
            </div>
          </section>

          {/* Preview */}
          <section aria-live="polite" className="rounded-xl p-3.5" style={{ background: T.surface, border: `1px solid ${T.lineStrong}`, opacity: previewing ? 0.75 : 1 }}>
            <Label color={T.accent}>What to expect</Label>
            {!preview && <p className="text-sm mt-1" style={{ color: T.dim }}>Working it out…</p>}
            {preview && (
              <div className="mt-1.5 space-y-2 text-sm" style={{ color: T.text }}>
                <div>
                  In <b>{preview.district.name}</b> your poll goes <span className="font-mono">{pct(preview.district.shareBefore, 1)} → {pct(preview.district.shareAfter, 1)}</span>
                  {preview.district.seatsAfter !== preview.district.seatsBefore
                    ? <span style={{ color: preview.district.seatsAfter > preview.district.seatsBefore ? T.good : T.bad }}> · seats {preview.district.seatsBefore} → {preview.district.seatsAfter}</span>
                    : <span style={{ color: T.dim }}> · seats stay at {preview.district.seatsBefore}</span>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {segs.map(s => {
                    const v = preview.expected.local[s.key] ?? 0;
                    if (Math.abs(v) < 0.05) return null;
                    return <Chip key={s.key} color={v > 0 ? T.good : T.bad} title="Ground game with this group in this district">{s.short} ground {signed(v, 1)}</Chip>;
                  })}
                  {preview.expected.echo !== 0 && <Chip color={T.good} title="Support with this group across the nation">{segShort(segment)} support nationwide {signed(preview.expected.echo, 1)}</Chip>}
                  {preview.expected.credibility < 0 && <Chip color={T.bad}>Gaffe risk: credibility {signed(Math.min(...preview.outcomes.map(o => o.credibility)), 0)}</Chip>}
                </div>
                <div className="text-[11px] flex flex-wrap gap-x-3 gap-y-1" style={{ color: T.faint }}>
                  {preview.bonuses.campaign && <span>Campaign ×{preview.mults.campaign}</span>}
                  {preview.bonuses.homeDistrict && <span>Your district ×{preview.mults.homeDistrict}</span>}
                  {preview.bonuses.homeGroup && <span>Your home group ×{preview.mults.homeGroup}</span>}
                  {preview.bonuses.districtRepeats > 0 && <span>You already rallied here {preview.bonuses.districtRepeats}× this month: worth less</span>}
                  {preview.bonuses.groupRepeats > 0 && <span>{segShort(segment)} heard you {preview.bonuses.groupRepeats}× this month: smaller echo</span>}
                  <span>Averaged over the night's outcomes · fades {pct(preview.fadeRate)} a month</span>
                </div>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="text-[11px] mr-auto" style={{ color: T.faint }}>You have {ap} energy</span>
            <Btn kind="quiet" onClick={onClose}>Close</Btn>
            {sizeDef && ap < sizeDef.ap
              ? <LockedBtn kind="primary" id="rally-hold" reason={`A ${sizeDef.label.toLowerCase()} needs ${sizeDef.ap} energy; you have ${ap}. Each month adds more.`}>Hold {sizeDef.label.toLowerCase()}</LockedBtn>
              : <Btn kind="primary" id="rally-hold" disabled={busy || !district || !segment || !message} onClick={hold}>
                  Hold {sizeDef?.label.toLowerCase() ?? 'rally'}{sizeDef ? ` · ${sizeDef.ap} energy` : ''}
                </Btn>}
          </div>
        </div>
      )}
    </Sheet>
  );
}
