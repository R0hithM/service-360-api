import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  chunkArray,
  normalizeIsoDate,
  normalizeOptionalPhone,
  parseGstinAndPan,
  parseIstDateToEpochSeconds,
  sanitizePincode,
} from './csv-import.utils';

describe('csv-import.utils', () => {
  it('normalizes phone numbers cleanly and rejects malformed strings', () => {
    assert.equal(normalizeOptionalPhone('9876543210'), '9876543210');
    assert.equal(normalizeOptionalPhone('+91 98765-43210'), '9876543210');
    assert.equal(normalizeOptionalPhone('09876543210'), '9876543210');
    assert.equal(normalizeOptionalPhone('9876543210.0'), '9876543210');
    assert.equal(normalizeOptionalPhone(''), null);
    assert.equal(normalizeOptionalPhone('12345'), null);
  });

  it('enforces ck_customers_pincode (6 digits or null)', () => {
    assert.deepEqual(sanitizePincode('500081'), { pincode: '500081', invalid: false });
    assert.deepEqual(sanitizePincode('500081.0'), { pincode: '500081', invalid: false });
    assert.deepEqual(sanitizePincode(''), { pincode: null, invalid: false });
    assert.deepEqual(sanitizePincode('5000'), { pincode: null, invalid: true });
    assert.deepEqual(sanitizePincode('ABC123'), { pincode: null, invalid: true });
  });

  it('derives PAN from valid 15-char GSTIN', () => {
    assert.deepEqual(parseGstinAndPan('36aabcu9603r1zm'), {
      gstin: '36AABCU9603R1ZM',
      pan: 'AABCU9603R',
    });
    assert.deepEqual(parseGstinAndPan('INVALID'), { gstin: 'INVALID', pan: null });
    assert.deepEqual(parseGstinAndPan(''), { gstin: null, pan: null });
  });

  it('parses YYYY-MM-DD and DD/MM/YYYY anchored at IST midday without 1-day shift', () => {
    assert.equal(normalizeIsoDate('2024-03-15'), '2024-03-15');
    assert.equal(normalizeIsoDate('15/03/2024'), '2024-03-15');
    assert.equal(normalizeIsoDate('2024-02-30'), null);

    const epoch = parseIstDateToEpochSeconds('2024-03-15');
    assert.ok(epoch !== null);
    const istDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(epoch * 1000),
    );
    assert.equal(istDate, '2024-03-15');
    const utcDate = new Date(epoch * 1000).toISOString().slice(0, 10);
    assert.equal(utcDate, '2024-03-15');
  });

  it('chunks arrays into batches cleanly', () => {
    assert.deepEqual(chunkArray([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  });
});
