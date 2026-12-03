/**
 * Rallies in a district (docs/POLITICS_FLOOR.md, "Rallies and the ground game").
 *
 * A rally is held in ONE district, for ONE voter group, on ONE message, at one
 * of three sizes. Most of its effect is local: it builds the party's GROUND GAME
 * there (organisation on the ground: volunteers, local branches, people who
 * turned up). The ground game is campaign effort for that party's candidate in
 * that district only, and fades every month. A small national echo still moves
 * SUPPORT with that group, so polls and national standing move too.
 *
 * Ground game is organisation, not opinion: it is never a second "popularity".
 * Elections, polls and the map read it as campaign effort, nothing else does.
 *
 * AGENTS.md: every tunable number lives in a constants file. Change them here.
 *
 * Modelled (Dec 2026) with the real election engine on Drennia's live parties
 * and districts, 6 campaign months:
 *   - one standard rally, best district/group/message: +0.9 to +1.8 points of
 *     that district's vote, +0.08 to +0.14 points nationally (the old national
 *     rally: +0.11 nationally, nothing local). It flips a seat that is close.
 *   - machines only (every party, same rule): seats move by at most 1.
 *   - one player, 6 rallies a month: +1.6 points nationally (old rule: +2.1),
 *     concentrated where seats are close. Three players: +3.2 points, +2 seats.
 *   - one player rallying one district all campaign: +1 seat, then nothing more.
 */
import type { Axis } from './politics';

// ─── Local effect ───────────────────────────────────────────────────────────
/**
 * Ground game (campaign effort) a standard rally adds in its voter group, before
 * size, charisma, message and outcome. The party machine is 15 effort and
 * support adds about 20, so a standard rally with a good message (~10 effort)
 * is roughly +15% of that group's votes in that district.
 */
export const RALLY_LOCAL_EFFORT = 6;
/** Each further rally you hold in the SAME district in the same month is worth this share of the last. */
export const RALLY_DISTRICT_REPEAT_DECAY = 0.6;
/** Rallies count for more once the campaign has officially started. */
export const RALLY_CAMPAIGN_MULT = 1.5;
/** Rallying in the district you are standing in goes this much further. */
export const RALLY_HOME_DISTRICT_MULT = 1.25;

// ─── Message ────────────────────────────────────────────────────────────────
// A message is one policy axis, spoken from the party's own side of it. Each
// group reacts by how close the party's position is to what the group wants
// (within SPAN points = positive, further = negative), weighted by how much the
// group cares about that axis compared with its top issue. -1..+1.
export const MESSAGE_CLOSENESS_SPAN = 40;
/** The target group's reaction scales the local gain: x(1 + WEIGHT x reaction). */
export const MESSAGE_TARGET_WEIGHT = 0.6;
/**
 * The OTHER groups in the district hear the speech too: each gets this share of
 * the local gain times its own reaction. A negative reaction is a backlash.
 */
export const MESSAGE_SPILL_SHARE = 0.3;

// ─── National echo ──────────────────────────────────────────────────────────
/** Support (0-100) gained nationally with the target group per point of local ground game. */
export const RALLY_ECHO_PER_EFFORT = 0.08;
/** Each further rally you hold for the same group in the same month echoes this share of the last. */
export const RALLY_ECHO_REPEAT_DECAY = 0.75;

// ─── Sizes ──────────────────────────────────────────────────────────────────
export type RallySizeKey = 'town_hall' | 'rally' | 'big_rally';
export type RallyOutcomeKey = 'triumph' | 'good' | 'flop' | 'gaffe';
export interface RallyOutcome {
  key: RallyOutcomeKey;
  weight: number;
  /** Multiplies the local gain (negative = it went badly with the group you courted). */
  mult: number;
  /** Credibility change for the speaker. */
  credibility?: number;
}
export interface RallySize {
  key: RallySizeKey;
  label: string;
  ap: number;
  /** Money: party funds for the leader, the speaker's own money for everyone else (payMoney). */
  funds: number;
  /** Multiplies RALLY_LOCAL_EFFORT. */
  scale: number;
  outcomes: RallyOutcome[];
}
/**
 * Expected local gain per energy point (x RALLY_LOCAL_EFFORT): town hall 0.45,
 * rally 0.53, big rally 0.56. Bigger costs money and risks a flop or a gaffe.
 */
export const RALLY_SIZES: RallySize[] = [
  { key: 'town_hall', label: 'Town hall', ap: 1, funds: 0, scale: 0.45, outcomes: [
    { key: 'good', weight: 1, mult: 1 },
  ] },
  { key: 'rally', label: 'Rally', ap: 2, funds: 5_000, scale: 1.1, outcomes: [
    { key: 'good', weight: 85, mult: 1.06 },
    { key: 'flop', weight: 15, mult: 0.4 },
  ] },
  { key: 'big_rally', label: 'Big rally', ap: 3, funds: 15_000, scale: 1.8, outcomes: [
    { key: 'triumph', weight: 25, mult: 1.4 },
    { key: 'good', weight: 55, mult: 1 },
    { key: 'flop', weight: 15, mult: 0.4 },
    { key: 'gaffe', weight: 5, mult: -0.4, credibility: -3 },
  ] },
];

// ─── Ground game store ──────────────────────────────────────────────────────
/** Share of a district's ground game that dissolves each month (organisation fades faster than opinion). */
export const GROUND_FADE_RATE = 0.25;
/** Ground game per party, district and voter group stays within these. Below 0 = a local backlash. */
export const GROUND_MIN = -20;
export const GROUND_MAX = 80;

// ─── Party machine ──────────────────────────────────────────────────────────
/**
 * Every party's machine (volunteers, computer-run candidates) holds this many
 * standard rallies a month during the campaign, one each in its closest
 * districts, at no cost (half a committed player's month: players matter more). The same for every party, computer- or player-led; members' own
 * rallies come on top. Replaces the old per-candidate campaign spending, which
 * gave computer placeholders ~80 effort and players none.
 */
export const MACHINE_RALLIES_PER_MONTH = 3;
/** The machine speaks with average charisma. */
export const MACHINE_CHARISMA = 50;

// ─── Words ──────────────────────────────────────────────────────────────────
/** How a speech on each axis is billed, by the side the party stands on (<50 low, >=50 high). */
export const RALLY_MESSAGES: Record<Axis, { topic: string; low: string; high: string }> = {
  taxation:   { topic: 'Taxes',      low: 'Tax the wealthy',       high: 'Lower taxes' },
  labour:     { topic: 'Workers',    low: 'Let employers lead',    high: 'Workers first' },
  investment: { topic: 'Investment', low: 'Free markets',          high: 'The state builds' },
  trade:      { topic: 'Trade',      low: 'Protect our industry',  high: 'Open trade' },
  stability:  { topic: 'Order',      low: 'Bold reform',           high: 'Law and order' },
};

/** The line a rally leaves in the news feed and on screen. {district}, {slogan}, {group} are filled in. */
export const RALLY_OUTCOME_TEXT: Record<RallyOutcomeKey, string> = {
  triumph: 'A packed hall in {district}: the "{slogan}" speech brought the {group} to their feet.',
  good: 'A solid turnout in {district}: the {group} came to hear "{slogan}".',
  flop: 'Rows of empty chairs in {district}: few {group} turned out for "{slogan}".',
  gaffe: 'A slip of the tongue in {district} is all over the news, and the {group} are not amused.',
};
