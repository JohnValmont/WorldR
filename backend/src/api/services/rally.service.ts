/**
 * Rallies in a district: database work (docs/POLITICS_FLOOR.md, "Rallies and the
 * ground game"). The numbers are pure rules in rally.rules.ts; this file reads
 * the player's situation, pays, rolls the night and writes the ground game.
 *
 * Must NOT import politics.service (it imports floor.service and this file's rules).
 */
import { AppError } from '../../utils/errors';
import { safeParseJSON } from '../../utils/json';
import { AXES, Axis, SEGMENTS } from '../constants/politics';
import { SEGMENT_SHORT, SUPPORT_EFFORT_PER_POINT, SegmentKey } from '../constants/floor';
import { getNationForPolState } from '../constants/nations';
import { GROUND_FADE_RATE, RALLY_CAMPAIGN_MULT, RALLY_HOME_DISTRICT_MULT, RALLY_MESSAGES, RALLY_OUTCOME_TEXT, RALLY_SIZES, RallySize } from '../constants/rally';
import { HOME_GROUP_RALLY_MULT } from '../constants/characterCreation';

/** The multipliers screens name ("Campaign x1.5"), from the constants, never written in the client. */
const RALLY_MULTS = { campaign: RALLY_CAMPAIGN_MULT, homeDistrict: RALLY_HOME_DISTRICT_MULT, homeGroup: HOME_GROUP_RALLY_MULT };
import { districtSegmentSizes } from './electionEngine';
import { readNationalStatsFromRow } from './nationalEconomy.service';
import { homeGroupOf } from './character.rules';
import {
  expectedRally, isRallyMessage, messageReactions, messageSlogan, pickRallyOutcome, rallyOutcomeChances, rallyResult,
  RallyInput, rallySize, seatGaps,
} from './rally.rules';
import { addGround, groundByParty } from './ground.store';
import { addSupport } from './support.store';
import { logAction, payMoney, PlayerPolitics, spendEnergy } from './floor.service';
import { getGovernment, liveApproval, parsePlatform, PartyForPoll, pollParties, projectElection, seededUnit } from './statecraft.service';

