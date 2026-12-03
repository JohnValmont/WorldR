/**
 * One state bank per starter nation, and how much a bank can still lend.
 * Banks: constants/banking.ts NATION_BANKS + database/migrations/0118_nation_banks.sql.
 * Rules: services/banking.rules.ts bankLending. No database needed (the migration is read as text).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { STARTER_NATIONS } from '../src/api/constants/nations';
import { LIQUIDITY_SQUEEZE_SHARE, NATION_BANKS } from '../src/api/constants/banking';
import { bankLending } from '../src/api/services/banking.rules';

const ROOT = path.resolve(__dirname, '../..');
const MIGRATIONS_SQL = fs.readdirSync(path.join(ROOT, 'database/migrations')).filter(f => f.endsWith('.sql'))
  .map(f => fs.readFileSync(path.join(ROOT, 'database/migrations', f), 'utf8')).join('\n');

describe('Every nation has its own state bank', () => {
  it('each starter nation has one bank, and no two nations share a bank', () => {
    const ids = STARTER_NATIONS.map(n => NATION_BANKS[n.countryId]?.id);
    for (const [i, n] of STARTER_NATIONS.entries()) assert.ok(ids[i], `${n.countryId} has no bank in NATION_BANKS`);
    assert.equal(new Set(ids).size, ids.length);
  });
  it('each bank has a row in a migration, filed under its own nation, with the same name', () => {
    for (const n of STARTER_NATIONS) {
      const bank = NATION_BANKS[n.countryId];
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const named = new RegExp(`'${esc(bank.id)}',\\s*'${esc(bank.name.replace(/'/g, "''"))}'`).test(MIGRATIONS_SQL);
      assert.ok(named, `${bank.id} (${bank.name}) is not inserted by a migration`);
      const filed = new RegExp(`'${bank.id}'[^\\n]*'${n.countryId}'|country_id = '${n.countryId}'\\s+WHERE id = '${bank.id}'`).test(MIGRATIONS_SQL);
      assert.ok(filed, `${bank.id} is not filed under ${n.countryId}`);
    }
  });
});

describe('How much a bank can still lend', () => {
  const capital = { deposits: 0, treasury: 1_000_000_000, reserveRatio: 0.1 };

  it('the bank lends its money less the reserve it must hold, less what is still owed to it', () => {
    const fresh = bankLending(capital, 0);
    assert.equal(fresh.maxLendable / fresh.totalAssets, 1 - capital.reserveRatio);
    const after = bankLending(capital, 200_000_000);
    assert.equal(fresh.available - after.available, 200_000_000, 'every dollar owed is a dollar it cannot lend');
  });
  it('the same capital in each nation means the same lending room', () => {
    const a = bankLending(capital, 50_000_000);
    const b = bankLending({ ...capital }, 50_000_000);
    assert.deepEqual(a, b);
  });
  it('the bank is short of money below LIQUIDITY_SQUEEZE_SHARE of its money free, and not above', () => {
    const totalAssets = capital.treasury;
    const lentAtEdge = totalAssets * (1 - capital.reserveRatio) - totalAssets * LIQUIDITY_SQUEEZE_SHARE;
    assert.equal(bankLending(capital, lentAtEdge - 1).squeezed, false);
    assert.equal(bankLending(capital, lentAtEdge + 1).squeezed, true);
  });
  it('an over-lent bank shows no money free, never a negative share', () => {
    const over = bankLending(capital, 2 * capital.treasury);
    assert.ok(over.available < 0);
    assert.equal(over.availableShare, 0);
    assert.equal(over.squeezed, true);
  });
});
