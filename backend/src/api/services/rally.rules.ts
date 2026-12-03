/**
 * Rallies and the ground game: PURE rules (docs/POLITICS_FLOOR.md, "Rallies and
 * the ground game"). No database access: the player action, the preview, the
 * party machine and the tests all call these unchanged. Tests: tests/rally.test.ts.
 */
import { AXES, Axis, Platform, SEGMENTS } from '../constants/politics';
import type { SegmentKey } from '../constants/floor';
import { HOME_GROUP_RALLY_MULT } from '../constants/characterCreation';
import {
  GROUND_FADE_RATE, GROUND_MAX, GROUND_MIN, MACHINE_CHARISMA, MESSAGE_CLOSENESS_SPAN, MESSAGE_SPILL_SHARE,
  MESSAGE_TARGET_WEIGHT, RALLY_CAMPAIGN_MULT, RALLY_DISTRICT_REPEAT_DECAY, RALLY_ECHO_PER_EFFORT,
  RALLY_ECHO_REPEAT_DECAY, RALLY_HOME_DISTRICT_MULT, RALLY_LOCAL_EFFORT, RALLY_MESSAGES, RALLY_SIZES,
  RallyOutcome, RallySize, RallySizeKey,
} from '../constants/rally';
import { allocateSeatsDHondt, computeFit, districtSegmentSizes } from './electionEngine';
import { charismaMult } from './support.rules';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const SEGMENT_KEYS = SEGMENTS.map(s => s.key) as SegmentKey[];

export function rallySize(key: string): RallySize | null {
  return RALLY_SIZES.find(s => s.key === key) ?? null;
}
export function isRallyMessage(axis: string): axis is Axis {
  return (AXES as string[]).includes(axis);
}

// ═══════════════════════════════ MESSAGE ═══════════════════════════════

/** The slogan a party's speech on this axis carries (its own side of the axis). */
export function messageSlogan(platform: Platform, axis: Axis): string {
  const m = RALLY_MESSAGES[axis];
  return (Number(platform[axis]) || 50) >= 50 ? m.high : m.low;
}

/**
 * How each voter group reacts to a speech on `axis` from a party with this
 * platform: -1..+1. Closeness of the party's position to the group's ideal
 * (within MESSAGE_CLOSENESS_SPAN = positive), times how much the group cares
 * about that axis compared with its top issue.
 */
export function messageReactions(platform: Platform, axis: Axis): Record<SegmentKey, number> {
  const out = {} as Record<SegmentKey, number>;
  const pos = Number(platform[axis]);
  for (const seg of SEGMENTS) {
    const top = Math.max(...Object.values(seg.priorities).map(Number)) || 1;
    const weight = (Number(seg.priorities[axis]) || 0) / top;
    const gap = Math.abs((Number.isFinite(pos) ? pos : 50) - (Number(seg.ideal[axis]) || 50));
    const closeness = clamp(1 - gap / MESSAGE_CLOSENESS_SPAN, -1, 1);
    out[seg.key as SegmentKey] = Math.round(closeness * weight * 100) / 100;
  }
  return out;
}

/** The message that lands best with one group for this party. Ties go to AXES order. */
export function bestMessage(platform: Platform, segment: SegmentKey): Axis {
  let best: Axis = AXES[0];
  let bestR = -Infinity;
  for (const a of AXES) {
    const r = messageReactions(platform, a)[segment];
    if (r > bestR) { best = a; bestR = r; }
  }
  return best;
}

// ═══════════════════════════════ ONE RALLY ═══════════════════════════════

export interface RallyInput {
  size: RallySizeKey;
  segment: SegmentKey;
  message: Axis;
  platform: Platform;
  charisma: number;
  phase: string;
  /** Rallies the speaker already held in this district this month (any group). */
  districtRepeats: number;
  /** Rallies the speaker already held for this group this month (any district). */
  groupRepeats: number;
  /** The speaker is standing in this district. */
  homeDistrict: boolean;
  /** This group is the speaker's home group (background). */
  homeGroup: boolean;
}

export interface RallyResult {
  /** Ground game change per voter group in the district. */
  local: Record<SegmentKey, number>;
  /** National support change with the target group. */
  echo: number;
  credibility: number;
}

