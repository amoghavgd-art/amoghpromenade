import type {
  LatLngPoint,
  PaceOption,
  RouteLegSummary,
  TourCategory,
  TourConfig,
  TourPlace,
  TourStop,
} from '../types/tour';

const EARTH_RADIUS_METERS = 6371000;

/** Approximate walking speed in meters per minute by pace preference */
export const PACE_METERS_PER_MIN: Record<PaceOption, number> = {
  relaxed: 68, // ~4.1 km/h with street crossings & photos
  standard: 80, // ~4.8 km/h comfortable city pace
  brisk: 94, // ~5.6 km/h purposeful walk
};

export const DEFAULT_DWELL_BY_CATEGORY: Record<TourCategory, number> = {
  landmark: 30,
  cafe: 25,
  viewpoint: 20,
};

export const CATEGORY_LABELS: Record<TourCategory, string> = {
  landmark: 'Landmark',
  cafe: 'Cafe',
  viewpoint: 'Viewpoint',
};

export const CATEGORY_COLORS: Record<TourCategory, string> = {
  landmark: '#1E293B', // Deep slate
  cafe: '#B45309', // Warm espresso amber
  viewpoint: '#0F5132', // Forest pine
};

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Realistic street-grid detour multiplier for urban walking estimates prior to Routes API response */
export function estimateWalkSeconds(
  a: LatLngPoint,
  b: LatLngPoint,
  pace: PaceOption
): number {
  const straight = haversineMeters(a, b);
  const streetMeters = straight * 1.28;
  const metersPerSec = PACE_METERS_PER_MIN[pace] / 60;
  return Math.max(60, Math.round(streetMeters / metersPerSec));
}

function getDwellMinutes(category: TourCategory, pace: PaceOption): number {
  const base = DEFAULT_DWELL_BY_CATEGORY[category];
  if (pace === 'relaxed') return Math.round((base * 1.2) / 5) * 5;
  if (pace === 'brisk') return Math.max(15, Math.round((base * 0.8) / 5) * 5);
  return base;
}

function scorePlace(place: TourPlace, anchor: LatLngPoint): number {
  const rating = place.rating ?? 4.0;
  const count = place.userRatingCount ?? 25;
  const popularityBoost = Math.min(0.65, Math.log10(Math.max(10, count)) * 0.16);
  const distKm = haversineMeters(anchor, place.location) / 1000;
  const distPenalty = Math.max(0, distKm - 0.6) * 0.25;
  const photoBoost = place.photoURI ? 0.12 : 0;
  const openBoost = place.isOpenNow === true ? 0.2 : place.isOpenNow === false ? -0.8 : 0;
  return rating + popularityBoost + photoBoost + openBoost - distPenalty;
}

/**
 * Selects and sequences real Google Maps places into a cohesive, walkable half-day
 * tour matching the user's time budget, pace, and category preferences.
 */
