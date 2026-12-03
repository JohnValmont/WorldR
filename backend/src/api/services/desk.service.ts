/**
 * Desk — the one read model for the politics screens (docs/POLITICS_FLOOR.md).
 *
 * GET /politics/desk = everything in the Capitol read model, plus the player's
 * monthly hand of decisions, support with each voter group, deals and favours,
 * and the last election's district results.
 * It deals the month's hand on first load (idempotent, like the lazily created
 * election cycle); it changes nothing else.
 */
import { homeGroupOf } from './character.rules';
import { db } from '../../config/database';
import { PARTY_FOUNDING_COST, SEGMENTS } from '../constants/politics';
import {
  AD_AP, AD_COST, FUNDRAISE_AP, LEADERSHIP_AP, LEADERSHIP_MIN_CLOUT, LEADERSHIP_MIN_TENURE_MONTHS, PACT_AP, PACT_CASH_PER_POINT, PACT_MAX_CASH,
  PARTY_SWITCH_COOLDOWN_MONTHS, SEGMENT_SHORT, SegmentKey,
} from '../constants/floor';
import { SITUATION_BY_KEY } from '../constants/situations';
import { localisePlaces, nationRules } from '../constants/nations';
import { safeParseJSON } from '../../utils/json';
import { getCapitol } from './capitol.service';
import {
  contestView, decreeOffices, effectiveCost, ensureHand, forecastPact, getEnergy, playerPolitics, switchCooldownLeft,
} from './floor.service';
import { noticesFor } from './notices.service';
import { raceFor } from './candidacy.service';
import { RALLY_CAMPAIGN_MULT, RALLY_SIZES } from '../constants/rally';
import { careerOf } from './agency.service';
import { ladderFor } from './worldStage.rules';
import { CareerRung } from '../constants/worldStage';
import { headOfGovernmentTitle } from '../constants/nations';
import {
  adGain, fundraiseTake, leadershipDecision, outcomeChances, renderText, SEGMENT_KEYS, supportTarget,
} from './floor.rules';
import { getSupportMap } from './support.store';
import { getGovernment, getLawsInForce, parsePlatform } from './statecraft.service';
import { worldNations } from './nations.service';
import { firstSteps } from './firstSteps.rules';
import { coalitionView } from './coalition.service';
import { DECREE_AP, DECREES } from '../constants/decrees';
import { SHOCK_MONTHS } from '../constants/floor';

/** The cheapest rally (a town hall): the least energy a rally can take. */
const RALLY_MIN_AP = Math.min(...RALLY_SIZES.map(s => s.ap));

