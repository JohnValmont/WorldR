/**
 * Rallies in a district and the ground game (docs/POLITICS_FLOOR.md, "Rallies and
 * the ground game"). Pure functions only (no database). Ratio-based (AGENTS.md).
 */
import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import {
  bestMessage, clampGround, expectedRally, fadeGround, machineRallyEffect, machineRallyPlan, messageReactions,
  messageSlogan, pickRallyOutcome, rallyOutcomeChances, rallyResult, RallyInput, rallySize, seatGaps,
} from '../src/api/services/rally.rules';
import { allocateSeatsDHondt, apportionSeats, runElection, EngineCandidate } from '../src/api/services/electionEngine';
import { projectElection } from '../src/api/services/statecraft.service';
import { supportEffort, supportTarget } from '../src/api/services/support.rules';
import { DRENNIA, NPC_MACHINE_EFFORT } from '../src/api/constants/nations';
import { Platform, SEGMENTS } from '../src/api/constants/politics';
import {
  GROUND_FADE_RATE, GROUND_MAX, GROUND_MIN, MACHINE_RALLIES_PER_MONTH, RALLY_CAMPAIGN_MULT, RALLY_DISTRICT_REPEAT_DECAY,
  RALLY_HOME_DISTRICT_MULT, RALLY_SIZES,
} from '../src/api/constants/rally';

const PLATFORMS: Record<string, Platform> = {
  labour:   { taxation: 30, labour: 90, investment: 70, trade: 50, stability: 50 },
  progress: { taxation: 85, labour: 35, investment: 75, trade: 80, stability: 60 },
  civic:    { taxation: 55, labour: 55, investment: 60, trade: 60, stability: 80 },
  indep:    { taxation: 50, labour: 50, investment: 50, trade: 50, stability: 50 },
};
const GOOD = { key: 'good' as const, weight: 1, mult: 1 };
const base: RallyInput = {
  size: 'rally', segment: 'industrial_workers', message: 'labour', platform: PLATFORMS.labour, charisma: 50,
  phase: 'governing', districtRepeats: 0, groupRepeats: 0, homeDistrict: false, homeGroup: false,
};
const target = (i: Partial<RallyInput>) => rallyResult({ ...base, ...i }, GOOD).local[(i.segment ?? base.segment) as 'industrial_workers'];

const seatsFor = apportionSeats(DRENNIA.districts.map(d => d.registeredVoters), DRENNIA.legislature.seats, 1);
const districts = DRENNIA.districts.map((d, i) => ({
  id: `d${i}`, registered_voters: d.registeredVoters, seats: seatsFor[i], segment_weights: d.segmentWeights,
}));
const effortFor = (platform: Platform) =>
  Object.fromEntries(SEGMENTS.map(s => [s.key, NPC_MACHINE_EFFORT + supportEffort(supportTarget(platform, s.key))]));
const parties = (byDistrict: Record<string, Record<string, Record<string, number>>> = {}) =>
  Object.entries(PLATFORMS).map(([id, platform]) => ({ id, platform, credibility: 50, effortBySegment: effortFor(platform), effortByDistrict: byDistrict[id] ?? {} }));

describe('Rally messages', () => {
  it('a group warms to a message the party stands close to it on, and cools to one it stands far from', () => {
    const workersOnLabour = messageReactions(PLATFORMS.labour, 'labour').industrial_workers;
    const ownersOnLabour = messageReactions(PLATFORMS.labour, 'taxation').factory_business_owners;
    assert.ok(workersOnLabour > 0.5, `workers like a pro-worker party's labour speech (${workersOnLabour})`);
    assert.ok(ownersOnLabour < 0, `owners dislike a tax-the-wealthy party's tax speech (${ownersOnLabour})`);
  });
  it('the slogan follows the side of the axis the party is on', () => {
    assert.notStrictEqual(messageSlogan(PLATFORMS.labour, 'taxation'), messageSlogan(PLATFORMS.progress, 'taxation'));
  });
  it('the best message for a group is one it reacts to at least as well as any other', () => {
    for (const seg of SEGMENTS) {
      const best = bestMessage(PLATFORMS.civic, seg.key as any);
      const r = messageReactions(PLATFORMS.civic, best)[seg.key as 'civic_professionals'];
      for (const a of ['taxation', 'labour', 'investment', 'trade', 'stability'] as const) {
        assert.ok(r >= messageReactions(PLATFORMS.civic, a)[seg.key as 'civic_professionals']);
      }
    }
  });
  it('a well-chosen message beats a poor one with the same audience', () => {
    assert.ok(target({ message: 'labour' }) / target({ message: 'trade' }) > 1.2);
  });
  it('the other groups in the district hear it too: a message one group dislikes costs ground with it', () => {
    const r = rallyResult({ ...base, segment: 'industrial_workers', message: 'taxation' }, GOOD);
    assert.ok(r.local.industrial_workers > 0);
    assert.ok(r.local.factory_business_owners < 0, 'owners take a tax-the-wealthy speech badly');
  });
});

