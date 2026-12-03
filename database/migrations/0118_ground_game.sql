-- 0118: Rallies in a district and the GROUND GAME (docs/POLITICS_FLOOR.md,
-- "Rallies and the ground game").
--
--   pol_ground_game : a party's organisation on the ground in one district, per
--                     voter group. Rallies build it; it fades every month. The
--                     election, the polls and the map read it as campaign effort
--                     for that party's candidate in that district, nothing else.
--                     It is keyed by PARTY (not candidate), so a player who takes
--                     over a computer placeholder's district keeps it.
--
-- Idempotent: safe to run on a database that already has the table.

CREATE TABLE IF NOT EXISTS pol_ground_game (
  party_id        UUID NOT NULL REFERENCES pol_parties(id) ON DELETE CASCADE,
  constituency_id UUID NOT NULL REFERENCES pol_constituencies(id) ON DELETE CASCADE,
  segment_key     VARCHAR(64) NOT NULL,
  score           NUMERIC(6,2) NOT NULL DEFAULT 0,
  updated_arc     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (party_id, constituency_id, segment_key)
);

CREATE INDEX IF NOT EXISTS pol_ground_game_constituency_idx ON pol_ground_game (constituency_id);
