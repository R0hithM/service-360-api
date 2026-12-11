import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dbConfig } from '../../config/db';
import { summaryQuerySchema, summaryTabParamsSchema } from './summary.schema';
import { SummaryService } from './summary.service';

describe('Summary Module', () => {
  it('validates tab keys and rejects inverted date ranges', () => {
    assert.equal(summaryTabParamsSchema.safeParse({ tabKey: 'amc' }).success, true);
    assert.equal(summaryTabParamsSchema.safeParse({ tabKey: 'warranty' }).success, true);
    assert.equal(summaryTabParamsSchema.safeParse({ tabKey: 'invalid' }).success, false);
    assert.equal(
      summaryQuerySchema.safeParse({ fromDate: '2000', toDate: '1000' }).success,
      false,
    );
  });

  it('scopes overview queries by organizationId and returns all 7 tabs', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const captured: Array<{ sql: string; params: unknown[] }> = [];
    const originalQuery = dbConfig.query.bind(dbConfig);

    (dbConfig as unknown as { query: typeof dbConfig.query }).query = async <T = unknown>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T> => {
      captured.push({ sql, params });
      return [] as unknown as T;
    };

    try {
      const cards = await SummaryService.getOverview(orgId, {});
      assert.equal(cards.length, 7);
      assert.ok(captured.every((q) => q.params[0] === orgId));
    } finally {
      (dbConfig as unknown as { query: typeof dbConfig.query }).query = originalQuery;
    }
  });
});