describe('One rally', () => {
  it('campaign season, your own district and repeats scale the local gain by their constants', () => {
    assert.ok(Math.abs(target({ phase: 'campaign' }) / target({}) - RALLY_CAMPAIGN_MULT) < 1e-3);
    assert.ok(Math.abs(target({ homeDistrict: true }) / target({}) - RALLY_HOME_DISTRICT_MULT) < 1e-3);
    assert.ok(Math.abs(target({ districtRepeats: 1 }) / target({}) - RALLY_DISTRICT_REPEAT_DECAY) < 1e-2);
  });
  it('charisma makes rallies stronger', () => {
    assert.ok(target({ charisma: 100 }) / target({ charisma: 0 }) > 1.5);
  });
  it('the national echo is a small share of the local gain, and tires with repeats to the same group', () => {
    const r = rallyResult(base, GOOD);
    assert.ok(r.echo > 0 && r.echo < r.local.industrial_workers * 0.2);
    assert.ok(rallyResult({ ...base, groupRepeats: 2 }, GOOD).echo < r.echo);
  });
  it('bigger rallies give more per energy point on average, but only the bigger ones carry risk', () => {
    const perAp = RALLY_SIZES.map(s => expectedRally({ ...base, size: s.key }).local.industrial_workers / s.ap);
    for (let i = 1; i < perAp.length; i++) assert.ok(perAp[i] > perAp[i - 1], `size ${RALLY_SIZES[i].key} per energy`);
    assert.strictEqual(RALLY_SIZES[0].outcomes.length, 1, 'a town hall cannot go wrong');
    const big = rallySize('big_rally')!;
    const gaffe = big.outcomes.find(o => o.key === 'gaffe')!;
    const bad = rallyResult({ ...base, size: 'big_rally' }, gaffe);
    assert.ok(bad.local.industrial_workers < 0 && bad.credibility < 0, 'a gaffe costs ground and credibility');
  });
  it('the night is picked by its chances, deterministically from the roll', () => {
    const big = rallySize('big_rally')!;
    const chances = rallyOutcomeChances(big);
    assert.ok(Math.abs(chances.reduce((a, c) => a + c, 0) - 1) < 1e-9);
    assert.strictEqual(pickRallyOutcome(big, 0).key, big.outcomes[0].key);
    assert.strictEqual(pickRallyOutcome(big, 0.9999).key, big.outcomes[big.outcomes.length - 1].key);
    assert.strictEqual(pickRallyOutcome(big, 0.5).key, pickRallyOutcome(big, 0.5).key);
  });
});

describe('Ground game', () => {
  it('fades by GROUND_FADE_RATE a month and stays within its bounds', () => {
    assert.ok(Math.abs(fadeGround(40) / 40 - (1 - GROUND_FADE_RATE)) < 1e-3);
    assert.strictEqual(clampGround(1e6), GROUND_MAX);
    assert.strictEqual(clampGround(-1e6), GROUND_MIN);
  });
  it('a steady habit settles at a bounded level, it does not snowball', () => {
    const add = target({ phase: 'campaign' });
    let g = 0;
    for (let m = 0; m < 100; m++) g = fadeGround(clampGround(g + add));
    const expected = add * (1 - GROUND_FADE_RATE) / GROUND_FADE_RATE;
    assert.ok(g > expected * 0.9 && g < expected * 1.1, `settles at ${g} vs ${expected}`);
  });
});

describe('Seats in play', () => {
  it('a single-seat district: the leader can lose the gap, the runner-up needs it', () => {
    const g = seatGaps({ a: 0.55, b: 0.45 }, 1, 'b');
    assert.ok(g.gain > 4 && g.gain < 6, `runner-up needs about 5 points (${g.gain})`);
    assert.strictEqual(g.hold, null);
    const lead = seatGaps({ a: 0.55, b: 0.45 }, 1, 'a');
    assert.ok(lead.hold! > 4 && lead.hold! < 6);
  });
  it('moving by the gain really wins the seat, and losing the hold really loses one', () => {
    const shares = { a: 0.31, b: 0.27, c: 0.22, d: 0.20 };
    for (const pid of Object.keys(shares)) {
      const g = seatGaps(shares, 8, pid);
      const shift = (delta: number) => {
        const mine = (shares as any)[pid];
        const scale = (1 - (mine + delta)) / (1 - mine);
        return allocateSeatsDHondt(Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, k === pid ? mine + delta : v * scale])), 8)[pid];
      };
      const now = allocateSeatsDHondt(shares, 8)[pid];
      assert.ok(shift(g.gain / 100 + 0.001) > now, `${pid} wins a seat with +${g.gain}`);
      assert.strictEqual(shift(Math.max(0, g.gain / 100 - 0.002)), now, `${pid} not before`);
      if (g.hold !== null) assert.ok(shift(-g.hold / 100 - 0.001) < now, `${pid} loses a seat at -${g.hold}`);
    }
  });
});