export function buildSequencedTour(
  places: TourPlace[],
  anchor: LatLngPoint,
  config: TourConfig,
  startOrigin?: LatLngPoint | null
): TourStop[] {
  const eligible = places.filter((p) => {
    if (!config.includeCategories[p.category]) return false;
    if (config.openOnly && p.isOpenNow === false) return false;
    return true;
  });

  if (eligible.length === 0) return [];

  // Separate & rank by quality + proximity to anchor
  const byCategory: Record<TourCategory, TourPlace[]> = {
    landmark: [],
    cafe: [],
    viewpoint: [],
  };
  for (const place of eligible) {
    byCategory[place.category].push(place);
  }
  (Object.keys(byCategory) as TourCategory[]).forEach((cat) => {
    byCategory[cat].sort((a, b) => scorePlace(b, anchor) - scorePlace(a, anchor));
  });

  // Determine target stop count & balanced mix for the selected time budget
  const budget = config.timeBudgetMinutes;
  const maxStops =
    budget <= 90 ? 3 : budget <= 120 ? 4 : budget <= 180 ? 5 : 6;

  // Target ideal sequence arc: start landmark -> viewpoint/landmark -> cafe mid-walk -> landmark -> viewpoint finale
  const idealPattern: TourCategory[] =
    budget <= 90
      ? ['landmark', 'cafe', 'viewpoint']
      : budget <= 120
        ? ['landmark', 'viewpoint', 'cafe', 'landmark']
        : budget <= 180
          ? ['landmark', 'landmark', 'cafe', 'viewpoint', 'landmark']
          : ['landmark', 'viewpoint', 'cafe', 'landmark', 'landmark', 'viewpoint'];

  const usedIds = new Set<string>();
  const picked: TourPlace[] = [];

  // First pass: follow pattern using enabled categories
  for (const desiredCat of idealPattern) {
    if (picked.length >= maxStops) break;
    if (!config.includeCategories[desiredCat]) continue;
    const candidate = byCategory[desiredCat].find((p) => !usedIds.has(p.id));
    if (candidate) {
      usedIds.add(candidate.id);
      picked.push(candidate);
    }
  }

  // Second pass: fill remaining slots with best remaining nearby places
  const allRanked = [...eligible].sort(
    (a, b) => scorePlace(b, anchor) - scorePlace(a, anchor)
  );
  for (const place of allRanked) {
    if (picked.length >= maxStops) break;
    if (usedIds.has(place.id)) continue;
    // Keep within comfortable walking distance from existing group if we already have stops
    const distFromAnchor = haversineMeters(anchor, place.location);
    if (distFromAnchor > 4500 && picked.length >= 2) continue;
    usedIds.add(place.id);
    picked.push(place);
  }

  if (picked.length === 0) return [];

  // Sequence stops using nearest-neighbor from the closest top landmark to minimize backtracking,
  // while keeping cafe away from slot 0 when there are 3+ stops.
  const startCandidates = picked.filter((p) => p.category !== 'cafe');
  const firstPool = startCandidates.length > 0 ? startCandidates : picked;
  firstPool.sort(
    (a, b) => haversineMeters(anchor, a.location) - haversineMeters(anchor, b.location)
  );
  const startPlace = firstPool[0];

  const remaining = picked.filter((p) => p.id !== startPlace.id);
  const ordered: TourPlace[] = [startPlace];

  while (remaining.length > 0) {
    const prev = ordered[ordered.length - 1];
    remaining.sort((a, b) => {
      const distA = haversineMeters(prev.location, a.location);
      const distB = haversineMeters(prev.location, b.location);
      // Light preference against placing two cafes back-to-back
      const penaltyA = prev.category === 'cafe' && a.category === 'cafe' ? 600 : 0;
      const penaltyB = prev.category === 'cafe' && b.category === 'cafe' ? 600 : 0;
      return distA + penaltyA - (distB + penaltyB);
    });
    const next = remaining.shift()!;
    ordered.push(next);
  }

  // Trim stops if cumulative dwell + walking exceeds budget (keep at least 2 stops)
  const stops: TourStop[] = [];
  let elapsed = 0;

  for (let i = 0; i < ordered.length; i++) {
    const place = ordered[i];
    const dwell = getDwellMinutes(place.category, config.pace);
    const walkMin =
      i === 0
        ? startOrigin
          ? Math.round(estimateWalkSeconds(startOrigin, place.location, config.pace) / 60)
          : 0
        : Math.round(
            estimateWalkSeconds(ordered[i - 1].location, place.location, config.pace) / 60
          );

    if (stops.length >= 2 && elapsed + walkMin + dwell > config.timeBudgetMinutes + 10) {
      break;
    }

    elapsed += walkMin + dwell;
    stops.push({
      place,
      dwellMinutes: dwell,
    });
  }

  return computeStopSchedule(stops, config.startTimeMinutes, config.pace, [], startOrigin);
}

export const USER_ORIGIN_ID = '__USER_LOCATION__';

/** Recomputes ETAs and departure times using real Google Routes legs when available, falling back to grid estimate. */
export function computeStopSchedule(
  stops: TourStop[],
  startTimeMinutes: number,
  pace: PaceOption,
  legs: RouteLegSummary[],
  startOrigin?: LatLngPoint | null
): TourStop[] {
  let cursor = startTimeMinutes;

  return stops.map((stop, idx) => {
    if (idx === 0 && startOrigin) {
      const firstLeg = legs.find(
        (l) => l.fromPlaceId === USER_ORIGIN_ID && l.toPlaceId === stop.place.id
      );
      const walkMinutes = firstLeg
        ? Math.max(1, Math.round(firstLeg.durationSeconds / 60))
        : Math.max(
            1,
            Math.round(estimateWalkSeconds(startOrigin, stop.place.location, pace) / 60)
          );
      cursor += walkMinutes;
    } else if (idx > 0) {
      const prev = stops[idx - 1];
      const matchedLeg = legs.find(
        (l) => l.fromPlaceId === prev.place.id && l.toPlaceId === stop.place.id
      );
      const walkMinutes = matchedLeg
        ? Math.max(1, Math.round(matchedLeg.durationSeconds / 60))
        : Math.max(
            1,
            Math.round(estimateWalkSeconds(prev.place.location, stop.place.location, pace) / 60)
          );
      cursor += walkMinutes;
    }

    const etaMinutes = cursor;
    const departMinutes = etaMinutes + stop.dwellMinutes;
    cursor = departMinutes;

    return {
      ...stop,
      etaMinutes,
      departMinutes,
    };
  });
}

