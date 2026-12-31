export const EARTH_RADIUS_METERS = 6_371_000;
/** Cap GPS drift tolerance at 30m so indoor jitter works without enabling spoofing. */
export const MAX_GPS_ACCURACY_BUFFER_METERS = 30;

export interface GeoCoords {
  latitude: number;
  longitude: number;
}

export interface GeofenceCandidate {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  isEverywhere?: boolean;
}

export interface GeofenceMatchResult {
  allowed: boolean;
  matchedFence: GeofenceCandidate | null;
  nearestFence: GeofenceCandidate | null;
  distanceMeters: number | null;
  bufferMeters: number;
}

export function isValidCoords(coords: Partial<GeoCoords> | null | undefined): coords is GeoCoords {
  if (!coords) return false;
  const { latitude, longitude } = coords;
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/** Calculates great-circle distance in meters using the Haversine formula. */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c * 100) / 100;
}

export function formatDistanceLabel(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

/**
 * Evaluates whether coordinates fall inside any allowed circular geofence.
 * Applies a bounded GPS accuracy tolerance (up to 30m).
 */
export function evaluateGeofenceMatch(
  coords: Partial<GeoCoords> | null | undefined,
  accuracyMeters: number | null | undefined,
  fences: GeofenceCandidate[],
): GeofenceMatchResult {
  const bufferMeters = Math.min(
    Math.max(typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) ? accuracyMeters : 0, 0),
    MAX_GPS_ACCURACY_BUFFER_METERS,
  );

  if (!isValidCoords(coords)) {
    return {
      allowed: false,
      matchedFence: null,
      nearestFence: null,
      distanceMeters: null,
      bufferMeters,
    };
  }

  let nearestFence: GeofenceCandidate | null = null;
  let nearestDistance: number | null = null;

  for (const fence of fences) {
    if (fence.isEverywhere) {
      return {
        allowed: true,
        matchedFence: fence,
        nearestFence: fence,
        distanceMeters: 0,
        bufferMeters,
      };
    }
    if (fence.latitude === null || fence.longitude === null) continue;
    const distance = haversineDistanceMeters(
      coords.latitude,
      coords.longitude,
      fence.latitude,
      fence.longitude,
    );
    if (nearestDistance === null || distance < nearestDistance) {
      nearestDistance = distance;
      nearestFence = fence;
    }
  }

  const allowed =
    nearestFence !== null &&
    nearestDistance !== null &&
    nearestDistance <= Number(nearestFence.radiusMeters) + bufferMeters;

  return {
    allowed,
    matchedFence: allowed ? nearestFence : null,
    nearestFence,
    distanceMeters: nearestDistance,
    bufferMeters,
  };
}
