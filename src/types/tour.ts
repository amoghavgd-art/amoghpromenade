export type TourCategory = 'landmark' | 'cafe' | 'viewpoint';

export type PaceOption = 'relaxed' | 'standard' | 'brisk';

export type TimeBudgetMinutes = 90 | 120 | 180 | 240;

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface TourPlace {
  id: string;
  name: string;
  category: TourCategory;
  location: LatLngPoint;
  address?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeLabel?: string;
  isOpenNow?: boolean | null;
  googleMapsURI?: string;
  websiteURI?: string;
  photoURI?: string;
  editorialSummary?: string;
  priceLevel?: string;
  weekdayDescriptions?: string[];
}

export interface TourStop {
  place: TourPlace;
  dwellMinutes: number;
  locked?: boolean;
  /** Fun AI curator line describing the vibe / why this stop fits */
  note?: string;
  /** Specific scenery or visual cue to look for at this stop */
  lookFor?: string;
  /** Estimated arrival time (minutes from midnight local start clock) */
  etaMinutes?: number;
  /** Estimated departure time (minutes from midnight local start clock) */
  departMinutes?: number;
}

export interface WalkVibeBrief {
  title: string;
  feelingSummary: string;
  settingsNote: string;
  iconicSpot?: {
    name: string;
    whyFamous: string;
  };
  sceneryHighlight: string;
  whatToLookFor: string[];
  places: GroundedPlaceLink[];
}

export interface RouteLegSummary {
  distanceMeters: number;
  durationSeconds: number;
  fromPlaceId: string;
  toPlaceId: string;
}

export interface RouteSummary {
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  legs: RouteLegSummary[];
}

export interface TourConfig {
  timeBudgetMinutes: TimeBudgetMinutes;
  pace: PaceOption;
  startTimeMinutes: number; // e.g., 600 = 10:00 AM
  includeCategories: Record<TourCategory, boolean>;
  openOnly: boolean;
}

export interface GroundedPlaceLink {
  name?: string;
  url: string;
  reviewSnippets: string[];
}

export interface GuideMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  places?: GroundedPlaceLink[];
  notice?: string;
  error?: boolean;
  timestamp: number;
}

/**
 * ToS-compliant saved walk: persists only place IDs, user choices,
 * and anchor coordinates — never caches Google Maps content fields.
 */
export interface SavedWalk {
  id: string;
  title: string;
  cityLabel: string;
  center: LatLngPoint;
  placeIds: string[];
  dwellByPlaceId: Record<string, number>;
  timeBudgetMinutes: TimeBudgetMinutes;
  pace: PaceOption;
  startTimeMinutes: number;
  savedAt: string;
}

export interface CityAnchor {
  label: string;
  center: LatLngPoint;
  zoom: number;
}

export const CITY_ANCHORS: CityAnchor[] = [
  { label: 'San Francisco', center: { lat: 37.7955, lng: -122.4026 }, zoom: 14 },
  { label: 'Tokyo', center: { lat: 35.6762, lng: 139.763 }, zoom: 14 },
  { label: 'London', center: { lat: 51.5081, lng: -0.1281 }, zoom: 14 },
  { label: 'Paris', center: { lat: 48.8584, lng: 2.345 }, zoom: 14 },
  { label: 'New York', center: { lat: 40.7282, lng: -73.9942 }, zoom: 14 },
  { label: 'Lisbon', center: { lat: 38.7117, lng: -9.1369 }, zoom: 14 },
];
