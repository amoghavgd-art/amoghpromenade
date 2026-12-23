import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { Map as MapIcon, List } from 'lucide-react';
import { ExplorePanel } from './components/ExplorePanel';
import { GuidePanel } from './components/GuidePanel';
import { ItineraryPanel } from './components/ItineraryPanel';
import { SavedPanel } from './components/SavedPanel';
import { TourMap } from './components/TourMap';
import { getQuotaEventName, handleMapsError } from './lib/quota';
import { loadSavedWalks, persistSavedWalks } from './lib/storage';
import {
  DEFAULT_DWELL_BY_CATEGORY,
  buildGoogleMapsDirectionsUrl,
  buildSequencedTour,
  computeStopSchedule,
  extractAreaLabelFromPlaces,
  formatClock,
} from './lib/tourPlanner';
import { CITY_ANCHORS } from './types/tour';
import type {
  GroundedPlaceLink,
  GuideMessage,
  LatLngPoint,
  RouteSummary,
  SavedWalk,
  TourCategory,
  TourConfig,
  TourPlace,
  TourStop,
  WalkVibeBrief,
} from './types/tour';

type ActiveTab = 'itinerary' | 'explore' | 'guide' | 'saved';

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

const PLACE_FIELDS = [
  'id',
  'displayName',
  'location',
  'formattedAddress',
  'rating',
  'userRatingCount',
  'primaryTypeDisplayName',
  'regularOpeningHours',
  'utcOffsetMinutes',
  'googleMapsURI',
  'websiteURI',
  'photos',
  'editorialSummary',
  'businessStatus',
] as const;

async function normalizePlace(
  raw: google.maps.places.Place,
  category: TourCategory
): Promise<TourPlace | null> {
  if (!raw.id || !raw.location || !raw.displayName) return null;
  if (raw.businessStatus === 'CLOSED_PERMANENTLY') return null;

  let isOpenNow: boolean | null = null;
  try {
    if (typeof raw.isOpen === 'function' && raw.regularOpeningHours) {
      const openVal = await raw.isOpen();
      isOpenNow = typeof openVal === 'boolean' ? openVal : null;
    }
  } catch {
    isOpenNow = null;
  }

  let photoURI: string | undefined;
  try {
    if (raw.photos && raw.photos.length > 0) {
      photoURI = raw.photos[0].getURI({ maxWidth: 240, maxHeight: 240 });
    }
  } catch {
    photoURI = undefined;
  }

  return {
    id: raw.id,
    name: raw.displayName,
    category,
    location: {
      lat: raw.location.lat(),
      lng: raw.location.lng(),
    },
    address: raw.formattedAddress ?? undefined,
    rating: typeof raw.rating === 'number' ? raw.rating : undefined,
    userRatingCount:
      typeof raw.userRatingCount === 'number' ? raw.userRatingCount : undefined,
    primaryTypeLabel: raw.primaryTypeDisplayName ?? undefined,
    isOpenNow,
    googleMapsURI: raw.googleMapsURI ?? undefined,
    websiteURI: raw.websiteURI ?? undefined,
    photoURI,
    editorialSummary: raw.editorialSummary ?? undefined,
  };
}

function classifyPlace(raw: google.maps.places.Place): TourCategory {
  const types = raw.types ?? [];
  if (
    types.some((t) =>
      ['cafe', 'coffee_shop', 'bakery', 'tea_house'].includes(t)
    )
  ) {
    return 'cafe';
  }
  if (
    types.some((t) =>
      ['observation_deck', 'park', 'garden', 'hiking_area', 'scenic_spot', 'vista_point', 'plaza'].includes(t)
    )
  ) {
    return 'viewpoint';
  }
  return 'landmark';
}

const DEFAULT_ANCHOR = CITY_ANCHORS[0];

const DEFAULT_CONFIG: TourConfig = {
  timeBudgetMinutes: 180,
  pace: 'standard',
  startTimeMinutes: 600, // 10:00 AM
  includeCategories: {
    landmark: true,
    cafe: true,
    viewpoint: true,
  },
  openOnly: false,
};

