/**
 * Paid market research (Phase 4c): the purchase is one transaction that checks
 * company_finances.available_cash first. Too little cash: refused and nothing
 * deducted. Enough: exactly the tier price is deducted and Tier 1 hides the
 * competitor's price and specs but shows its market share.
 *
 * SAFETY: runs on its own throwaway database (tests/helpers/scratchDatabase.ts)
 * on a LOCAL Postgres; skipped when none is reachable. It used to set the cash
 * of a real company in whatever database DATABASE_URL named, and ended with
 * process.exit(0) in a finally block, so a failed assertion still exited 0.
 */
import * as assert from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'crypto';
import { withScratchDatabase } from './helpers/scratchDatabase';

/** The scratch world's clock for this test: the month before (5 - 1 = 4) is the "last completed month". */
const CLOCK_YEAR = 2;
const CLOCK_MONTH = 5;

test('Paid market research charges exactly the tier price and filters by tier', { timeout: 120_000 }, async (t) => {
  await withScratchDatabase(t, 'paid_research', async (db) => {
    // Loaded only now: the service imports the app's db, which must point at the scratch database.
    const { AnalyticsService } = await import('../src/api/services/analytics.service');
    const country = await db('countries').where('name', 'Drennia').first();
    assert.ok(country, 'Drennia exists in the seeded world');
    const worldId = country.world_instance_id;

    const company1 = await db('companies').where({ industry_id: 'manufacturing' }).first();
    assert.ok(company1, 'the seeded world has a manufacturing company');
  
    // Create a mock competitor
    const company2Id = randomUUID();
    const company2Data = {
      ...company1,
      id: company2Id,
      name: 'Competitor Motors'
    };
    await db('companies').insert(company2Data);

    // Set exactly $50,000 for company1
    const prevFinances = await db('company_finances').where({ company_id: company1.id }).first();
    if (prevFinances) {
      await db('company_finances').where({ company_id: company1.id }).update({ available_cash: 50000 });
    } else {
      await db('company_finances').insert({ company_id: company1.id, available_cash: 50000, company_value: 100000 });
    }

    const model2 = randomUUID();
    const marketId = 'drennport-consumer-market';
  
    // A mid-game month, so the month before it has been played. (A fresh world starts at
    // Year 1 month 1, where nothing has been completed yet and the service rightly returns nothing.)
    const worldYear = CLOCK_YEAR;
    const worldMonth = CLOCK_MONTH;
    await db('world_clock').update({ current_year: worldYear, current_month: worldMonth });

    try {
      // Insert competitor model
      await db('manufacturing_vehicle_models').insert([
        {
          id: model2,
          company_id: company2Id,
          world_instance_id: worldId,
          name: 'Competitor Car',
          target_segment: 'Consumer',
          vehicle_class: 'Sedan',
          platform_type: 'Unibody',
          power_unit_type: 'ICE',
          drivetrain_type: 'FWD',
          interior_tier: 'Basic',
          safety_tier: 'Basic',
          development_status: 'Completed',
          sale_price: 15000,
          manufacturing_cost_per_unit: 10000,
          reliability_score: 40,
          performance_score: 40,
          fuel_efficiency_score: 60,
          appeal_score: 40,
          cargo_score: 40,
          status: 'active',
          created_at_world_year: worldYear,
          created_at_world_month: worldMonth,
          created_at_world_day: 0
        }
      ]);

      // Insert sales results for target month
      const targetMonth = worldMonth - 1;
      const targetYear = worldYear;

      await db('manufacturing_sales_results').insert([
        {
          company_id: company2Id,
          world_instance_id: worldId,
          vehicle_model_id: model2,
          region_market_id: marketId,
          world_year: targetYear,
          world_month: targetMonth,
          units_sold: 300,
          sale_price: 15000,
          revenue: 4500000,
          market_share_estimate: 0.60,
          main_reason_code: 'Sold Out'
        }
      ]);

      // Test 1: Fail to buy Tier 2 ($100,000)
      let errorThrown = false;
      try {
        await AnalyticsService.purchaseMarketResearch(company1.id, marketId, 2);
      } catch (e: any) {
        errorThrown = true;
        assert.ok(e.message.includes('Insufficient funds'), 'Should throw insufficient funds error');
      }
      assert.ok(errorThrown, 'Expected an error when buying Tier 2');

      // Verify cash is untouched
      let finCheck = await db('company_finances').where({ company_id: company1.id }).first();
      assert.strictEqual(Number(finCheck.available_cash), 50000, 'Cash should not be deducted on failure');

      // Test 2: Succeed to buy Tier 1 ($25,000)
      const resultsTier1 = await AnalyticsService.purchaseMarketResearch(company1.id, marketId, 1);
    
      // Verify cash is exactly $25,000
      finCheck = await db('company_finances').where({ company_id: company1.id }).first();
      assert.strictEqual(Number(finCheck.available_cash), 25000, 'Exactly $25,000 should be deducted');

      // Verify data filtering for Tier 1
      const competitorData = resultsTier1.find((r: any) => r.company_name === 'Competitor Motors');
      assert.ok(competitorData, 'Competitor should be in results');
      assert.strictEqual(competitorData.sale_price, null, 'Tier 1 must nullify sale price');
      assert.strictEqual(competitorData.reliability_score, null, 'Tier 1 must nullify specs');
      assert.strictEqual(competitorData.market_share_estimate, 0.60, 'Tier 1 should expose market share');

      console.log('✅ Paid Market Research behavior tests passed.');
    } finally {
      await db('manufacturing_sales_results').whereIn('vehicle_model_id', [model2]).delete();
      await db('manufacturing_vehicle_models').whereIn('id', [model2]).delete();
      await db('companies').where({ id: company2Id }).delete();
      if (prevFinances) {
        await db('company_finances').where({ company_id: company1.id }).update({ available_cash: prevFinances.available_cash });
      }
    }
  });
});
