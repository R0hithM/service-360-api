import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { documentShareSchemas } from './document-share.schema';
import { hashShareToken } from './document-share.service';
import { isAllowedPuppeteerUrl, sanitizePdfHtml } from '../document-pdf/document-pdf.service';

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

  it('sanitizes scripts/iframes/handlers/srcdoc/css-expressions from PDF HTML and preserves safe invoice markup', () => {
    const dirty =
      '<div onclick="alert(1)"><script>fetch("http://169.254.169.254")</script><iframe src="http://localhost:8000" srcdoc="<script>1</script>"></iframe><link rel="import" href="http://evil.com/x.html" /><a href="javascript:alert(1)">Link</a><img src="data:text/html,<script>1</script>" /><span style="background:url(javascript:alert(1));width:expression(alert(1))">Bad</span><h1>TAX INVOICE</h1></div>';
    const clean = sanitizePdfHtml(dirty);
    assert.equal(clean.includes('<script'), false);
    assert.equal(clean.includes('<iframe'), false);
    assert.equal(clean.includes('srcdoc='), false);
    assert.equal(clean.includes('rel="import"'), false);
    assert.equal(clean.includes('onclick'), false);
    assert.equal(clean.includes('javascript:'), false);
    assert.equal(clean.includes('data:text/html'), false);
    assert.equal(clean.includes('expression('), false);
    assert.equal(clean.includes('<h1>TAX INVOICE</h1>'), true);
  });

  it('allows safe inline data URLs and public HTTPS URLs while blocking SSRF targets', () => {
    assert.equal(isAllowedPuppeteerUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isAllowedPuppeteerUrl('about:blank'), true);
    assert.equal(isAllowedPuppeteerUrl('https://pub-2a14534019184bb799331fa0b9e6622b.r2.dev/logo.png'), true);

    assert.equal(isAllowedPuppeteerUrl('http://localhost:8000/secret'), false);
    assert.equal(isAllowedPuppeteerUrl('http://127.0.0.1:9000/api/users'), false);
    assert.equal(isAllowedPuppeteerUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isAllowedPuppeteerUrl('http://10.0.0.5/internal'), false);
    assert.equal(isAllowedPuppeteerUrl('http://192.168.1.1/admin'), false);
    assert.equal(isAllowedPuppeteerUrl('file:///etc/passwd'), false);
  });
});