export function formatClock(minutesFromMidnight: number): string {
  const normalized = ((Math.round(minutesFromMidnight) % 1440) + 1440) % 1440;
  const hrs24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = hrs24 >= 12 ? 'PM' : 'AM';
  const hrs12 = hrs24 % 12 === 0 ? 12 : hrs24 % 12;
  return `${hrs12}:${mins.toString().padStart(2, '0')} ${period}`;
}

export function formatDurationCompact(totalMinutes: number): string {
  const rounded = Math.max(0, Math.round(totalMinutes));
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters / 10) * 10} m`;
}

export function buildGoogleMapsDirectionsUrl(
  stops: TourStop[],
  startOrigin?: LatLngPoint | null
): string {
  if (stops.length === 0) return 'https://www.google.com/maps';

  if (startOrigin) {
    const destination = stops[stops.length - 1].place;
    const intermediates = stops.slice(0, -1);
    const params = new URLSearchParams({
      api: '1',
      travelmode: 'walking',
      origin: `${startOrigin.lat},${startOrigin.lng}`,
      destination: `${destination.location.lat},${destination.location.lng}`,
      destination_place_id: destination.id,
    });
    if (intermediates.length > 0) {
      params.set(
        'waypoints',
        intermediates.map((s) => `${s.place.location.lat},${s.place.location.lng}`).join('|')
      );
      params.set(
        'waypoint_place_ids',
        intermediates.map((s) => s.place.id).join('|')
      );
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  if (stops.length === 1) {
    const p = stops[0].place;
    return p.googleMapsURI || `https://www.google.com/maps/search/?api=1&query=${p.location.lat},${p.location.lng}`;
  }

  const origin = stops[0].place;
  const destination = stops[stops.length - 1].place;
  const intermediates = stops.slice(1, -1);

  const params = new URLSearchParams({
    api: '1',
    travelmode: 'walking',
    origin: `${origin.location.lat},${origin.location.lng}`,
    origin_place_id: origin.id,
    destination: `${destination.location.lat},${destination.location.lng}`,
    destination_place_id: destination.id,
  });

  if (intermediates.length > 0) {
    params.set(
      'waypoints',
      intermediates.map((s) => `${s.place.location.lat},${s.place.location.lng}`).join('|')
    );
    params.set(
      'waypoint_place_ids',
      intermediates.map((s) => s.place.id).join('|')
    );
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Derives a short human-readable area name from the nearest discovered
 * Google Maps formattedAddress without needing a separate Geocoding API call.
 */
export function extractAreaLabelFromPlaces(
  places: TourPlace[],
  anchor: LatLngPoint
): string | null {
  const withAddress = places
    .filter((p) => Boolean(p.address))
    .sort(
      (a, b) =>
        haversineMeters(anchor, a.location) - haversineMeters(anchor, b.location)
    );
  if (withAddress.length === 0) return null;

  const rawAddress = withAddress[0].address || '';
  const parts = rawAddress
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 3) {
    // Strip street number & postal code noise, usually parts[1] is neighborhood/city
    const cityPart = parts[1].replace(/\b\d{4,6}\b/g, '').trim();
    if (cityPart) return cityPart;
  }
  if (parts.length === 2) {
    const clean = parts[0].replace(/\b\d{4,6}\b/g, '').trim();
    if (clean) return clean;
  }
  return null;
}

export function getAlternativesForStop(
  allPlaces: TourPlace[],
  currentStops: TourStop[],
  targetStop: TourStop
): TourPlace[] {
  const inTourIds = new Set(currentStops.map((s) => s.place.id));
  return allPlaces
    .filter((p) => p.category === targetStop.place.category && !inTourIds.has(p.id))
    .sort(
      (a, b) =>
        haversineMeters(targetStop.place.location, a.location) -
        haversineMeters(targetStop.place.location, b.location)
    )
    .slice(0, 6);
}
