/**
 * Market structure (Phase 4): the aggregated per-market view a player sees
 * must add up the sales of every maker, call a sold-out market underserved,
 * and never reveal a competitor's ids, car models or per-model figures. Company
 * names and their market share are public by owner decision (the pie chart).
 *
 * SAFETY: runs on its own throwaway database (tests/helpers/scratchDatabase.ts)
 * on a LOCAL Postgres; skipped when none is reachable. It used to clone and
 * edit rows of whatever database DATABASE_URL named, and ended with
 * process.exit(0) in a finally block, so a failed assertion still exited 0.
 */
import * as assert from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'crypto';
import { withScratchDatabase } from './helpers/scratchDatabase';

/** The scratch world's clock for this test: the month before (5 - 1 = 4) is the "last completed month". */
const CLOCK_YEAR = 2;
const CLOCK_MONTH = 5;

test('Market structure aggregates every maker and exposes no competitor detail', { timeout: 120_000 }, async (t) => {
  await withScratchDatabase(t, 'market_structure', async (db) => {
    // Loaded only now: the service imports the app's db, which must point at the scratch database.
    const { AnalyticsService } = await import('../src/api/services/analytics.service');
    const country = await db('countries').where('name', 'Drennia').first();
    assert.ok(country, 'Drennia exists in the seeded world');
    const worldId = country.world_instance_id;

    const company1 = await db('companies').where({ industry_id: 'manufacturing' }).first();
    assert.ok(company1, 'the seeded world has a manufacturing company');
  
    // Create a second mock company just for this test by cloning company1
    const company2Id = randomUUID();
    const company2Data = {
      ...company1,
      id: company2Id,
      name: 'Competitor Motors'
    };
    await db('companies').insert(company2Data);

    const model1 = randomUUID();
    const model2 = randomUUID();
    const marketId = 'drennport-consumer-market';
  
    // A mid-game month, so the month before it has been played. (A fresh world starts at
    // Year 1 month 1, where nothing has been completed yet and the service rightly returns nothing.)
    const worldYear = CLOCK_YEAR;
    const worldMonth = CLOCK_MONTH;
    await db('world_clock').update({ current_year: worldYear, current_month: worldMonth });

    try {
      // Insert models
      await db('manufacturing_vehicle_models').insert([
        {
          id: model1,
          company_id: company1.id,
          world_instance_id: worldId,
          name: 'Player Car',
          target_segment: 'Consumer',
          vehicle_class: 'Sedan',
          platform_type: 'Unibody',
          power_unit_type: 'ICE',
          drivetrain_type: 'FWD',
          interior_tier: 'Basic',
          safety_tier: 'Basic',
          development_status: 'Completed',
          sale_price: 20000,
          manufacturing_cost_per_unit: 12000,
          reliability_score: 50,
          performance_score: 50,
          fuel_efficiency_score: 50,
          appeal_score: 50,
          cargo_score: 50,
          status: 'active',
          created_at_world_year: worldYear,
          created_at_world_month: worldMonth,
          created_at_world_day: 0
        },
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

      // Sales for the last completed month
      const targetMonth = worldMonth - 1;
      const targetYear = worldYear;

      await db('manufacturing_sales_results').insert([
        {
          company_id: company1.id,
          world_instance_id: worldId,
          vehicle_model_id: model1,
          region_market_id: marketId,
          world_year: targetYear,
          world_month: targetMonth,
          units_sold: 200,
          sale_price: 20000,
          revenue: 4000000,
          market_share_estimate: 0.40,
          main_reason_code: 'Sold Out'
        },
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

      // Fetch Market Structure
      const structure = await AnalyticsService.getMarketStructure(country.id);

      // Verify
      assert.strictEqual(structure.month.month, targetMonth, 'Month matches target');
      assert.ok(structure.segments.length > 0, 'Should return segments');

      const segment = structure.segments.find((s: any) => s.segmentId === marketId);
      assert.ok(segment, 'Consumer market segment should exist');

      // Total units: 200 + 300 = 500
      assert.strictEqual(segment.totalUnitsSold, 500, 'Total units correctly aggregated');

      // Total revenue: 4,000,000 + 4,500,000 = 8,500,000
      assert.strictEqual(segment.totalRevenue, 8500000, 'Total revenue correctly aggregated');

      // Average price: 8,500,000 / 500 = 17,000
      assert.strictEqual(segment.averageSalePrice, 17000, 'Average sale price correctly calculated');

      // Saturation signal: 500 units / 500 units sold out = 1.0 > 0.4 -> Underserved
      assert.strictEqual(segment.saturationSignal, 'Underserved', 'Saturation signal correctly determined');

      // Privacy checks. Owner decision (Dec 2026): company names and their market share ARE public
      // (segment.companies feeds the market-share pie chart). Everything below stays hidden:
      // company/model ids, model names and every per-model figure.
      const stringified = JSON.stringify(segment);
      assert.ok(!stringified.includes('Competitor Car'), 'Competitor model name must not be exposed');
      assert.ok(!stringified.includes(company2Id), 'Competitor company ID must not be exposed');
      assert.ok(!stringified.includes(model2), 'Competitor model ID must not be exposed');
      assert.ok(segment.marketShareEstimate === undefined, 'Individual market shares must not be exposed');
      assert.ok(segment.models === undefined, 'Models array must not be exposed');

      console.log('✅ Market Structure behavior tests passed.');
      console.log('Aggregated Output for UI:', segment);
    } finally {
      await db('manufacturing_sales_results').whereIn('vehicle_model_id', [model1, model2]).delete();
      await db('manufacturing_vehicle_models').whereIn('id', [model1, model2]).delete();
      await db('companies').where({ id: company2Id }).delete();
    }
  });
});
