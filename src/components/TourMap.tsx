import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Coffee,
  ExternalLink,
  Eye,
  Landmark,
  Maximize2,
  Mountain,
  Plus,
  Trash2,
} from 'lucide-react';
import { CATEGORY_COLORS, CATEGORY_LABELS, USER_ORIGIN_ID } from '../lib/tourPlanner';
import { handleMapsError } from '../lib/quota';
import type {
  LatLngPoint,
  RouteLegSummary,
  RouteSummary,
  TourPlace,
  TourStop,
} from '../types/tour';

type ComputeRoutesPromise = ReturnType<
  typeof google.maps.routes.Route.computeRoutes
>;

interface TourMapProps {
  center: LatLngPoint;
  zoom: number;
  stops: TourStop[];
  nearbyPlaces: TourPlace[];
  userLocation: LatLngPoint | null;
  startFromUserLocation: boolean;
  showNearbyPins: boolean;
  onToggleNearbyPins: () => void;
  selectedPlaceId: string | null;
  hoveredPlaceId: string | null;
  onSelectPlace: (placeId: string | null) => void;
  onAddPlace: (place: TourPlace) => void;
  onRemovePlace: (placeId: string) => void;
  onRouteComputed: (summary: RouteSummary | null) => void;
  onRouteError: (message: string | null) => void;
  fitTrigger: number;
}

const CategoryIcon: React.FC<{ category: TourPlace['category']; className?: string }> = ({
  category,
  className = 'h-3.5 w-3.5',
}) => {
  if (category === 'cafe') return <Coffee className={className} />;
  if (category === 'viewpoint') return <Mountain className={className} />;
  return <Landmark className={className} />;
};

interface StopMarkerProps {
  stop: TourStop;
  index: number;
  isSelected: boolean;
  isHovered: boolean;
  onClick: () => void;
  onCloseInfo: () => void;
  onRemove: () => void;
}