const num = (v: any, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

export async function getDesk(userId: string | null, stateCodeOrId?: string) {
  // Independent parts load side by side: every query is a round trip to the
  // database, and in production those add up to seconds when run one by one.
  const [cap, worldRows, character] = await Promise.all([
    getCapitol(userId, stateCodeOrId) as Promise<any>,
    worldNations(db),
    userId ? db('characters').where({ user_id: userId, status: 'active' }).first() : Promise.resolve(null),
  ]);
  if (!cap) return null;
  const stateId: string = cap.state.id;
  const arc: number = cap.calendar.arc;
  const [partyRows, gov, laws, stateRow] = await Promise.all([
    db('pol_parties').where({ state_id: stateId }),
    getGovernment(db, stateId),
    getLawsInForce(db, stateId),
    db('pol_states').where({ id: stateId }).first(),
  ]);

  // ── Support with every voter group, for every party ──
  const supportMapP = getSupportMap(db, partyRows);
  const segments = SEGMENTS.map(s => ({ key: s.key, label: s.label, short: SEGMENT_SHORT[s.key as SegmentKey] ?? s.label, size: s.size }));
  const targets: Record<string, Record<string, number>> = {};
  for (const p of partyRows) {
    targets[p.id] = {};
    for (const k of SEGMENT_KEYS) targets[p.id][k] = Number(supportTarget(parsePlatform(p.platform), k).toFixed(1));
  }

  // ── Last election: district results for the replay ──
  const lastElection = async (): Promise<any> => {
    if (!gov.sittingCycleId) return null;
    const cycle = await db('pol_cycles').where({ id: gov.sittingCycleId }).first();
    const rows = await db('pol_results')
      .join('pol_candidates', 'pol_candidates.id', 'pol_results.candidate_id')
      .where('pol_results.cycle_id', gov.sittingCycleId)
      .select('pol_candidates.constituency_id', 'pol_candidates.party_id')
      .sum({ votes: 'pol_results.votes' })
      .groupBy('pol_candidates.constituency_id', 'pol_candidates.party_id');
    const votesBy: Record<string, Record<string, number>> = {};
    for (const r of rows as any[]) (votesBy[r.constituency_id] ??= {})[r.party_id] = num(r.votes);
    const prev = await db('pol_cycles').where({ state_id: stateId }).where('cycle_number', '<', cycle.cycle_number).orderBy('cycle_number', 'desc').first();
    const prevSeats: Record<string, number> = {};
    if (prev) {
      const ps = await db('pol_council_seats').where({ cycle_id: prev.id }).select('party_id').count('* as n').groupBy('party_id');
      for (const r of ps as any[]) prevSeats[r.party_id] = num(r.n);
    }
    return {
      cycleId: cycle.id,
      arc: cycle.polling_arc,
      hasResults: rows.length > 0,
      districts: cap.districts.map((d: any) => ({ id: d.id, name: d.name, region: d.region, seats: d.seats, votes: votesBy[d.id] ?? {}, won: d.sitting })),
      previousSeats: prevSeats,
    };
  };
  const [supportMap, election, handshakesIncoming] = await Promise.all([
    supportMapP,
    lastElection(),
    // Personal deals other politicians have offered you (answered in Corridors).
    character ? db('pol_handshakes').where({ state_id: stateId, to_character_id: character.id, status: 'offered' }).count('* as n').first().then((r: any) => num(r?.n)) : Promise.resolve(0),
  ]);

  const nation = nationRules(cap.state.code);
  const rules = {
    passMargin: nation.passMargin,
    partyFoundingCost: PARTY_FOUNDING_COST,
    rallyAp: RALLY_MIN_AP, adAp: AD_AP, adCost: AD_COST, fundraiseAp: FUNDRAISE_AP,
    pactAp: PACT_AP, pactMaxCash: PACT_MAX_CASH, pactCashPerPoint: PACT_CASH_PER_POINT / nation.donationMult,
    leadershipAp: LEADERSHIP_AP, leadershipMinClout: LEADERSHIP_MIN_CLOUT, switchCooldownMonths: PARTY_SWITCH_COOLDOWN_MONTHS,
  };

  const desk: any = {
    segments,
    support: supportMap,
    supportTargets: targets,
    election,
    rules,
    hand: [],
    actions: null,
    deals: null,
    handshakesIncoming,
    partyRoom: null,
    log: [],
    // The starter nations side by side; `mine` marks the one this desk is about.
    world: worldRows.map(n => ({ ...n, mine: n.polStateCode === cap.state.code })),
    // What the player's office lets them do without Parliament (null = holds no office).
    office: null,
    notices: { unread: 0, items: [] },
    ladder: null,
    career: null,
    // Coalition talks, the government's deal and its unity (docs/COALITIONS.md).
    coalition: null,
    // Your race: filing dates, where you stand and every district ranked for your party.
    race: null,
    // New-player checklist (firstSteps.rules.ts); every tick is a real record.
    firstSteps: null,
  };

  if (!character) {
    desk.coalition = await coalitionView(db, stateId, null, arc);
    return { ...cap, desk };
  }

  const me = await playerPolitics(db, stateId, character, gov);
  // Everything below reads only what is already loaded, so it runs side by side.
  const sections: Promise<unknown>[] = [];
  const section = (fn: () => Promise<void>) => { sections.push(fn()); };

  section(async () => { desk.coalition = await coalitionView(db, stateId, me, arc); });
  section(async () => { desk.notices = await noticesFor(db, character.id); });
  section(async () => { desk.race = await raceFor(db, stateRow, { id: character.id, partyId: me.party?.id ?? null }, arc); });
  // ── The career ladder: where you stand now and the highest you have climbed ──
  section(async () => {
    const career = await careerOf(db, character.id);
    const rungNow = (cap.me?.rung ?? 'citizen') as CareerRung;
    desk.career = career;
    desk.ladder = ladderFor(rungNow, (career?.peakRung ?? rungNow) as CareerRung, headOfGovernmentTitle(cap.state.code));
  });
  section(async () => { cap.me.ap = await getEnergy(db, character.id, arc); });
  // ── First steps: one round trip, each fact a real record ──
  section(async () => {
    const r: any = (await db.raw(`
      SELECT
        EXISTS (SELECT 1 FROM pol_action_log WHERE character_id = :c AND kind = 'situation') AS decision,
        EXISTS (SELECT 1 FROM pol_action_log WHERE character_id = :c AND kind IN ('rally', 'ad')) AS rally,
        EXISTS (SELECT 1 FROM pol_bill_votes WHERE character_id = :c) AS vote,
        EXISTS (SELECT 1 FROM chat_messages WHERE character_id = :c AND (channel LIKE 'nation:%' OR channel LIKE 'party:%')) AS room,
        EXISTS (SELECT 1 FROM companies WHERE owner_character_id = :c AND is_npc = FALSE AND status = 'active') AS company
    `, { c: character.id })).rows[0];
    desk.firstSteps = firstSteps({
      decision: !!r.decision, party: !!me.party, rally: !!r.rally, vote: !!r.vote, room: !!r.room, company: !!r.company,
    });
  });
  section(async () => { desk.log = await db('pol_action_log').where({ character_id: character.id }).orderBy('created_at', 'desc').limit(12).select('arc', 'kind', 'summary'); });

  // ── This month's hand ──
  section(async () => {
    const openBill = cap.bills.find((b: any) => b.status === 'proposed');
    await db.transaction(trx => ensureHand(trx, me, {
      stateId, arc, phase: cap.calendar.phase, stats: cap.stats, approval: num(cap.approval.live, 50),
      monthsToElection: cap.calendar.monthsToElection, openBillTitle: openBill?.title ?? null,
      premierName: cap.premier?.name ?? null,
      districts: cap.districts.map((d: any) => ({ id: d.id, name: d.name })),
      parties: cap.parties.map((p: any) => ({ id: p.id, name: p.name, seats: p.seats })),
    }));
    // Cards are written with Drennia's towns; other nations read their own.
    const loc = (t: string) => localisePlaces(t, cap.state.code);
    const handRows = await db('pol_situations').where({ character_id: character.id, arc }).orderBy('slot');
    desk.hand = handRows.map((r: any) => {
      const card = SITUATION_BY_KEY[r.card_key];
      if (!card) return null;
      const vars = typeof r.vars === 'string' ? safeParseJSON(r.vars) : (r.vars ?? {});
      return {
        id: r.id,
        key: card.key,
        kicker: loc(card.kicker),
        title: loc(renderText(card.title, vars)),
        body: loc(renderText(card.body, vars)),
        status: r.status,
        chosen: r.option_index,
        result: typeof r.outcome === 'string' ? safeParseJSON(r.outcome) : r.outcome,
        options: card.options.map(o => {
          const chances = outcomeChances(o);
          return {
            label: loc(renderText(o.label, vars)),
            cost: effectiveCost(me, o.cost),
            outcomes: o.outcomes.map((oc, i) => ({ chance: chances[i], tone: oc.tone, effects: oc.effects })),
          };
        }),
      };
    }).filter(Boolean);
  });

  // ── Desk actions: what each would do right now ──
  if (me.party) section(async () => {
    const counts = await db('pol_action_log').where({ character_id: character.id, arc }).select('kind', 'target').count('* as n').groupBy('kind', 'target');
    const countOf = (kind: string, target?: string) => (counts as any[])
      .filter(c => c.kind === kind && (target === undefined || c.target === target)).reduce((a, c) => a + num(c.n), 0);
    const mySupport = supportMap[me.party.id] ?? {};
    const avg = SEGMENT_KEYS.reduce((a, k) => a + num(mySupport[k], 50), 0) / SEGMENT_KEYS.length;
    const charisma = num(character.charisma);
    const fr = countOf('fundraise');
    desk.actions = {
      // The rally planner loads its districts and preview on demand (rally.service).
      rally: {
        ap: RALLY_MIN_AP,
        maxAp: Math.max(...RALLY_SIZES.map(s => s.ap)),
        homeGroup: homeGroupOf(character.background),
        heldThisMonth: countOf('rally'),
        campaign: cap.calendar.phase === 'campaign',
        campaignMult: RALLY_CAMPAIGN_MULT,
      },
      ad: { ap: AD_AP, cost: AD_COST, paidBy: me.isLeader ? 'party' : 'you', gain: Number(adGain(countOf('ad')).toFixed(1)) },
      fundraise: { ap: FUNDRAISE_AP, low: Math.round(fundraiseTake(avg, charisma, fr, 0) * nation.fundraiseMult / 100) * 100, high: Math.round(fundraiseTake(avg, charisma, fr, 1) * nation.fundraiseMult / 100) * 100 },
    };
  });

  // ── Deals: promises on bills and the favours they create ──
  if (me.party) section(async () => {
    const partyName = new Map<string, string>(partyRows.map((p: any) => [p.id, p.name]));
    const billTitleBy = new Map<string, string>(cap.bills.map((b: any) => [b.id, b.title]));
    const [pacts, favours] = await Promise.all([
      db('pol_pacts').where({ state_id: stateId })
        .where(function (this: any) { this.where({ from_party_id: me.party.id }).orWhere({ to_party_id: me.party.id }); })
        .orderBy('created_at', 'desc').limit(20),
      db('pol_favours').where({ state_id: stateId })
        .where(function (this: any) { this.where({ holder_party_id: me.party.id }).orWhere({ debtor_party_id: me.party.id }); })
        .whereIn('status', ['pending', 'open', 'called', 'kept', 'broken'])
        .orderBy('created_arc', 'desc').limit(30),
    ]);
    const seated = (gov.seatsByParty[me.party.id] || 0) > 0;
    const canDeal = me.isLeader && seated;
    const wordBrokenLeft = Math.max(0, num(me.party.word_broken_until_arc) - arc);

    // For each bill before Parliament: would each computer-run party take a deal?
    const forecasts: Record<string, Record<string, any>> = {};
    if (canDeal) {
      const openBills = await db('pol_bills').where({ state_id: stateId, status: 'proposed' });
      for (const bill of openBills) forecasts[bill.id] = {};
      await Promise.all(openBills.flatMap((bill: any) => partyRows.map(async (p: any) => {
          if (p.id === me.party.id || !gov.seatsByParty[p.id]) return;
          const live = pacts.find((x: any) => x.bill_id === bill.id && x.to_party_id === p.id && ['offered', 'accepted'].includes(x.status));
          const committed = await db('pol_pacts').where({ bill_id: bill.id, to_party_id: p.id, status: 'accepted' }).first()
            ?? await db('pol_favours').where({ called_bill_id: bill.id, debtor_party_id: p.id, status: 'called' }).first();
          const row: any = { human: !!p.leader_character_id, live: live?.status ?? null, committed: !!committed };
          if (!p.leader_character_id) {
            await Promise.all((['yea', 'nay'] as const).map(async v => {
              const d = await forecastPact(db, bill, me.party, p, v, 0, num(character.credibility), gov, laws, arc);
              row[v] = { accept: d.accept, score: Number(d.score.toFixed(3)), reason: d.reason };
            }));
          }
          forecasts[bill.id][p.id] = row;
      })));
    }

    desk.deals = {
      canDeal,
      whyNot: canDeal ? null : !me.isLeader ? 'Only a party leader can promise the party\'s favours.' : 'Your party needs seats before its favours are worth anything.',
      wordBrokenLeft,
      forecasts,
      incoming: pacts.filter((x: any) => x.to_party_id === me.party.id && x.status === 'offered').map((x: any) => ({
        id: x.id, billId: x.bill_id, billTitle: billTitleBy.get(x.bill_id) ?? 'a bill', fromPartyId: x.from_party_id,
        fromName: partyName.get(x.from_party_id), askedVote: x.asked_vote, cash: num(x.cash),
      })),
      pacts: pacts.map((x: any) => ({
        id: x.id, billId: x.bill_id, billTitle: billTitleBy.get(x.bill_id) ?? 'a bill', fromPartyId: x.from_party_id, toPartyId: x.to_party_id,
        askedVote: x.asked_vote, cash: num(x.cash), status: x.status, arc: x.created_arc, mine: x.from_party_id === me.party.id,
      })),
      favoursHeld: favours.filter((f: any) => f.holder_party_id === me.party.id).map((f: any) => ({
        id: f.id, partyId: f.debtor_party_id, status: f.status, billId: f.called_bill_id, billTitle: f.called_bill_id ? billTitleBy.get(f.called_bill_id) ?? null : null,
        vote: f.called_vote, arc: f.created_arc,
      })),
      favoursOwed: favours.filter((f: any) => f.debtor_party_id === me.party.id).map((f: any) => ({
        id: f.id, partyId: f.holder_party_id, status: f.status, billId: f.called_bill_id, billTitle: f.called_bill_id ? billTitleBy.get(f.called_bill_id) ?? null : null,
        vote: f.called_vote, arc: f.created_arc,
      })),
    };
  });

  // ── Party room ──
  section(async () => {
    if (!me.party) { desk.partyRoom = { cooldownLeft: await switchCooldownLeft(db, character.id, arc) }; return; }
    {
      const [cooldownLeft, members, seatRows, work, taken, contest] = await Promise.all([
        switchCooldownLeft(db, character.id, arc),
        db('pol_party_members')
          .join('characters', 'characters.id', 'pol_party_members.character_id')
          .where('pol_party_members.party_id', me.party.id)
          .select('characters.id', 'characters.name', 'characters.credibility', 'characters.influence', 'pol_party_members.role'),
        gov.sittingCycleId
          ? db('pol_council_seats').where({ cycle_id: gov.sittingCycleId, party_id: me.party.id }).whereNotNull('character_id').select('character_id')
          : Promise.resolve([]),
        // This month's work for the party, member by member (rallies, ads, money raised).
        db('pol_action_log').where({ party_id: me.party.id, arc }).whereIn('kind', ['rally', 'ad', 'fundraise', 'handshake', 'pact'])
          .select('character_id', 'kind', 'summary'),
        db('pol_cycles').where({ state_id: stateId, status: 'open' }).first().then(async (openCycle: any) => openCycle
          ? (await db('pol_candidates').where({ cycle_id: openCycle.id, party_id: me.party.id }).whereNotNull('character_id').select('constituency_id')).map((r: any) => r.constituency_id)
          : []),
        contestView(db, me.party.id, character.id),
      ]);
      const seatIds = new Set<string>((seatRows as any[]).map((r: any) => r.character_id));
      const leader = members.find((m: any) => m.id === me.party.leader_character_id) ?? null;
      const workOf = (id: string) => {
        const mine = work.filter((w: any) => w.character_id === id);
        const raised = mine.filter((w: any) => w.kind === 'fundraise')
          .reduce((a: number, w: any) => a + num(String(w.summary).replace(/[^0-9]/g, '')), 0);
        return {
          rallies: mine.filter((w: any) => w.kind === 'rally').length,
          ads: mine.filter((w: any) => w.kind === 'ad').length,
          fundraisers: mine.filter((w: any) => w.kind === 'fundraise').length,
          raised,
          deals: mine.filter((w: any) => w.kind === 'handshake' || w.kind === 'pact').length,
        };
      };
      // A computer-run leader falls at once to enough clout; a human leader faces a
      // contest the members decide, which needs LEADERSHIP_MIN_CLOUT to start.
      const challenge = leader
        ? { need: LEADERSHIP_MIN_CLOUT, win: num(character.influence) >= LEADERSHIP_MIN_CLOUT }
        : leadershipDecision(num(character.influence), false, 0);
      desk.partyRoom = {
        cooldownLeft,
        leaderIsHuman: !!leader,
        leaderName: leader?.name ?? null,
        canChallenge: !me.isLeader,
        challengeWaitMonths: Math.max(0, LEADERSHIP_MIN_TENURE_MONTHS - (arc - num(me.membership?.joined_arc, arc))),
        challengeNeed: challenge.need,
        challengeWouldWin: challenge.win,
        funds: num(me.party.treasury),
        members: members.map((m: any) => ({
          id: m.id, name: m.name, role: m.role, trust: num(m.credibility), clout: num(m.influence), hasSeat: seatIds.has(m.id), isMe: m.id === character.id,
          thisMonth: workOf(m.id),
        })),
        contest,
        districtsTaken: taken,
        canStand: false, // set from the race below, once every section has loaded
      };
    }
  });

  // ── Powers of office: decrees (Premier and ministers) ──
  const offices = decreeOffices(me);
  if (offices.length) section(async () => {
    const used = await db('pol_action_log').where({ character_id: character.id, arc, kind: 'decree' }).first();
    desk.office = {
      titles: offices,
      decreeAp: DECREE_AP,
      lastsMonths: nation.decreeMonths,
      usedThisMonth: used ? used.summary : null,
      decrees: DECREES.filter(d => offices.includes(d.office)).map(d => ({ key: d.key, office: d.office, title: d.title, blurb: d.blurb, stat: d.stat, support: d.support ?? {} })),
    };
  });

  await Promise.all(sections);
  if (me.party) desk.partyRoom.canStand = !!desk.race?.window.open;
  return { ...cap, desk };
}