/** Local gain in the target group before the outcome roll. */
function baseGain(i: RallyInput, size: RallySize, reaction: number): number {
  return RALLY_LOCAL_EFFORT * size.scale
    * charismaMult(i.charisma)
    * (1 + MESSAGE_TARGET_WEIGHT * reaction)
    * (i.phase === 'campaign' ? RALLY_CAMPAIGN_MULT : 1)
    * (i.homeDistrict ? RALLY_HOME_DISTRICT_MULT : 1)
    * (i.homeGroup ? HOME_GROUP_RALLY_MULT : 1)
    * Math.pow(RALLY_DISTRICT_REPEAT_DECAY, Math.max(0, i.districtRepeats));
}

/** What a rally does once the night's outcome is known. */
export function rallyResult(i: RallyInput, outcome: RallyOutcome): RallyResult {
  const size = rallySize(i.size);
  if (!size) throw new Error(`Unknown rally size ${i.size}`);
  const reactions = messageReactions(i.platform, i.message);
  const gain = baseGain(i, size, reactions[i.segment]);
  const target = gain * outcome.mult;
  const local = {} as Record<SegmentKey, number>;
  for (const k of SEGMENT_KEYS) {
    // The others hear the speech whatever the turnout of the group it was for.
    local[k] = k === i.segment ? target : gain * MESSAGE_SPILL_SHARE * reactions[k];
    local[k] = Math.round(local[k] * 100) / 100;
  }
  const echo = target * RALLY_ECHO_PER_EFFORT * Math.pow(RALLY_ECHO_REPEAT_DECAY, Math.max(0, i.groupRepeats));
  return { local, echo: Math.round(echo * 100) / 100, credibility: outcome.credibility ?? 0 };
}

/** Chance of each outcome of a size, in RALLY_SIZES order. */
export function rallyOutcomeChances(size: RallySize): number[] {
  const total = size.outcomes.reduce((a, o) => a + o.weight, 0) || 1;
  return size.outcomes.map(o => o.weight / total);
}

/** The night's outcome from a 0..1 roll. */
export function pickRallyOutcome(size: RallySize, roll: number): RallyOutcome {
  const total = size.outcomes.reduce((a, o) => a + o.weight, 0);
  let r = clamp(roll, 0, 0.999999) * total;
  for (const o of size.outcomes) {
    r -= o.weight;
    if (r < 0) return o;
  }
  return size.outcomes[size.outcomes.length - 1];
}

/** The average result over every outcome (what the preview shows). */
export function expectedRally(i: RallyInput): RallyResult {
  const size = rallySize(i.size);
  if (!size) throw new Error(`Unknown rally size ${i.size}`);
  const chances = rallyOutcomeChances(size);
  const sum: RallyResult = { local: Object.fromEntries(SEGMENT_KEYS.map(k => [k, 0])) as Record<SegmentKey, number>, echo: 0, credibility: 0 };
  size.outcomes.forEach((o, idx) => {
    const r = rallyResult(i, o);
    for (const k of SEGMENT_KEYS) sum.local[k] += r.local[k] * chances[idx];
    sum.echo += r.echo * chances[idx];
    sum.credibility += r.credibility * chances[idx];
  });
  for (const k of SEGMENT_KEYS) sum.local[k] = Math.round(sum.local[k] * 100) / 100;
  sum.echo = Math.round(sum.echo * 100) / 100;
  sum.credibility = Math.round(sum.credibility * 100) / 100;
  return sum;
}

// ═══════════════════════════════ GROUND GAME ═══════════════════════════════

export function clampGround(score: number): number {
  return clamp(Number(score) || 0, GROUND_MIN, GROUND_MAX);
}

/** One month of the ground game fading toward nothing. */
export function fadeGround(score: number): number {
  return Math.round(clampGround(score) * (1 - GROUND_FADE_RATE) * 100) / 100;
}

// ═══════════════════════════════ SEATS IN PLAY ═══════════════════════════════