const num = (v: any, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const SEGMENT_KEYS = SEGMENTS.map(s => s.key) as SegmentKey[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;

export interface RallyRequest { districtId: string; segment: SegmentKey; message: Axis; size: RallySize }

/** Check a rally request from a client (body or query). Never trusts a number from it. */
export function parseRallyRequest(src: any): RallyRequest {
  const districtId = String(src?.districtId ?? '');
  if (!UUID.test(districtId)) throw new AppError('Choose a district.', 400, 'BAD_REQUEST');
  const segment = String(src?.segment ?? '');
  if (!SEGMENT_KEYS.includes(segment as SegmentKey)) throw new AppError('Unknown voter group.', 400, 'BAD_REQUEST');
  const message = String(src?.message ?? '');
  if (!isRallyMessage(message)) throw new AppError('Unknown message.', 400, 'BAD_REQUEST');
  const size = rallySize(String(src?.size ?? ''));
  if (!size) throw new AppError('Unknown rally size.', 400, 'BAD_REQUEST');
  return { districtId, segment: segment as SegmentKey, message, size };
}

function needParty(me: PlayerPolitics): asserts me is PlayerPolitics & { party: any } {
  if (!me.party) throw new AppError('Join or found a party first.', 403, 'FORBIDDEN');
}

/** This month's rallies by the speaker: `<districtId>:<segment>` targets in pol_action_log. */
async function myRallyTargets(conn: any, characterId: string, arc: number): Promise<string[]> {
  const rows = await conn('pol_action_log').where({ character_id: characterId, arc, kind: 'rally' }).select('target');
  return rows.map((r: any) => String(r.target ?? ''));
}

/** The district the speaker is standing in for the open election, if any. */
async function myDistrictId(conn: any, stateId: string, characterId: string): Promise<string | null> {
  const row = await conn('pol_candidates as c').join('pol_cycles as y', 'y.id', 'c.cycle_id')
    .where({ 'y.state_id': stateId, 'y.status': 'open', 'c.character_id': characterId }).select('c.constituency_id').first();
  return row?.constituency_id ?? null;
}

function inputFor(me: PlayerPolitics & { party: any }, req: RallyRequest, phase: string, targets: string[], homeDistrictId: string | null): RallyInput {
  return {
    size: req.size.key, segment: req.segment, message: req.message,
    platform: parsePlatform(me.party.platform), charisma: num(me.character.charisma), phase,
    districtRepeats: targets.filter(t => t.startsWith(`${req.districtId}:`)).length,
    groupRepeats: targets.filter(t => t.endsWith(`:${req.segment}`)).length,
    homeDistrict: homeDistrictId === req.districtId,
    homeGroup: homeGroupOf(me.character.background) === req.segment,
  };
}

async function districtOf(conn: any, stateId: string, districtId: string): Promise<any> {
  const d = await conn('pol_constituencies').where({ id: districtId, state_id: stateId, is_active: true }).first();
  if (!d) throw new AppError('That district is not in your nation.', 404, 'NOT_FOUND');
  return d;
}

const weightsOf = (d: any) => (typeof d.segment_weights === 'string' ? safeParseJSON(d.segment_weights) : (d.segment_weights ?? {})) || {};

/** POST /politics/desk/rally: hold a rally. Pays, rolls the night, builds the ground game, echoes support. */
export async function holdRally(trx: any, stateId: string, me: PlayerPolitics, req: RallyRequest, phase: string, arc: number) {
  needParty(me);
  const [district, targets, homeDistrictId] = await Promise.all([
    districtOf(trx, stateId, req.districtId),
    myRallyTargets(trx, me.character.id, arc),
    myDistrictId(trx, stateId, me.character.id),
  ]);
  await spendEnergy(trx, me.character.id, req.size.ap, arc);
  if (req.size.funds > 0) await payMoney(trx, me, { funds: req.size.funds });

  const input = inputFor(me, req, phase, targets, homeDistrictId);
  const outcome = pickRallyOutcome(req.size, seededUnit(`${me.character.id}|${arc}|rally|${targets.length}`));
  const result = rallyResult(input, outcome);

  await addGround(trx, me.party.id, district.id, result.local, arc);
  if (result.echo !== 0) await addSupport(trx, me.party.id, { [req.segment]: result.echo }, arc);
  if (result.credibility !== 0) {
    await trx('characters').where({ id: me.character.id })
      .update({ credibility: trx.raw('GREATEST(0, LEAST(100, credibility + ?))', [result.credibility]) });
  }

  const slogan = messageSlogan(input.platform, req.message);
  const group = SEGMENTS.find(s => s.key === req.segment)?.label ?? req.segment;
  const text = RALLY_OUTCOME_TEXT[outcome.key].replace('{district}', district.name).replace('{slogan}', slogan).replace('{group}', group);
  const local = result.local[req.segment];
  await logAction(trx, stateId, me, arc, 'rally', `${district.id}:${req.segment}`,
    `${req.size.label} in ${district.name} (${SEGMENT_SHORT[req.segment]}, "${slogan}"): ${outcome.key}, ground ${local >= 0 ? '+' : ''}${local.toFixed(1)}`);
  return {
    outcome: outcome.key, text, slogan,
    tone: outcome.key === 'gaffe' ? 'bad' : outcome.key === 'flop' ? 'mixed' : 'good',
    district: { id: district.id, name: district.name },
    segment: req.segment, size: req.size.key,
    local: result.local, echo: result.echo, credibility: result.credibility,
  };
}

/** Effort added to one party's poll row: ground game in one district, support echo everywhere. */
function withRally(polled: PartyForPoll[], partyId: string, districtId: string, local: Record<string, number>, segment: string, echo: number): PartyForPoll[] {
  return polled.map(p => {
    if (p.id !== partyId) return p;
    const here = { ...(p.effortByDistrict?.[districtId] ?? {}) };
    for (const [k, v] of Object.entries(local)) here[k] = (here[k] ?? 0) + v;
    const everywhere = { ...(p.effortBySegment ?? {}) };
    everywhere[segment] = (everywhere[segment] ?? 0) + SUPPORT_EFFORT_PER_POINT * echo;
    return { ...p, effortBySegment: everywhere, effortByDistrict: { ...(p.effortByDistrict ?? {}), [districtId]: here } };
  });
}

/**
 * GET /politics/desk/rally/preview: what a rally would do, before you hold it.
 * The expected result (average over the night's outcomes) and the district's
 * poll before and after, from the same projection as the polls and the map.
 * Read-only.
 */
export async function previewRally(conn: any, stateId: string, me: PlayerPolitics, req: RallyRequest, phase: string, arc: number) {
  needParty(me);
  const [district, targets, homeDistrictId, state, parties, gov, ground] = await Promise.all([
    districtOf(conn, stateId, req.districtId),
    myRallyTargets(conn, me.character.id, arc),
    myDistrictId(conn, stateId, me.character.id),
    conn('pol_states').where({ id: stateId }).first(),
    conn('pol_parties').where({ state_id: stateId }),
    getGovernment(conn, stateId),
    groundByParty(conn, stateId),
  ]);
  const input = inputFor(me, req, phase, targets, homeDistrictId);
  const expected = expectedRally(input);
  const [polled, approval] = await Promise.all([pollParties(conn, stateId, parties), liveApproval(conn, state)]);
  const stats = readNationalStatsFromRow(state);
  const govSet = new Set<string>(gov.memberPartyIds);
  const before = projectElection(polled, [district], stats, govSet, approval.approval).districts[district.id];
  const after = projectElection(withRally(polled, me.party.id, district.id, expected.local, req.segment, expected.echo), [district], stats, govSet, approval.approval).districts[district.id];
  const gaps = seatGaps(before?.shares ?? {}, num(district.seats, 1), me.party.id);
  const chances = rallyOutcomeChances(req.size);
  return {
    size: { key: req.size.key, ap: req.size.ap, funds: req.size.funds, paidBy: me.isLeader ? 'party' : 'you' },
    outcomes: req.size.outcomes.map((o, i) => ({ key: o.key, chance: round(chances[i], 3), mult: o.mult, credibility: o.credibility ?? 0 })),
    slogan: messageSlogan(input.platform, req.message),
    reactions: messageReactions(input.platform, req.message),
    expected,
    bonuses: { campaign: phase === 'campaign', homeDistrict: input.homeDistrict, homeGroup: input.homeGroup, districtRepeats: input.districtRepeats, groupRepeats: input.groupRepeats },
    district: {
      id: district.id, name: district.name, seats: num(district.seats, 1),
      shareBefore: round(before?.shares[me.party.id] ?? 0, 4), shareAfter: round(after?.shares[me.party.id] ?? 0, 4),
      seatsBefore: before?.seats[me.party.id] ?? 0, seatsAfter: after?.seats[me.party.id] ?? 0,
      gain: gaps.gain, hold: gaps.hold,
      groundNow: Object.fromEntries(SEGMENT_KEYS.map(k => [k, round(ground[me.party.id]?.[district.id]?.[k] ?? 0, 1)])),
    },
    fadeRate: GROUND_FADE_RATE,
    mults: RALLY_MULTS,
  };
}

/**
 * GET /politics/desk/rally/options: everything the rally planner needs once it
 * opens: sizes, your party's messages and how each group takes them, and every
 * district with your party's poll there, how close a seat is, its voter mix and
 * your ground game. Read-only; loaded when the planner opens, not with the desk.
 */
export async function rallyOptions(conn: any, stateId: string, me: PlayerPolitics, phase: string, arc: number) {
  needParty(me);
  const [state, districts, parties, gov, ground, targets, homeDistrictId] = await Promise.all([
    conn('pol_states').where({ id: stateId }).first(),
    conn('pol_constituencies').where({ state_id: stateId, is_active: true }).orderBy('name'),
    conn('pol_parties').where({ state_id: stateId }),
    getGovernment(conn, stateId),
    groundByParty(conn, stateId),
    myRallyTargets(conn, me.character.id, arc),
    myDistrictId(conn, stateId, me.character.id),
  ]);
  const [polled, approval] = await Promise.all([pollParties(conn, stateId, parties), liveApproval(conn, state)]);
  const proj = districts.length
    ? projectElection(polled, districts, readNationalStatsFromRow(state), new Set<string>(gov.memberPartyIds), approval.approval)
    : { districts: {} as Record<string, { shares: Record<string, number>; seats: Record<string, number> }> };
  const platform = parsePlatform(me.party.platform);
  const regionName = new Map<string, string>((getNationForPolState(state?.code)?.regions ?? []).map(r => [r.code, r.name]));
  const mine = ground[me.party.id] ?? {};
  return {
    phase, campaign: phase === 'campaign', fadeRate: GROUND_FADE_RATE, mults: RALLY_MULTS,
    homeGroup: homeGroupOf(me.character.background), myDistrictId: homeDistrictId,
    paidBy: me.isLeader ? 'party' : 'you',
    sizes: RALLY_SIZES.map(s => {
      const chances = rallyOutcomeChances(s);
      return { key: s.key, label: s.label, ap: s.ap, funds: s.funds, outcomes: s.outcomes.map((o, i) => ({ key: o.key, chance: round(chances[i], 3) })) };
    }),
    messages: AXES.map(a => ({ axis: a, topic: RALLY_MESSAGES[a].topic, slogan: messageSlogan(platform, a), reactions: messageReactions(platform, a) })),
    districts: districts.map((d: any) => {
      const p = proj.districts[d.id];
      const gaps = seatGaps(p?.shares ?? {}, num(d.seats, 1), me.party.id);
      return {
        id: d.id, name: d.name, region: d.region ? regionName.get(d.region) ?? d.region : null, seats: num(d.seats, 1),
        share: round(p?.shares[me.party.id] ?? 0, 4), projectedSeats: p?.seats[me.party.id] ?? 0,
        gain: gaps.gain, hold: gaps.hold,
        groups: districtSegmentSizes(weightsOf(d)),
        ground: Object.fromEntries(SEGMENT_KEYS.map(k => [k, round(mine[d.id]?.[k] ?? 0, 1)])),
        ralliedThisMonth: targets.filter(t => t.startsWith(`${d.id}:`)).length,
      };
    }),
  };
}
