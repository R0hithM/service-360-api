import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateGeofenceMatch,
  formatDistanceLabel,
  haversineDistanceMeters,
  type GeofenceCandidate,
} from './geofence.utils';

const OFFICE: GeofenceCandidate = {
  id: 'fence-office',
  name: 'Main Office',
  latitude: 17.385044,
  longitude: 78.486671,
  radiusMeters: 100,
};

const WAREHOUSE: GeofenceCandidate = {
  id: 'fence-warehouse',
  name: 'North Warehouse',
  latitude: 17.440081,
  longitude: 78.348915,
  radiusMeters: 200,
};

describe('geofence.utils', () => {
  it('computes 0m at exact same point and reasonable distance across Hyderabad', () => {
    assert.equal(
      haversineDistanceMeters(17.385044, 78.486671, 17.385044, 78.486671),
      0,
    );
    const dist = haversineDistanceMeters(
      OFFICE.latitude!,
      OFFICE.longitude!,
      WAREHOUSE.latitude!,
      WAREHOUSE.longitude!,
    );
    assert.ok(dist > 15_000 && dist < 17_000, `expected ~15.8km, got ${dist}`);
  });

  it('allows punch inside radius and applies bounded 30m GPS accuracy buffer', () => {
    const inside = evaluateGeofenceMatch(
      { latitude: 17.385044, longitude: 78.486671 },
      12,
      [OFFICE],
    );
    assert.equal(inside.allowed, true);
    assert.equal(inside.matchedFence?.id, OFFICE.id);

    // ~111m north of office: allowed with 25m accuracy buffer (100 + 25 = 125)
    const buffered = evaluateGeofenceMatch(
      { latitude: 17.386044, longitude: 78.486671 },
      25,
      [OFFICE],
    );
    assert.equal(buffered.allowed, true);
    assert.equal(buffered.bufferMeters, 25);

    // Huge accuracy (>30m) is capped at 30m so spoofing is blocked
    const capped = evaluateGeofenceMatch(
      { latitude: 17.386544, longitude: 78.486671 }, // ~167m away
      500,
      [OFFICE],
    );
    assert.equal(capped.allowed, false);
    assert.equal(capped.bufferMeters, 30);
    assert.equal(capped.nearestFence?.id, OFFICE.id);
  });

  it('matches nearest valid geofence among multiple assigned locations', () => {
    const nearWarehouse = evaluateGeofenceMatch(
      { latitude: 17.4405, longitude: 78.3489 },
      10,
      [OFFICE, WAREHOUSE],
    );
    assert.equal(nearWarehouse.allowed, true);
    assert.equal(nearWarehouse.matchedFence?.id, WAREHOUSE.id);
  });

  it('rejects missing or out-of-range coordinates', () => {
    const missing = evaluateGeofenceMatch(null, 10, [OFFICE]);
    assert.equal(missing.allowed, false);
    assert.equal(missing.distanceMeters, null);

    const invalid = evaluateGeofenceMatch({ latitude: 999, longitude: 78 }, 10, [OFFICE]);
    assert.equal(invalid.allowed, false);
  });

  it('formats distance labels cleanly in m and km', () => {
    assert.equal(formatDistanceLabel(42.4), '42 m');
    assert.equal(formatDistanceLabel(1520), '1.52 km');
    assert.equal(formatDistanceLabel(null), '—');
  });
});