describe('Rallies are local, and the poll counts them as the election does', () => {
  const local = rallyResult({ ...base, phase: 'campaign', platform: PLATFORMS.labour }, GOOD).local;
  const before = projectElection(parties(), districts, null, new Set(), 50);
  const after = projectElection(parties({ labour: { d6: local } }), districts, null, new Set(), 50);

  it('a rally moves its own district and no other', () => {
    assert.ok(after.districts.d6.shares.labour > before.districts.d6.shares.labour * 1.01);
    for (const d of districts) {
      if (d.id === 'd6') continue;
      assert.strictEqual(after.districts[d.id].shares.labour, before.districts[d.id].shares.labour, d.id);
    }
  });

  it('the poll adds district effort exactly where the real election would (candidate in that district)', () => {
    const cands: EngineCandidate[] = [];
    for (const d of districts) for (const [id, platform] of Object.entries(PLATFORMS)) {
      const eff = effortFor(platform);
      if (id === 'labour' && d.id === 'd6') for (const [k, v] of Object.entries(local)) eff[k] += v;
      cands.push({ candidateId: `poll_${id}_${d.id}`, partyId: id, platform, credibility: 50, isIncumbent: false, effortBySegment: eff, constituencyId: d.id, voteMultiplier: 1 });
    }
    const real = runElection({
      candidates: cands,
      constituencies: districts.map(d => ({ id: d.id, registeredVoters: d.registered_voters, conditions: null, seats: d.seats, segmentWeights: d.segment_weights })),
    });
    for (const p of real.perParty) assert.strictEqual(after.seats[p.partyId], p.seats, p.partyId);
  });
});

describe('Party machines', () => {
  const proj = projectElection(parties(), districts, null, new Set(), 50);
  const mdist = districts.map(d => ({ id: d.id, seats: d.seats, shares: proj.districts[d.id].shares, segmentWeights: d.segment_weights }));

  it('one rally each in the closest districts, deterministically', () => {
    const plan = machineRallyPlan(PLATFORMS.civic, 'civic', mdist, MACHINE_RALLIES_PER_MONTH);
    assert.strictEqual(plan.length, MACHINE_RALLIES_PER_MONTH);
    assert.strictEqual(new Set(plan.map(p => p.districtId)).size, plan.length, 'never twice in one district');
    const near = (id: string) => { const g = seatGaps(mdist.find(d => d.id === id)!.shares, mdist.find(d => d.id === id)!.seats, 'civic'); return g.hold === null ? g.gain : Math.min(g.gain, g.hold); };
    const chosen = Math.max(...plan.map(p => near(p.districtId)));
    const others = mdist.filter(d => !plan.some(p => p.districtId === d.id)).map(d => near(d.id));
    assert.ok(others.every(n => n >= chosen), 'no district left out is closer than one chosen');
    assert.deepStrictEqual(machineRallyPlan(PLATFORMS.civic, 'civic', mdist, MACHINE_RALLIES_PER_MONTH), plan);
  });

  it('when every party runs its machine, seats barely move (the same rule for all)', () => {
    const byDistrict: Record<string, Record<string, Record<string, number>>> = {};
    for (let month = 0; month < 6; month++) {
      const now = projectElection(parties(byDistrict), districts, null, new Set(), 50);
      const md = districts.map(d => ({ id: d.id, seats: d.seats, shares: now.districts[d.id].shares, segmentWeights: d.segment_weights }));
      for (const [id, platform] of Object.entries(PLATFORMS)) {
        for (const pick of machineRallyPlan(platform, id, md, MACHINE_RALLIES_PER_MONTH)) {
          const row = ((byDistrict[id] ??= {})[pick.districtId] ??= {});
          for (const [k, v] of Object.entries(machineRallyEffect(platform, pick, 'campaign'))) row[k] = clampGround((row[k] ?? 0) + v);
        }
      }
      if (month < 5) for (const p of Object.values(byDistrict)) for (const d of Object.values(p)) for (const k of Object.keys(d)) d[k] = fadeGround(d[k]);
    }
    const end = projectElection(parties(byDistrict), districts, null, new Set(), 50);
    for (const id of Object.keys(PLATFORMS)) {
      assert.ok(Math.abs((end.seats[id] ?? 0) - (proj.seats[id] ?? 0)) <= 3, `${id}: ${proj.seats[id]} -> ${end.seats[id]}`);
    }
  });
});
