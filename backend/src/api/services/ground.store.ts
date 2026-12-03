/**
 * Ground game: database helpers (docs/POLITICS_FLOOR.md, "Rallies and the
 * ground game"). Every function takes a knex connection or transaction and
 * imports only pure rules, so any politics service can use it (no cycles).
 */
import { SEGMENTS } from '../constants/politics';
import { clampGround, fadeGround } from './rally.rules';

const SEGMENT_KEYS = SEGMENTS.map(s => s.key);
const num = (v: any, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
/** Rows this close to nothing are removed when they fade. */
const GROUND_EPSILON = 0.05;

export type GroundMap = Record<string, Record<string, Record<string, number>>>; // party -> district -> group -> effort

/** partyId -> constituencyId -> voter group -> ground game, for every party of a state. */
export async function groundByParty(conn: any, stateId: string): Promise<GroundMap> {
  const rows = await conn('pol_ground_game as g')
    .join('pol_parties as p', 'p.id', 'g.party_id')
    .where('p.state_id', stateId)
    .select('g.party_id', 'g.constituency_id', 'g.segment_key', 'g.score');
  const out: GroundMap = {};
  for (const r of rows) ((out[r.party_id] ??= {})[r.constituency_id] ??= {})[r.segment_key] = num(r.score);
  return out;
}

/** Add (or subtract) ground game for a party in one district. Keys are voter groups. */
export async function addGround(trx: any, partyId: string, constituencyId: string, deltas: Record<string, number | undefined>, arc: number): Promise<void> {
  const keys = SEGMENT_KEYS.filter(k => num(deltas[k]) !== 0);
  if (!keys.length) return;
  const have = await trx('pol_ground_game').where({ party_id: partyId, constituency_id: constituencyId }).whereIn('segment_key', keys).forUpdate();
  const current = new Map<string, number>(have.map((r: any) => [r.segment_key, num(r.score)]));
  const rows = keys.map(k => ({
    party_id: partyId, constituency_id: constituencyId, segment_key: k,
    score: Number(clampGround((current.get(k) ?? 0) + num(deltas[k])).toFixed(2)), updated_arc: arc,
  }));
  await trx('pol_ground_game').insert(rows).onConflict(['party_id', 'constituency_id', 'segment_key']).merge(['score', 'updated_arc']);
}

/**
 * One month of every party's ground game in a state fading (fadeGround), in two
 * statements whatever the number of rows: one upsert, one delete of what is left.
 */
export async function fadeGroundForState(trx: any, stateId: string, arc: number): Promise<void> {
  const rows = await trx('pol_ground_game as g')
    .join('pol_parties as p', 'p.id', 'g.party_id')
    .where('p.state_id', stateId)
    .select('g.party_id', 'g.constituency_id', 'g.segment_key', 'g.score');
  if (!rows.length) return;
  const next = rows.map((r: any) => ({
    party_id: r.party_id, constituency_id: r.constituency_id, segment_key: r.segment_key,
    score: fadeGround(num(r.score)), updated_arc: arc,
  }));
  await trx('pol_ground_game').insert(next).onConflict(['party_id', 'constituency_id', 'segment_key']).merge(['score', 'updated_arc']);
  await trx('pol_ground_game')
    .whereIn('party_id', trx('pol_parties').where({ state_id: stateId }).select('id'))
    .whereBetween('score', [-GROUND_EPSILON, GROUND_EPSILON])
    .del();
}
