-- One state bank per starter nation (constants/banking.ts NATION_BANKS).
-- Until now every player borrowed from the State Bank of Drennia, whatever their
-- nation, and all three nations shared its money. Each bank starts with the same
-- money and rules as Drennia's (0075), so the nations stay balanced.
-- Idempotent: adds only what is missing.

ALTER TABLE banking_institutions ADD COLUMN IF NOT EXISTS country_id VARCHAR(50);

UPDATE banking_institutions SET country_id = 'drennia'
WHERE id = 'drennia-national' AND country_id IS NULL;

INSERT INTO banking_institutions (id, name, country_id, base_treasury_injection, total_deposits, reserve_requirement_ratio, base_lending_rate)
VALUES
  ('westmark-national', 'Free Ports Bank of Westmark', 'westmark', 500000000000, 0, 0.1000, 0.0500),
  ('eryndor-national',  'Royal Bank of Eryndor',       'eryndor',  500000000000, 0, 0.1000, 0.0500)
ON CONFLICT (id) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS ux_banking_institutions_country
  ON banking_institutions (country_id) WHERE country_id IS NOT NULL;

-- Loans already made move to the bank of the borrower's nation (a company: the
-- nation it is in; a person: their motherland), so each bank's money counts only
-- its own nation's loans. Rates, balances and schedules are unchanged.
UPDATE banking_active_loans AS l
SET bank_id = b.id
FROM companies AS c, banking_institutions AS b
WHERE l.borrower_type = 'company'
  AND c.id::text = l.borrower_id
  AND b.country_id = c.country_id
  AND l.bank_id IS DISTINCT FROM b.id;

UPDATE character_debt_facilities AS f
SET bank_id = b.id
FROM characters AS ch, banking_institutions AS b
WHERE ch.id = f.character_id
  AND b.country_id = ch.motherland_country_id
  AND f.bank_id IS DISTINCT FROM b.id;
