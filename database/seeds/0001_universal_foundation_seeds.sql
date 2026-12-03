-- WORLDr Database Seeds: Universal Online World Foundation

-- 1. WORLD INSTANCES
INSERT INTO world_instances (id, name, status)
VALUES ('pre-alpha-world-1', 'WORLDr Pre-Alpha World', 'active')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

-- 2. WORLD CLOCK
-- A new world starts at one game month = 8 real hours on both clocks (owner
-- decision 2026-11-18; migration 0102 moves existing worlds). A live clock is
-- never touched: ON CONFLICT DO NOTHING.
-- Business starts at Year 1, politics at Year 0 (arc 0), both months starting now.
-- The politics timing columns are set here too: seeds run after migrations, so on a
-- fresh database 0073's backfill finds no row and would leave a 1-day first month.
INSERT INTO world_clock (
    world_instance_id, current_year, current_month, current_day,
    real_seconds_per_month, pol_real_seconds_per_month, month_started_at, next_arc_close_at, status,
    pol_current_year, pol_current_month, pol_month_started_at, pol_next_arc_close_at
)
VALUES (
    'pre-alpha-world-1', 1, 1, 1,
    28800, 28800, NOW(), NOW() + INTERVAL '8 hours', 'active',
    0, 1, NOW(), NOW() + INTERVAL '8 hours'
)
ON CONFLICT (world_instance_id) DO NOTHING;

-- 3. CURRENCIES
INSERT INTO currencies (id, name, symbol, locale, decimal_places)
VALUES ('dollar', 'Dollar', '$', 'en-US', 0)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, symbol = EXCLUDED.symbol;

-- 4. COUNTRIES
INSERT INTO countries (id, world_instance_id, name, currency_id, status)
VALUES ('drennia', 'pre-alpha-world-1', 'Drennia', 'dollar', 'active')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

-- 5. STATES
INSERT INTO states (id, country_id, name, status) VALUES 
('drennia-drennport', 'drennia', 'Drennport State', 'active'),
('drennia-westport', 'drennia', 'Westport State', 'active'),
('drennia-ironvale', 'drennia', 'Ironvale State', 'active'),
('drennia-greenmere', 'drennia', 'Greenmere State', 'active')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

-- 6. INDUSTRIES
-- Open sectors match OPEN_INDUSTRIES (backend constants/companyAssets.ts). 'finance' is the
-- Capital Partners firm: without this row a fresh world could not open one (foreign key error).
INSERT INTO industries (id, name, status, is_playable) VALUES
('shipping-logistics', 'Shipping & Logistics', 'active', false),
('manufacturing', 'Manufacturing', 'active', true),
('finance', 'Finance & Services', 'active', true)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_playable = EXCLUDED.is_playable;

-- 7. LEGAL STRUCTURES
-- sole-trader / private-company / public-corporation are the playable tiers (see migration 0031)
-- Fees, permissions and descriptions live HERE, not only in migration 0031: on a fresh
-- install migrations run before seeds, so 0031's UPDATEs found no rows and every
-- structure kept filing fee 0, no compliance cost and can_sell_equity = false
-- (private share sales were refused for every company, live included).
INSERT INTO legal_structures (id, name, status, is_available, filing_fee, monthly_compliance_cost, max_shareholders, can_sell_equity, can_list_publicly, min_company_value, description) VALUES
('sole-trader', 'Sole Trader', 'active', true, 500, 50, 1, false, false, 0, 'One owner. Cheapest to run. No outside investors — all profit and risk are yours.'),
('private-company', 'Private Company', 'active', true, 5000, 300, 10, true, false, 0, 'Up to 10 shareholders. Raise capital through private share placements.'),
('corporation', 'Corporation', 'active', false, 0, 0, NULL, false, false, 0, NULL),
('public-corporation', 'Public Corporation', 'active', true, 50000, 2000, NULL, true, true, 250000, 'Listed on the national exchange. Unlimited shareholders. Requires $250,000 company value to IPO.'),
('holding-company', 'Holding Company', 'active', false, 0, 0, NULL, false, false, 0, NULL)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_available = EXCLUDED.is_available,
  filing_fee = EXCLUDED.filing_fee, monthly_compliance_cost = EXCLUDED.monthly_compliance_cost,
  max_shareholders = EXCLUDED.max_shareholders, can_sell_equity = EXCLUDED.can_sell_equity,
  can_list_publicly = EXCLUDED.can_list_publicly, min_company_value = EXCLUDED.min_company_value,
  description = EXCLUDED.description;
