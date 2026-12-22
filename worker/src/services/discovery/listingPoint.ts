import { isWithinNigeriaBounds } from '../../lib/discoveryValidation';
import { safeGoogleMapsUrl } from '../../lib/validation';

function validPoint(latitude: unknown, longitude: unknown) {
  return typeof latitude === 'number' && typeof longitude === 'number' && isWithinNigeriaBounds(latitude, longitude)
    ? { latitude, longitude } : null;
}

// A member can provide a pin through a Maps link. Never mistake the @camera
// centre for a pin, follow a short link, or pick a stop from a set of directions.
export function mapPin(value: unknown) {
  const safe = safeGoogleMapsUrl(value);
  if (!safe) return null;
  const { hostname, pathname, searchParams } = new URL(safe);
  if (!/^(www\.|maps\.)?google\.com(\.ng)?$/.test(hostname)) return null;
  if (/^\/maps\/place\//.test(pathname)) {
    const points = [...pathname.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g)];
    if (points.length !== 1) return null;
    return validPoint(Number(points[0][1]), Number(points[0][2]));
  }
  if (!/^(\/maps(\/search)?)?\/?$/.test(pathname) || searchParams.has('query_place_id')) return null;
  const queries = [...searchParams.getAll('q'), ...searchParams.getAll('query')];
  if (queries.length !== 1) return null;
  const pair = queries[0].trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  return pair ? validPoint(Number(pair[1]), Number(pair[2])) : null;
}

// A malformed or partial point must not be silently replaced with a different pin.
export function listingPoint(latitude: unknown, longitude: unknown, googleMapUrl: unknown) {
  return latitude == null && longitude == null ? mapPin(googleMapUrl) : validPoint(latitude, longitude);
}
