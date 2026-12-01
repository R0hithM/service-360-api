import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { documentShareSchemas } from './document-share.schema';
import { hashShareToken } from './document-share.service';

describe('Document Share Module - Unit Tests', () => {
  it('hashes raw tokens deterministically with SHA-256 and never matches raw token', () => {
    const raw = 'a'.repeat(64);
    const hash1 = hashShareToken(raw);
    const hash2 = hashShareToken(raw);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64);
    assert.notEqual(hash1, raw);
  });

  it('validates create share payload and rejects invalid document types or expiry bounds', () => {
    const valid = documentShareSchemas.create.safeParse({
      documentType: 'sales_invoice',
      documentId: 'INV-2026-001',
      templateName: 'professional-corporate',
      brandingSnapshot: { companyName: 'Synergy' },
      documentData: { grandTotal: 1000 },
      html: '<html><body>Invoice</body></html>',
      expiresInDays: 7,
    });
    assert.equal(valid.success, true);

    const invalidExpiry = documentShareSchemas.create.safeParse({
      documentType: 'sales_invoice',
      documentId: 'INV-2026-001',
      templateName: 'professional-corporate',
      brandingSnapshot: {},
      documentData: {},
      html: '<html></html>',
      expiresInDays: 365,
    });
    assert.equal(invalidExpiry.success, false);
  });
});