/** Seats a party wins in a district if its share moves by `delta`, everyone else moving in proportion. */
function seatsAfterShift(shares: Record<string, number>, seats: number, partyId: string, delta: number): number {
  const total = Object.values(shares).reduce((a, v) => a + Math.max(0, v), 0) || 1;
  const mine = Math.max(0, shares[partyId] ?? 0) / total;
  const next = clamp(mine + delta, 0, 1);
  const othersScale = mine < 1 ? (1 - next) / (1 - mine) : 0;
  const moved: Record<string, number> = {};
  for (const [pid, v] of Object.entries(shares)) moved[pid] = pid === partyId ? next : Math.max(0, v) / total * othersScale;
  return allocateSeatsDHondt(moved, seats)[partyId] ?? 0;
}

/**
 * How close a party is to winning one more seat in a district, and to losing
 * one, in points of the district vote (D'Hondt). The points come from (or go
 * to) every other party in proportion to its share. `gain` = points needed for
 * one more seat; `hold` = points it can lose before a seat goes (null when it
 * holds none). Found by halving the interval to 0.01 points.
 */
export function seatGaps(shares: Record<string, number>, seats: number, partyId: string): { gain: number; hold: number | null } {
  const n = Math.max(1, Math.round(seats) || 1);
  const total = Object.values(shares).reduce((a, v) => a + Math.max(0, v), 0) || 1;
  const mine = Math.max(0, shares[partyId] ?? 0) / total;
  const now = seatsAfterShift(shares, n, partyId, 0);
  const search = (lo: number, hi: number, flipped: (d: number) => boolean) => {
    for (let k = 0; k < 30 && hi - lo > 0.00005; k++) {
      const mid = (lo + hi) / 2;
      if (flipped(mid)) hi = mid; else lo = mid;
    }
    return Math.round(hi * 10000) / 100;
  };
  // Holding every seat already: nothing more to win (reported as 100 points away).
  const gain = now >= n ? 100 : search(0, 1 - mine, d => seatsAfterShift(shares, n, partyId, d) > now);
  const hold = now === 0 ? null : search(0, mine, d => seatsAfterShift(shares, n, partyId, -d) < now);
  return { gain, hold };
}

// ═══════════════════════════════ PARTY MACHINE ═══════════════════════════════

export interface MachineDistrict {
  id: string;
  seats: number;
  /** Today's projected vote share per party in the district. */
  shares: Record<string, number>;
  segmentWeights?: Record<string, number>;
}
export interface MachinePick { districtId: string; segment: SegmentKey; message: Axis }

/**
 * Where a party's machine holds its rallies this month: the `count` districts
 * where a seat is closest to changing hands for it (to win or to lose), ONE
 * rally each so the machine spreads out; in each, the group with the most votes
 * in it for this party (group size x platform fit) and the message that lands
 * best with that group. Deterministic: ties go to district id order.
 */
export function machineRallyPlan(platform: Platform, partyId: string, districts: MachineDistrict[], count: number): MachinePick[] {
  return districts
    .map(d => {
      const g = seatGaps(d.shares, d.seats, partyId);
      return { d, nearest: g.hold === null ? g.gain : Math.min(g.gain, g.hold) };
    })
    .sort((a, b) => a.nearest - b.nearest || (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0))
    .slice(0, Math.max(0, count))
    .map(({ d }) => {
      const sizes = districtSegmentSizes(d.segmentWeights);
      let segment = SEGMENT_KEYS[0];
      let segScore = -Infinity;
      for (const seg of SEGMENTS) {
        const v = (sizes[seg.key] ?? 0) * computeFit(platform, seg);
        if (v > segScore) { segment = seg.key as SegmentKey; segScore = v; }
      }
      return { districtId: d.id, segment, message: bestMessage(platform, segment) };
    });
}

/** The ground game one machine rally adds (expected outcome of a standard rally). */
export function machineRallyEffect(platform: Platform, pick: MachinePick, phase: string): Record<SegmentKey, number> {
  return expectedRally({
    size: 'rally', segment: pick.segment, message: pick.message, platform, charisma: MACHINE_CHARISMA,
    phase, districtRepeats: 0, groupRepeats: 0, homeDistrict: false, homeGroup: false,
  }).local;
}