const StopMarker: React.FC<StopMarkerProps> = ({
  stop,
  index,
  isSelected,
  isHovered,
  onClick,
  onCloseInfo,
  onRemove,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const color = CATEGORY_COLORS[stop.place.category];
  const active = isSelected || isHovered;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={stop.place.location}
        title={`${index + 1}. ${stop.place.name}`}
        zIndex={active ? 50 : 20 + (10 - index)}
        onClick={onClick}
      >
        <div
          className={`flex h-8 w-8 items-center justify-center rounded-full border-2 border-white font-mono text-xs font-semibold text-white shadow-md transition-transform duration-150 ${
            active ? 'scale-125 ring-4 ring-emerald-900/20' : 'hover:scale-110'
          }`}
          style={{ backgroundColor: color }}
        >
          {index + 1}
        </div>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={270}
          onCloseClick={onCloseInfo}
        >
          <div className="p-0.5 text-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] font-medium text-slate-500">
                  Stop {String(index + 1).padStart(2, '0')} · {CATEGORY_LABELS[stop.place.category]}
                </p>
                <h4 className="mt-0.5 text-sm font-semibold leading-snug text-slate-900">
                  {stop.place.name}
                </h4>
              </div>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              {stop.place.rating != null && (
                <span className="font-mono tabular-nums font-medium text-slate-800">
                  {stop.place.rating.toFixed(1)}
                </span>
              )}
              {stop.place.userRatingCount != null && (
                <span className="text-slate-400 tabular-nums">
                  ({stop.place.userRatingCount.toLocaleString()})
                </span>
              )}
              {stop.place.isOpenNow === true && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-800 font-medium">Open now</span>
                </>
              )}
              {stop.place.isOpenNow === false && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 font-medium">Closed now</span>
                </>
              )}
            </div>

            {stop.place.address && (
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                {stop.place.address}
              </p>
            )}

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={onRemove}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition-colors hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
              {stop.place.googleMapsURI && (
                <a
                  href={stop.place.googleMapsURI}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-900 hover:underline"
                >
                  Google Maps
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

interface NearbyMarkerProps {
  place: TourPlace;
  isSelected: boolean;
  onClick: () => void;
  onCloseInfo: () => void;
  onAdd: () => void;
}

const NearbyMarker: React.FC<NearbyMarkerProps> = ({
  place,
  isSelected,
  onClick,
  onCloseInfo,
  onAdd,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const color = CATEGORY_COLORS[place.category];

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.location}
        title={place.name}
        zIndex={isSelected ? 40 : 5}
        onClick={onClick}
      >
        <div
          className={`flex h-6 w-6 items-center justify-center rounded-full border border-white bg-white shadow-sm transition-transform duration-150 ${
            isSelected ? 'scale-125 ring-2 ring-emerald-900/25' : 'opacity-85 hover:opacity-100 hover:scale-110'
          }`}
          style={{ color }}
        >
          <CategoryIcon category={place.category} className="h-3.5 w-3.5" />
        </div>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={onCloseInfo}
        >
          <div className="p-0.5 text-slate-900">
            <p className="text-[11px] font-medium text-slate-500">
              Nearby · {CATEGORY_LABELS[place.category]}
            </p>
            <h4 className="mt-0.5 text-sm font-semibold leading-snug text-slate-900">
              {place.name}
            </h4>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
              {place.rating != null && (
                <span className="font-mono tabular-nums font-medium text-slate-800">
                  {place.rating.toFixed(1)}
                </span>
              )}
              {place.isOpenNow === true && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-800 font-medium">Open now</span>
                </>
              )}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={onAdd}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-emerald-950"
              >
                <Plus className="h-3 w-3" />
                Add to walk
              </button>
              {place.googleMapsURI && (
                <a
                  href={place.googleMapsURI}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-emerald-900 hover:underline"
                >
                  Details
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

interface WalkingRouteLayerProps {
  stops: TourStop[];
  startOrigin: LatLngPoint | null;
  onRouteComputed: (summary: RouteSummary | null) => void;
  onRouteError: (message: string | null) => void;
  fitTrigger: number;
}

const WalkingRouteLayer: React.FC<WalkingRouteLayerProps> = ({
  stops,
  startOrigin,
  onRouteComputed,
  onRouteError,
  fitTrigger,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastBoundsRef = useRef<google.maps.LatLngBounds | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ComputeRoutesPromise;
  } | null>(null);
  const stopsRef = useRef(stops);
  const startOriginRef = useRef(startOrigin);
  const onRouteComputedRef = useRef(onRouteComputed);
  const onRouteErrorRef = useRef(onRouteError);

  useEffect(() => {
    stopsRef.current = stops;
    startOriginRef.current = startOrigin;
    onRouteComputedRef.current = onRouteComputed;
    onRouteErrorRef.current = onRouteError;
  });

  // Primitive serialized key to avoid effect loops
  const startOriginKey = startOrigin
    ? `${startOrigin.lat.toFixed(5)},${startOrigin.lng.toFixed(5)}`
    : '';
  const routeKey = useMemo(
    () =>
      [
        startOriginKey ? `USER@${startOriginKey}` : '',
        ...stops.map(
          (s) =>
            `${s.place.id}@${s.place.location.lat.toFixed(5)},${s.place.location.lng.toFixed(5)}`
        ),
      ]
        .filter(Boolean)
        .join('|'),
    [stops, startOriginKey]
  );

  // Manual fit trigger
  useEffect(() => {
    if (!map || fitTrigger === 0) return;
    if (lastBoundsRef.current) {
      map.fitBounds(lastBoundsRef.current, { top: 48, right: 48, bottom: 56, left: 48 });
    }
  }, [map, fitTrigger]);

  useEffect(() => {
    if (!map || !routesLib) return;

    const currentStops = stopsRef.current;
    const currentOrigin = startOriginRef.current;
    const minNeeded = currentOrigin ? 1 : 2;
    if (currentStops.length < minNeeded) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      lastBoundsRef.current = null;
      onRouteComputedRef.current(null);
      onRouteErrorRef.current(null);

      if (currentStops.length === 1) {
        map.panTo(currentStops[0].place.location);
        map.setZoom(15);
      }
      return;
    }

    if (lastFetchedKeyRef.current === routeKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ComputeRoutesPromise;

    if (inFlightRef.current?.key === routeKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const origin = currentOrigin ?? currentStops[0].place.location;
      const destination = currentStops[currentStops.length - 1].place.location;
      const intermediates = (
        currentOrigin ? currentStops.slice(0, -1) : currentStops.slice(1, -1)
      ).map((s) => ({
        location: s.place.location,
      }));

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin,
        destination,
        ...(intermediates.length > 0 ? { intermediates } : {}),
        travelMode: 'WALKING',
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };

      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: routeKey, promise: activePromise };
    }

    onRouteErrorRef.current(null);

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === routeKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = routeKey;

        if (!routes || routes.length === 0) {
          onRouteComputedRef.current(null);
          onRouteErrorRef.current('Could not calculate a walking path for these stops.');
          return;
        }

        const primaryRoute = routes[0];
        const haloLines = primaryRoute.createPolylines();
        const mainLines = primaryRoute.createPolylines();

        haloLines.forEach((poly) => {
          poly.setOptions({
            strokeColor: '#FFFFFF',
            strokeWeight: 9,
            strokeOpacity: 0.92,
            zIndex: 1,
          });
          poly.setMap(map);
        });

        mainLines.forEach((poly) => {
          poly.setOptions({
            strokeColor: '#0F5132',
            strokeWeight: 4.5,
            strokeOpacity: 0.95,
            zIndex: 2,
          });
          poly.setMap(map);
        });

        polylinesRef.current = [...haloLines, ...mainLines];

        if (primaryRoute.viewport) {
          lastBoundsRef.current = primaryRoute.viewport;
          map.fitBounds(primaryRoute.viewport, { top: 48, right: 48, bottom: 56, left: 48 });
        }

        const rawLegs = primaryRoute.legs ?? [];
        const latestStops = stopsRef.current;
        const latestOrigin = startOriginRef.current;
        const legs: RouteLegSummary[] = rawLegs.map((leg, i) => {
          if (latestOrigin) {
            return {
              distanceMeters: leg.distanceMeters ?? 0,
              durationSeconds: Math.round((leg.durationMillis ?? 0) / 1000),
              fromPlaceId: i === 0 ? USER_ORIGIN_ID : latestStops[i - 1]?.place.id ?? '',
              toPlaceId: latestStops[i]?.place.id ?? '',
            };
          }
          return {
            distanceMeters: leg.distanceMeters ?? 0,
            durationSeconds: Math.round((leg.durationMillis ?? 0) / 1000),
            fromPlaceId: latestStops[i]?.place.id ?? '',
            toPlaceId: latestStops[i + 1]?.place.id ?? '',
          };
        });

        onRouteComputedRef.current({
          totalDistanceMeters: primaryRoute.distanceMeters ?? 0,
          totalDurationSeconds: Math.round((primaryRoute.durationMillis ?? 0) / 1000),
          legs,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === routeKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = routeKey;
        console.error('Error computing walking route:', err);
        const quotaHit = handleMapsError(err);
        onRouteComputedRef.current(null);
        onRouteErrorRef.current(
          quotaHit
            ? 'Walking route calculation paused because the Maps quota was reached.'
            : 'Unable to calculate the walking route right now. Estimated walking times are shown.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, routeKey]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

interface MapViewportSyncProps {
  center: LatLngPoint;
  zoom: number;
  hasRoute: boolean;
}

const MapViewportSync: React.FC<MapViewportSyncProps> = ({ center, zoom, hasRoute }) => {
  const map = useMap();
  const prevCenterKey = useRef<string>('');

  useEffect(() => {
    if (!map) return;
    const key = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}`;
    if (prevCenterKey.current && prevCenterKey.current !== key && !hasRoute) {
      map.panTo(center);
      map.setZoom(zoom);
    } else if (!prevCenterKey.current) {
      map.panTo(center);
      map.setZoom(zoom);
    }
    prevCenterKey.current = key;
  }, [map, center.lat, center.lng, zoom, hasRoute]);

  return null;
};

export const TourMap: React.FC<TourMapProps> = ({
  center,
  zoom,
  stops,
  nearbyPlaces,
  userLocation,
  startFromUserLocation,
  showNearbyPins,
  onToggleNearbyPins,
  selectedPlaceId,
  hoveredPlaceId,
  onSelectPlace,
  onAddPlace,
  onRemovePlace,
  onRouteComputed,
  onRouteError,
  fitTrigger,
}) => {
  const [localFit, setLocalFit] = useState(0);
  const stopIds = useMemo(() => new Set(stops.map((s) => s.place.id)), [stops]);
  const effectiveOrigin = startFromUserLocation && userLocation ? userLocation : null;

  const unscheduledNearby = useMemo(
    () => (showNearbyPins ? nearbyPlaces.filter((p) => !stopIds.has(p.id)) : []),
    [nearbyPlaces, showNearbyPins, stopIds]
  );

  return (
    <div className="relative h-full w-full min-h-[420px] bg-slate-100">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={center}
        defaultZoom={zoom}
        gestureHandling="greedy"
        mapTypeControl={false}
        streetViewControl={false}
        fullscreenControl={false}
        clickableIcons={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
        onClick={() => onSelectPlace(null)}
      >
        <MapViewportSync
          center={center}
          zoom={zoom}
          hasRoute={effectiveOrigin ? stops.length >= 1 : stops.length >= 2}
        />

        <WalkingRouteLayer
          stops={stops}
          startOrigin={effectiveOrigin}
          onRouteComputed={onRouteComputed}
          onRouteError={onRouteError}
          fitTrigger={fitTrigger + localFit}
        />

        {userLocation && (
          <AdvancedMarker
            position={userLocation}
            title="Your current location"
            zIndex={60}
          >
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600/20">
              <div className="h-3.5 w-3.5 rounded-full border-2 border-white bg-blue-600 shadow-sm" />
            </div>
          </AdvancedMarker>
        )}

        {unscheduledNearby.map((place) => (
          <NearbyMarker
            key={place.id}
            place={place}
            isSelected={selectedPlaceId === place.id}
            onClick={() => onSelectPlace(place.id)}
            onCloseInfo={() => onSelectPlace(null)}
            onAdd={() => {
              onAddPlace(place);
              onSelectPlace(place.id);
            }}
          />
        ))}

        {stops.map((stop, idx) => (
          <StopMarker
            key={stop.place.id}
            stop={stop}
            index={idx}
            isSelected={selectedPlaceId === stop.place.id}
            isHovered={hoveredPlaceId === stop.place.id}
            onClick={() => onSelectPlace(stop.place.id)}
            onCloseInfo={() => onSelectPlace(null)}
            onRemove={() => {
              onRemovePlace(stop.place.id);
              onSelectPlace(null);
            }}
          />
        ))}
      </GoogleMap>

      {/* Compact floating legend & map controls */}
      <div className="pointer-events-none absolute bottom-5 left-4 right-4 flex flex-wrap items-end justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-slate-200/90 bg-white/95 px-3 py-1.5 text-xs text-slate-600 shadow-sm backdrop-blur-sm">
          {userLocation && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-600" aria-hidden="true" />
              You
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-800" aria-hidden="true" />
            Landmark
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-700" aria-hidden="true" />
            Cafe
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-900" aria-hidden="true" />
            Viewpoint
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleNearbyPins}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-sm transition-colors whitespace-nowrap shrink-0 backdrop-blur-sm ${
              showNearbyPins
                ? 'border-emerald-900 bg-emerald-900 text-white'
                : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {showNearbyPins ? 'Nearby on' : 'Show nearby'}
          </button>

          {stops.length >= 2 && (
            <button
              type="button"
              onClick={() => setLocalFit((c) => c + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 backdrop-blur-sm"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Fit route
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