const PromenadeWorkspace: React.FC = () => {
  const placesLib = useMapsLibrary('places');

  const [activeTab, setActiveTab] = useState<ActiveTab>('itinerary');
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');

  const [cityLabel, setCityLabel] = useState<string>(DEFAULT_ANCHOR.label);
  const [center, setCenter] = useState<LatLngPoint>(DEFAULT_ANCHOR.center);
  const [zoom, setZoom] = useState<number>(DEFAULT_ANCHOR.zoom);

  const [config, setConfig] = useState<TourConfig>(DEFAULT_CONFIG);
  const [allPlaces, setAllPlaces] = useState<TourPlace[]>([]);
  const [stops, setStops] = useState<TourStop[]>([]);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  const [discovering, setDiscovering] = useState<boolean>(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryAttempt, setDiscoveryAttempt] = useState<number>(0);
  const [locating, setLocating] = useState<boolean>(false);
  const [userLocation, setUserLocation] = useState<LatLngPoint | null>(null);
  const [startFromUserLocation, setStartFromUserLocation] = useState<boolean>(true);
  const [derivedAreaLabel, setDerivedAreaLabel] = useState<string | null>(null);
  const [locationPermission, setLocationPermission] = useState<
    'prompt' | 'granted' | 'denied' | 'unsupported'
  >(() =>
    typeof navigator !== 'undefined' && 'geolocation' in navigator
      ? 'prompt'
      : 'unsupported'
  );
  const [locationPromptDismissed, setLocationPromptDismissed] = useState<boolean>(false);

  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [hoveredPlaceId, setHoveredPlaceId] = useState<string | null>(null);
  const [showNearbyPins, setShowNearbyPins] = useState<boolean>(false);
  const [fitTrigger, setFitTrigger] = useState<number>(0);

  const [savedWalks, setSavedWalks] = useState<SavedWalk[]>(() => loadSavedWalks());
  const [savedJustNow, setSavedJustNow] = useState<boolean>(false);
  const [loadingWalkId, setLoadingWalkId] = useState<string | null>(null);

  const [briefing, setBriefing] = useState<{
    text: string;
    places: GroundedPlaceLink[];
    notice?: string;
  } | null>(null);
  const [briefingLoading, setBriefingLoading] = useState<boolean>(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);

  const [aiVibe, setAiVibe] = useState<WalkVibeBrief | null>(null);
  const [aiCurating, setAiCurating] = useState<boolean>(false);
  const [aiCurateError, setAiCurateError] = useState<string | null>(null);

  const [guideMessages, setGuideMessages] = useState<GuideMessage[]>([]);
  const [guideLoading, setGuideLoading] = useState<boolean>(false);

  // Deduplicate discovery calls using primitive key latch
  const lastDiscoveryKeyRef = useRef<string | null>(null);
  const inFlightDiscoveryRef = useRef<string | null>(null);
  const pendingSavedLoadRef = useRef<SavedWalk | null>(null);

  const centerKey = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}::${discoveryAttempt}`;
  const effectiveOrigin = startFromUserLocation && userLocation ? userLocation : null;

  // Observe browser geolocation permission status without prompting
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationPermission('unsupported');
      return;
    }
    let active = true;
    let statusObj: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (!active || !statusObj) return;
      if (
        statusObj.state === 'granted' ||
        statusObj.state === 'denied' ||
        statusObj.state === 'prompt'
      ) {
        setLocationPermission(statusObj.state);
      }
    };
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((res) => {
        if (!active) return;
        statusObj = res;
        handlePermChange();
        res.addEventListener('change', handlePermChange);
      })
      .catch(() => {
        // Browsers/iframes without Permissions API keep 'prompt' default
      });
    return () => {
      active = false;
      if (statusObj) statusObj.removeEventListener('change', handlePermChange);
    };
  }, []);

  useEffect(() => {
    if (!placesLib) return;
    if (lastDiscoveryKeyRef.current === centerKey) return;
    if (inFlightDiscoveryRef.current === centerKey) return;

    let cancelled = false;
    inFlightDiscoveryRef.current = centerKey;
    setDiscovering(true);
    setDiscoveryError(null);

    const { Place, SearchNearbyRankPreference } = placesLib;
    const radius = 2200;

    const runDiscovery = async () => {
      try {
        const [landmarksRes, cafesRes, viewpointsRes] = await Promise.all([
          Place.searchNearby({
            fields: [...PLACE_FIELDS],
            locationRestriction: { center, radius },
            includedPrimaryTypes: [
              'tourist_attraction',
              'museum',
              'historical_landmark',
              'art_gallery',
            ],
            maxResultCount: 10,
            rankPreference: SearchNearbyRankPreference.POPULARITY,
          }),
          Place.searchNearby({
            fields: [...PLACE_FIELDS],
            locationRestriction: { center, radius },
            includedPrimaryTypes: ['cafe', 'coffee_shop', 'bakery'],
            maxResultCount: 8,
            rankPreference: SearchNearbyRankPreference.POPULARITY,
          }),
          Place.searchByText({
            textQuery: 'scenic viewpoint overlook',
            fields: [...PLACE_FIELDS],
            locationBias: { center, radius },
            maxResultCount: 8,
          }),
        ]);

        if (cancelled) return;

        const seen = new Set<string>();
        const combined: TourPlace[] = [];

        const ingest = async (
          list: google.maps.places.Place[],
          category: TourCategory
        ) => {
          const normalizedList = await Promise.all(
            list.map((p) => normalizePlace(p, category))
          );
          for (const item of normalizedList) {
            if (item && !seen.has(item.id)) {
              seen.add(item.id);
              combined.push(item);
            }
          }
        };

        await ingest(landmarksRes.places ?? [], 'landmark');
        await ingest(cafesRes.places ?? [], 'cafe');
        await ingest(viewpointsRes.places ?? [], 'viewpoint');

        if (cancelled) return;

        lastDiscoveryKeyRef.current = centerKey;
        inFlightDiscoveryRef.current = null;
        setAllPlaces(combined);
        setDiscovering(false);

        if (userLocation) {
          const area = extractAreaLabelFromPlaces(combined, center);
          setDerivedAreaLabel(area);
        }

        if (pendingSavedLoadRef.current) {
          pendingSavedLoadRef.current = null;
          return;
        }

        const originForTour =
          startFromUserLocation && userLocation ? userLocation : null;
        const initialStops = buildSequencedTour(
          combined,
          center,
          config,
          originForTour
        );
        setStops(initialStops);
        setRouteSummary(null);
        setBriefing(null);
        setBriefingError(null);
        setAiVibe(null);
        setAiCurateError(null);
        setSelectedPlaceId(null);
        setFitTrigger((c) => c + 1);
      } catch (err) {
        if (cancelled) return;
        lastDiscoveryKeyRef.current = centerKey;
        inFlightDiscoveryRef.current = null;
        setDiscovering(false);
        const quotaHit = handleMapsError(err);
        console.error('Nearby place discovery failed:', err);
        setDiscoveryError(
          quotaHit
            ? 'Google Maps quota reached while searching nearby stops.'
            : 'Unable to load nearby places right now. Please try again.'
        );
      }
    };

    void runDiscovery();

    return () => {
      cancelled = true;
    };
    // Intentionally depend on primitive centerKey & placesLib to avoid re-fetching on config changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placesLib, centerKey]);

  const handleSelectStart = useCallback(
    (sel: { label: string; location: LatLngPoint }, fromGps = false) => {
      pendingSavedLoadRef.current = null;
      if (!fromGps) {
        setUserLocation(null);
        setDerivedAreaLabel(null);
      }
      setCityLabel(sel.label);
      setCenter(sel.location);
      setZoom(14);
      setSelectedPlaceId(null);
      setBriefing(null);
      setBriefingError(null);
      setAiVibe(null);
      setAiCurateError(null);
      setGuideMessages([]);
      setRouteSummary(null);
      setRouteError(null);
    },
    []
  );

  const handleUseCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationPermission('unsupported');
      setDiscoveryError('Geolocation is not supported in this browser.');
      return;
    }
    setLocating(true);
    setDiscoveryError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setLocating(false);
        setLocationPermission('granted');
        setUserLocation(coords);
        setStartFromUserLocation(true);
        setDerivedAreaLabel(null);
        setLocationPromptDismissed(false);
        handleSelectStart(
          {
            label: 'Your location',
            location: coords,
          },
          true
        );
      },
      (geoErr) => {
        setLocating(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setLocationPermission('denied');
          setDiscoveryError(null);
        } else {
          setDiscoveryError(
            'Could not determine your location right now. Try searching a neighborhood or picking a city.'
          );
        }
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  }, [handleSelectStart]);

  const handleStopSharingLocation = useCallback(() => {
    setUserLocation(null);
    setDerivedAreaLabel(null);
    setStartFromUserLocation(false);
    setLocationPromptDismissed(true);
    setRouteSummary(null);
    setCityLabel(DEFAULT_ANCHOR.label);
    setCenter(DEFAULT_ANCHOR.center);
  }, []);

  const handleToggleStartFromUserLocation = useCallback(
    (next: boolean) => {
      setStartFromUserLocation(next);
      const nextOrigin = next && userLocation ? userLocation : null;
      setStops((curr) =>
        computeStopSchedule(curr, config.startTimeMinutes, config.pace, [], nextOrigin)
      );
      setRouteSummary(null);
      setFitTrigger((c) => c + 1);
    },
    [userLocation, config.startTimeMinutes, config.pace]
  );

  const handleChangeConfig = useCallback(
    (patch: Partial<TourConfig>) => {
      setConfig((prev) => {
        const next = { ...prev, ...patch };
        // If only startTime changed, update schedule without reshuffling stops
        if (
          Object.keys(patch).length === 1 &&
          patch.startTimeMinutes !== undefined
        ) {
          setStops((curr) =>
            computeStopSchedule(
              curr,
              next.startTimeMinutes,
              next.pace,
              routeSummary?.legs ?? [],
              effectiveOrigin
            )
          );
        } else if (allPlaces.length > 0) {
          const sequenced = buildSequencedTour(
            allPlaces,
            center,
            next,
            effectiveOrigin
          );
          setStops(sequenced);
          setRouteSummary(null);
          setBriefing(null);
          setAiVibe(null);
          setAiCurateError(null);
          setFitTrigger((c) => c + 1);
        }
        return next;
      });
    },
    [allPlaces, center, routeSummary, effectiveOrigin]
  );

  const handleReoptimize = useCallback(() => {
    if (allPlaces.length === 0) return;
    const sequenced = buildSequencedTour(
      allPlaces,
      center,
      config,
      effectiveOrigin
    );
    setStops(sequenced);
    setRouteSummary(null);
    setBriefing(null);
    setAiVibe(null);
    setAiCurateError(null);
    setSelectedPlaceId(null);
    setFitTrigger((c) => c + 1);
  }, [allPlaces, center, config, effectiveOrigin]);

  const handleRouteComputed = useCallback(
    (summary: RouteSummary | null) => {
      setRouteSummary(summary);
      if (summary) {
        setStops((curr) =>
          computeStopSchedule(
            curr,
            config.startTimeMinutes,
            config.pace,
            summary.legs,
            effectiveOrigin
          )
        );
      }
    },
    [config.startTimeMinutes, config.pace, effectiveOrigin]
  );

  const handleMoveStop = useCallback(
    (index: number, direction: -1 | 1) => {
      setStops((curr) => {
        const target = index + direction;
        if (target < 0 || target >= curr.length) return curr;
        const copy = [...curr];
        const [moved] = copy.splice(index, 1);
        copy.splice(target, 0, moved);
        return computeStopSchedule(
          copy,
          config.startTimeMinutes,
          config.pace,
          [],
          effectiveOrigin
        );
      });
      setRouteSummary(null);
      setBriefing(null);
    },
    [config.startTimeMinutes, config.pace, effectiveOrigin]
  );

  const handleChangeDwell = useCallback(
    (index: number, delta: number) => {
      setStops((curr) => {
        const copy = curr.map((s, i) =>
          i === index
            ? { ...s, dwellMinutes: Math.min(90, Math.max(10, s.dwellMinutes + delta)) }
            : s
        );
        return computeStopSchedule(
          copy,
          config.startTimeMinutes,
          config.pace,
          routeSummary?.legs ?? [],
          effectiveOrigin
        );
      });
    },
    [config.startTimeMinutes, config.pace, routeSummary, effectiveOrigin]
  );

  const handleRemoveStop = useCallback(
    (placeId: string) => {
      setStops((curr) =>
        computeStopSchedule(
          curr.filter((s) => s.place.id !== placeId),
          config.startTimeMinutes,
          config.pace,
          [],
          effectiveOrigin
        )
      );
      setRouteSummary(null);
      setBriefing(null);
      if (selectedPlaceId === placeId) setSelectedPlaceId(null);
    },
    [config.startTimeMinutes, config.pace, selectedPlaceId, effectiveOrigin]
  );

  const handleAddPlace = useCallback(
    (place: TourPlace) => {
      setStops((curr) => {
        if (curr.some((s) => s.place.id === place.id)) return curr;
        const next: TourStop[] = [
          ...curr,
          { place, dwellMinutes: DEFAULT_DWELL_BY_CATEGORY[place.category] },
        ];
        return computeStopSchedule(
          next,
          config.startTimeMinutes,
          config.pace,
          [],
          effectiveOrigin
        );
      });
      setRouteSummary(null);
      setBriefing(null);
      setAllPlaces((prev) =>
        prev.some((p) => p.id === place.id) ? prev : [...prev, place]
      );
    },
    [config.startTimeMinutes, config.pace, effectiveOrigin]
  );

  const handleAddCustomPlaceId = useCallback(
    async (placeId: string) => {
      if (!placesLib) return;
      try {
        const raw = new placesLib.Place({ id: placeId });
        await raw.fetchFields({
          fields: [...PLACE_FIELDS, 'types'],
        });
        const cat = classifyPlace(raw);
        const normalized = await normalizePlace(raw, cat);
        if (normalized) {
          handleAddPlace(normalized);
          setSelectedPlaceId(normalized.id);
          setActiveTab('itinerary');
        }
      } catch (err) {
        handleMapsError(err);
        console.error('Failed to fetch custom place:', err);
      }
    },
    [placesLib, handleAddPlace]
  );

  const handleSwapStop = useCallback(
    (index: number, replacement: TourPlace) => {
      setStops((curr) => {
        const copy = curr.map((s, i) =>
          i === index ? { ...s, place: replacement } : s
        );
        return computeStopSchedule(
          copy,
          config.startTimeMinutes,
          config.pace,
          [],
          effectiveOrigin
        );
      });
      setRouteSummary(null);
      setBriefing(null);
      setSelectedPlaceId(replacement.id);
    },
    [config.startTimeMinutes, config.pace, effectiveOrigin]
  );

  const handleSaveWalk = useCallback(() => {
    if (stops.length === 0) return;
    const dwellByPlaceId: Record<string, number> = {};
    for (const s of stops) {
      dwellByPlaceId[s.place.id] = s.dwellMinutes;
    }
    const saveLabel =
      userLocation && derivedAreaLabel ? derivedAreaLabel : cityLabel;
    const newWalk: SavedWalk = {
      id: `${Date.now()}`,
      title: `${saveLabel} walk`,
      cityLabel: saveLabel,
      center,
      placeIds: stops.map((s) => s.place.id),
      dwellByPlaceId,
      timeBudgetMinutes: config.timeBudgetMinutes,
      pace: config.pace,
      startTimeMinutes: config.startTimeMinutes,
      savedAt: new Date().toISOString(),
    };
    setSavedWalks((prev) => {
      const next = [newWalk, ...prev].slice(0, 20);
      persistSavedWalks(next);
      return next;
    });
    setSavedJustNow(true);
    window.setTimeout(() => setSavedJustNow(false), 2000);
  }, [stops, cityLabel, center, config, userLocation, derivedAreaLabel]);

  const handleLoadSavedWalk = useCallback(
    async (walk: SavedWalk) => {
      if (!placesLib) return;
      setLoadingWalkId(walk.id);
      try {
        const fetched = await Promise.all(
          walk.placeIds.map(async (id) => {
            const raw = new placesLib.Place({ id });
            await raw.fetchFields({ fields: [...PLACE_FIELDS, 'types'] });
            return normalizePlace(raw, classifyPlace(raw));
          })
        );
        const validStops: TourStop[] = fetched
          .filter((p): p is TourPlace => p !== null)
          .map((place) => ({
            place,
            dwellMinutes:
              walk.dwellByPlaceId[place.id] ??
              DEFAULT_DWELL_BY_CATEGORY[place.category],
          }));

        if (validStops.length === 0) return;

        const nextKey = `${walk.center.lat.toFixed(4)},${walk.center.lng.toFixed(4)}`;
        const currKey = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}`;
        pendingSavedLoadRef.current = nextKey !== currKey ? walk : null;
        setUserLocation(null);
        setDerivedAreaLabel(null);
        setCityLabel(walk.cityLabel);
        setCenter(walk.center);
        setConfig((prev) => ({
          ...prev,
          timeBudgetMinutes: walk.timeBudgetMinutes,
          pace: walk.pace,
          startTimeMinutes: walk.startTimeMinutes,
        }));
        setStops(
          computeStopSchedule(validStops, walk.startTimeMinutes, walk.pace, [])
        );
        setRouteSummary(null);
        setBriefing(null);
        setAiVibe(null);
        setAiCurateError(null);
        setActiveTab('itinerary');
        setFitTrigger((c) => c + 1);
      } catch (err) {
        handleMapsError(err);
        console.error('Failed to re-hydrate saved walk:', err);
        setDiscoveryError('Unable to refresh one or more saved stops from Google Maps.');
      } finally {
        setLoadingWalkId(null);
      }
    },
    [placesLib, center]
  );

  const handleDeleteSavedWalk = useCallback((walkId: string) => {
    setSavedWalks((prev) => {
      const next = prev.filter((w) => w.id !== walkId);
      persistSavedWalks(next);
      return next;
    });
  }, []);

  const handleAiCurateWalk = useCallback(async () => {
    if (allPlaces.length === 0) return;
    setAiCurating(true);
    setAiCurateError(null);
    setBriefing(null);
    setBriefingError(null);
    try {
      const originPt = effectiveOrigin ?? center;
      const distFromStart = (p: LatLngPoint) => {
        const dx = (p.lat - originPt.lat) * 111320;
        const dy = (p.lng - originPt.lng) * 111320 * Math.cos((originPt.lat * Math.PI) / 180);
        return Math.round(Math.sqrt(dx * dx + dy * dy) * 1.25);
      };

      const res = await fetch('/api/curate-walk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityLabel: userLocation && derivedAreaLabel ? derivedAreaLabel : cityLabel,
          startFromUserLocation: Boolean(effectiveOrigin),
          totalMinutes: config.timeBudgetMinutes,
          pace: config.pace,
          startTimeMinutes: config.startTimeMinutes,
          startTimeLabel: formatClock(config.startTimeMinutes),
          includeCategories: config.includeCategories,
          openOnly: config.openOnly,
          availablePlaces: allPlaces.slice(0, 28).map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            primaryTypeLabel: p.primaryTypeLabel,
            rating: p.rating,
            userRatingCount: p.userRatingCount,
            isOpenNow: p.isOpenNow,
            address: p.address,
            editorialSummary: p.editorialSummary,
            googleMapsURI: p.googleMapsURI,
            distFromStartMeters: distFromStart(p.location),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiCurateError(data?.error || 'Could not plan your walk with AI right now.');
        return;
      }

      const byId = new Map(allPlaces.map((p) => [p.id, p]));
      const curatedStops: TourStop[] = [];
      for (const s of Array.isArray(data.stops) ? data.stops : []) {
        const place = byId.get(s.placeId);
        if (!place) continue;
        curatedStops.push({
          place,
          dwellMinutes: typeof s.dwellMinutes === 'number' ? s.dwellMinutes : DEFAULT_DWELL_BY_CATEGORY[place.category],
          note: typeof s.note === 'string' && s.note ? s.note : undefined,
          lookFor: typeof s.lookFor === 'string' && s.lookFor ? s.lookFor : undefined,
        });
      }

      if (curatedStops.length === 0) {
        setAiCurateError('AI could not pick matching nearby stops. Try again.');
        return;
      }

      const scheduled = computeStopSchedule(
        curatedStops,
        config.startTimeMinutes,
        config.pace,
        [],
        effectiveOrigin
      );
      setStops(scheduled);
      setRouteSummary(null);
      setSelectedPlaceId(null);
      setAiVibe({
        title: typeof data.title === 'string' ? data.title : 'Curated Walk',
        feelingSummary: typeof data.feelingSummary === 'string' ? data.feelingSummary : '',
        settingsNote: typeof data.settingsNote === 'string' ? data.settingsNote : '',
        iconicSpot: data.iconicSpot,
        sceneryHighlight: typeof data.sceneryHighlight === 'string' ? data.sceneryHighlight : '',
        whatToLookFor: Array.isArray(data.whatToLookFor) ? data.whatToLookFor : [],
        places: Array.isArray(data.places) ? data.places : [],
      });
      setFitTrigger((c) => c + 1);
    } catch {
      setAiCurateError('Network error while asking AI to plan your walk.');
    } finally {
      setAiCurating(false);
    }
  }, [allPlaces, center, effectiveOrigin, userLocation, derivedAreaLabel, cityLabel, config]);

  const handleGenerateBriefing = useCallback(async () => {
    if (stops.length === 0) return;
    setBriefingLoading(true);
    setBriefingError(null);
    try {
      const stopIds = new Set(stops.map((s) => s.place.id));
      const res = await fetch('/api/briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityLabel: userLocation && derivedAreaLabel ? derivedAreaLabel : cityLabel,
          totalMinutes: config.timeBudgetMinutes,
          pace: config.pace,
          startTimeLabel: formatClock(config.startTimeMinutes),
          includeCategories: config.includeCategories,
          openOnly: config.openOnly,
          distanceKm: (routeSummary?.totalDistanceMeters ?? 0) / 1000,
          stops: stops.map((s) => ({
            name: s.place.name,
            category: s.place.category,
            primaryTypeLabel: s.place.primaryTypeLabel,
            etaLabel: s.etaMinutes != null ? formatClock(s.etaMinutes) : '',
            dwellMinutes: s.dwellMinutes,
            address: s.place.address,
            rating: s.place.rating,
            userRatingCount: s.place.userRatingCount,
            isOpenNow: s.place.isOpenNow,
            editorialSummary: s.place.editorialSummary,
            googleMapsURI: s.place.googleMapsURI,
          })),
          nearbyPlaces: allPlaces
            .filter((p) => !stopIds.has(p.id))
            .slice(0, 10)
            .map((p) => ({
              name: p.name,
              category: p.category,
              primaryTypeLabel: p.primaryTypeLabel,
              address: p.address,
              rating: p.rating,
              userRatingCount: p.userRatingCount,
              isOpenNow: p.isOpenNow,
              editorialSummary: p.editorialSummary,
              googleMapsURI: p.googleMapsURI,
            })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBriefingError(data?.error || 'Could not generate route notes.');
        return;
      }
      setBriefing({
        text: data.text || '',
        places: Array.isArray(data.places) ? data.places : [],
        notice: typeof data.notice === 'string' ? data.notice : undefined,
      });
    } catch {
      setBriefingError('Network error while generating route notes.');
    } finally {
      setBriefingLoading(false);
    }
  }, [stops, allPlaces, cityLabel, userLocation, derivedAreaLabel, config, routeSummary]);

  const handleSendGuideMessage = useCallback(
    async (question: string) => {
      const userMsg: GuideMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: question,
        timestamp: Date.now(),
      };
      setGuideMessages((prev) => [...prev, userMsg]);
      setGuideLoading(true);
      try {
        const stopIds = new Set(stops.map((s) => s.place.id));
        const res = await fetch('/api/tour-guide', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question,
            cityLabel: userLocation && derivedAreaLabel ? derivedAreaLabel : cityLabel,
            totalMinutes: config.timeBudgetMinutes,
            pace: config.pace,
            startTimeLabel: formatClock(config.startTimeMinutes),
            includeCategories: config.includeCategories,
            openOnly: config.openOnly,
            stops: stops.map((s) => ({
              name: s.place.name,
              category: s.place.category,
              primaryTypeLabel: s.place.primaryTypeLabel,
              etaLabel: s.etaMinutes != null ? formatClock(s.etaMinutes) : '',
              dwellMinutes: s.dwellMinutes,
              address: s.place.address,
              rating: s.place.rating,
              userRatingCount: s.place.userRatingCount,
              isOpenNow: s.place.isOpenNow,
              editorialSummary: s.place.editorialSummary,
              googleMapsURI: s.place.googleMapsURI,
            })),
            nearbyPlaces: allPlaces
              .filter((p) => !stopIds.has(p.id))
              .slice(0, 16)
              .map((p) => ({
                name: p.name,
                category: p.category,
                primaryTypeLabel: p.primaryTypeLabel,
                address: p.address,
                rating: p.rating,
                userRatingCount: p.userRatingCount,
                isOpenNow: p.isOpenNow,
                editorialSummary: p.editorialSummary,
                googleMapsURI: p.googleMapsURI,
              })),
            history: guideMessages.slice(-6).map((m) => ({
              role: m.role,
              text: m.text,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setGuideMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: data?.error || 'Unable to answer right now. Please try again.',
              error: true,
              timestamp: Date.now(),
            },
          ]);
          return;
        }
        setGuideMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.text || '',
            places: Array.isArray(data.places) ? data.places : [],
            notice: typeof data.notice === 'string' ? data.notice : undefined,
            timestamp: Date.now(),
          },
        ]);
      } catch {
        setGuideMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: 'Unable to reach the tour guide service right now.',
            error: true,
            timestamp: Date.now(),
          },
        ]);
      } finally {
        setGuideLoading(false);
      }
    },
    [cityLabel, userLocation, derivedAreaLabel, config, stops, allPlaces, guideMessages]
  );

  const inTourIds = useMemo(() => new Set(stops.map((s) => s.place.id)), [stops]);
  const topActionUrl =
    stops.length > 0 ? buildGoogleMapsDirectionsUrl(stops, effectiveOrigin) : null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-white">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="flex shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-5 py-3 lg:px-6">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('itinerary');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Promenade
        </a>

        <nav className="flex items-center gap-5 overflow-x-auto text-sm font-medium">
          {(
            [
              { id: 'itinerary', label: 'Itinerary' },
              { id: 'explore', label: 'Explore' },
              { id: 'guide', label: 'Guide' },
              { id: 'saved', label: 'Saved' },
            ] as Array<{ id: ActiveTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                if (item.id === 'explore') setShowNearbyPins(true);
                setMobileView('list');
              }}
              className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {item.label}
              {activeTab === item.id && (
                <span className="absolute -bottom-[13px] left-0 right-0 h-0.5 bg-emerald-900" />
              )}
            </button>
          ))}
        </nav>

        <div className="hidden sm:flex items-center shrink-0">
          {topActionUrl ? (
            <a
              href={topActionUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-950 whitespace-nowrap shrink-0"
            >
              Start Walk
            </a>
          ) : (
            <button
              type="button"
              onClick={handleReoptimize}
              disabled={discovering}
              className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-950 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Build Walk
            </button>
          )}
        </div>
      </header>

      {/* Mobile List / Map Switcher */}
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-slate-50 p-1.5 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileView('list')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
            mobileView === 'list'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600'
          }`}
        >
          <List className="h-3.5 w-3.5" />
          Plan
        </button>
        <button
          type="button"
          onClick={() => setMobileView('map')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
            mobileView === 'map'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600'
          }`}
        >
          <MapIcon className="h-3.5 w-3.5" />
          Map
        </button>
      </div>

      {/* Main Split Workspace */}
      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[460px_1fr]">
        {/* Left Sidebar Panel */}
        <aside
          className={`min-h-0 flex-col border-r border-slate-200 bg-white lg:flex ${
            mobileView === 'list' ? 'flex' : 'hidden'
          } ${activeTab === 'guide' ? 'overflow-hidden' : 'panel-scroll overflow-y-auto'}`}
        >
          {activeTab === 'itinerary' && (
            <ItineraryPanel
              cityLabel={cityLabel}
              center={center}
              config={config}
              stops={stops}
              allPlaces={allPlaces}
              routeSummary={routeSummary}
              routeError={routeError}
              discovering={discovering}
              discoveryError={discoveryError}
              locating={locating}
              userLocation={userLocation}
              derivedAreaLabel={derivedAreaLabel}
              startFromUserLocation={startFromUserLocation}
              locationPermission={locationPermission}
              locationPromptDismissed={locationPromptDismissed}
              onDismissLocationPrompt={() => setLocationPromptDismissed(true)}
              onToggleStartFromUserLocation={handleToggleStartFromUserLocation}
              onStopSharingLocation={handleStopSharingLocation}
              selectedPlaceId={selectedPlaceId}
              onSelectPlace={(id) => {
                setSelectedPlaceId(id);
              }}
              onHoverPlace={setHoveredPlaceId}
              onSelectStart={handleSelectStart}
              onUseCurrentLocation={handleUseCurrentLocation}
              onChangeConfig={handleChangeConfig}
              onReoptimize={handleReoptimize}
              onRetryDiscovery={() => {
                lastDiscoveryKeyRef.current = null;
                setDiscoveryAttempt((a) => a + 1);
              }}
              onMoveStop={handleMoveStop}
              onChangeDwell={handleChangeDwell}
              onRemoveStop={handleRemoveStop}
              onSwapStop={handleSwapStop}
              onSaveWalk={handleSaveWalk}
              savedJustNow={savedJustNow}
              briefing={briefing}
              briefingLoading={briefingLoading}
              briefingError={briefingError}
              onGenerateBriefing={() => void handleGenerateBriefing()}
              aiVibe={aiVibe}
              aiCurating={aiCurating}
              aiCurateError={aiCurateError}
              onAiCurateWalk={() => void handleAiCurateWalk()}
            />
          )}

          {activeTab === 'explore' && (
            <ExplorePanel
              center={center}
              places={allPlaces}
              inTourIds={inTourIds}
              loading={discovering}
              onAddPlace={handleAddPlace}
              onRemovePlace={handleRemoveStop}
              onSelectPlaceOnMap={(id) => {
                setSelectedPlaceId(id);
                setShowNearbyPins(true);
                setMobileView('map');
              }}
              onAddCustomPlaceId={(placeId) => void handleAddCustomPlaceId(placeId)}
            />
          )}

          {activeTab === 'guide' && (
            <GuidePanel
              cityLabel={cityLabel}
              center={center}
              stops={stops}
              timeBudgetMinutes={config.timeBudgetMinutes}
              messages={guideMessages}
              onSendMessage={handleSendGuideMessage}
              loading={guideLoading}
            />
          )}

          {activeTab === 'saved' && (
            <SavedPanel
              savedWalks={savedWalks}
              onLoadWalk={(walk) => void handleLoadSavedWalk(walk)}
              onDeleteWalk={handleDeleteSavedWalk}
              loadingWalkId={loadingWalkId}
            />
          )}
        </aside>

        {/* Right Interactive Google Map */}
        <section
          aria-label="Interactive walking tour map"
          className={`min-h-[420px] h-full w-full lg:block ${
            mobileView === 'map' ? 'block' : 'hidden'
          }`}
        >
          <TourMap
            center={center}
            zoom={zoom}
            stops={stops}
            nearbyPlaces={allPlaces}
            userLocation={userLocation}
            startFromUserLocation={startFromUserLocation}
            showNearbyPins={showNearbyPins}
            onToggleNearbyPins={() => setShowNearbyPins((v) => !v)}
            selectedPlaceId={selectedPlaceId}
            hoveredPlaceId={hoveredPlaceId}
            onSelectPlace={setSelectedPlaceId}
            onAddPlace={handleAddPlace}
            onRemovePlace={handleRemoveStop}
            onRouteComputed={handleRouteComputed}
            onRouteError={setRouteError}
            fitTrigger={fitTrigger}
          />
        </section>
      </main>
    </div>
  );
};

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  useEffect(() => {
    const eventName = getQuotaEventName();
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener(eventName, onQuota);
    return () => window.removeEventListener(eventName, onQuota);
  }, []);

  if (!MAPS_API_KEY) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 px-6 text-center">
        <div className="max-w-md space-y-2 rounded-xl border border-slate-200 bg-white p-6">
          <h1 className="font-display text-xl font-semibold text-slate-900">
            Promenade
          </h1>
          <p className="text-sm text-slate-600">
            Google Maps is not configured for this workspace yet. Enable Google Maps Platform to load live landmarks, cafes, viewpoints, and walking routes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm shrink-0">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <APIProvider
        apiKey={MAPS_API_KEY}
        libraries={['places', 'routes', 'marker']}
        language="en"
        region="US"
      >
        <PromenadeWorkspace />
      </APIProvider>
    </div>
  );
}
