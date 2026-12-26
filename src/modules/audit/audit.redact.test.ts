import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSensitiveAuditPath, redactSensitiveFields, REDACTED } from './audit.redact';

describe('audit.redact', () => {
  it('flags auth and password-related endpoints as sensitive paths', () => {
    assert.equal(isSensitiveAuditPath('/api/auth/login'), true);
    assert.equal(isSensitiveAuditPath('/api/users/123e4567-e89b-12d3-a456-426614174000/password'), true);
    assert.equal(isSensitiveAuditPath('/api/staff/123e4567-e89b-12d3-a456-426614174000/portal-password'), true);
    assert.equal(isSensitiveAuditPath('/api/auth/reset-password?token=abc'), true);
    assert.equal(isSensitiveAuditPath('/api/staff-portal/change-password'), true);

    assert.equal(isSensitiveAuditPath('/api/users'), false);
    assert.equal(isSensitiveAuditPath('/api/staff/123'), false);
    assert.equal(isSensitiveAuditPath('/api/invoices/INV-00004'), false);
  });

  it('recursively redacts password and secret fields in objects and arrays', () => {
    const input = {
      fullName: 'Ravi Kumar',
      email: 'ravi@example.com',
      password: 'PlainPassword!1',
      newPassword: 'NewPassword!2',
      currentPassword: 'OldPassword!0',
      confirmPassword: 'NewPassword!2',
      portalPassword: 'PortalPassword!3',
      password_hash: '$2b$10$hash',
      apiKey: 'sk-live-123',
      clientSecret: 'secret-value',
      refreshToken: 'refresh-123',
      accessToken: 'access-123',
      token: 'tok-123',
      otp: '482910',
      amountPaid: 1500,
      balanceDue: 500,
      nested: {
        secret: 'nested-secret',
        note: 'keep me',
        items: [
          { label: 'primary', password: 'array-password' },
          { label: 'safe', count: 2 },
        ],
      },
    };

    const result = redactSensitiveFields(input);

    assert.equal(result.fullName, 'Ravi Kumar');
    assert.equal(result.email, 'ravi@example.com');
    assert.equal(result.amountPaid, 1500);
    assert.equal(result.balanceDue, 500);
    assert.equal(result.password, REDACTED);
    assert.equal(result.newPassword, REDACTED);
    assert.equal(result.currentPassword, REDACTED);
    assert.equal(result.confirmPassword, REDACTED);
    assert.equal(result.portalPassword, REDACTED);
    assert.equal(result.password_hash, REDACTED);
    assert.equal(result.apiKey, REDACTED);
    assert.equal(result.clientSecret, REDACTED);
    assert.equal(result.refreshToken, REDACTED);
    assert.equal(result.accessToken, REDACTED);
    assert.equal(result.token, REDACTED);
    assert.equal(result.otp, REDACTED);
    assert.equal(result.nested.secret, REDACTED);
    assert.equal(result.nested.note, 'keep me');
    assert.equal(result.nested.items[0].password, REDACTED);
    assert.equal(result.nested.items[0].label, 'primary');
    assert.equal(result.nested.items[1].count, 2);

    // Ensure original object is not mutated
    assert.equal(input.password, 'PlainPassword!1');
  });
});
