import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  Clock,
  Coffee,
  ExternalLink,
  Footprints,
  Landmark,
  Loader2,
  LocateFixed,
  Minus,
  Mountain,
  Plus,
  RefreshCw,
  Repeat2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  USER_ORIGIN_ID,
  buildGoogleMapsDirectionsUrl,
  estimateWalkSeconds,
  formatClock,
  formatDistance,
  formatDurationCompact,
  getAlternativesForStop,
} from '../lib/tourPlanner';
import { PlaceSearchInput } from './PlaceSearchInput';
import { CITY_ANCHORS } from '../types/tour';
import type {
  GroundedPlaceLink,
  LatLngPoint,
  PaceOption,
  RouteSummary,
  TimeBudgetMinutes,
  TourCategory,
  TourConfig,
  TourPlace,
  TourStop,
  WalkVibeBrief,
} from '../types/tour';

interface ItineraryPanelProps {
  cityLabel: string;
  center: LatLngPoint;
  config: TourConfig;
  stops: TourStop[];
  allPlaces: TourPlace[];
  routeSummary: RouteSummary | null;
  routeError: string | null;
  discovering: boolean;
  discoveryError: string | null;
  locating: boolean;
  userLocation: LatLngPoint | null;
  derivedAreaLabel: string | null;
  startFromUserLocation: boolean;
  locationPermission: 'prompt' | 'granted' | 'denied' | 'unsupported';
  locationPromptDismissed: boolean;
  onDismissLocationPrompt: () => void;
  onToggleStartFromUserLocation: (next: boolean) => void;
  onStopSharingLocation: () => void;
  selectedPlaceId: string | null;
  onSelectPlace: (placeId: string | null) => void;
  onHoverPlace: (placeId: string | null) => void;
  onSelectStart: (sel: { label: string; location: LatLngPoint }) => void;
  onUseCurrentLocation: () => void;
  onChangeConfig: (next: Partial<TourConfig>) => void;
  onReoptimize: () => void;
  onRetryDiscovery: () => void;
  onMoveStop: (index: number, direction: -1 | 1) => void;
  onChangeDwell: (index: number, delta: number) => void;
  onRemoveStop: (placeId: string) => void;
  onSwapStop: (index: number, replacement: TourPlace) => void;
  onSaveWalk: () => void;
  savedJustNow: boolean;
  briefing: { text: string; places: GroundedPlaceLink[]; notice?: string } | null;
  briefingLoading: boolean;
  briefingError: string | null;
  onGenerateBriefing: () => void;
  aiVibe: WalkVibeBrief | null;
  aiCurating: boolean;
  aiCurateError: string | null;
  onAiCurateWalk: () => void;
}

const TIME_OPTIONS: Array<{ value: TimeBudgetMinutes; label: string }> = [
  { value: 90, label: '90m' },
  { value: 120, label: '2 hr' },
  { value: 180, label: '3 hr' },
  { value: 240, label: '4 hr' },
];

const PACE_OPTIONS: Array<{ value: PaceOption; label: string }> = [
  { value: 'relaxed', label: 'Relaxed' },
  { value: 'standard', label: 'Standard' },
  { value: 'brisk', label: 'Brisk' },
];

const START_HOURS = [
  { value: 480, label: '8:00 AM' },
  { value: 540, label: '9:00 AM' },
  { value: 600, label: '10:00 AM' },
  { value: 660, label: '11:00 AM' },
  { value: 720, label: '12:00 PM' },
  { value: 780, label: '1:00 PM' },
  { value: 840, label: '2:00 PM' },
  { value: 900, label: '3:00 PM' },
  { value: 960, label: '4:00 PM' },
  { value: 1020, label: '5:00 PM' },
];

const StopCategoryGlyph: React.FC<{ category: TourCategory }> = ({ category }) => {
  if (category === 'cafe') return <Coffee className="h-3.5 w-3.5 text-amber-700" />;
  if (category === 'viewpoint') return <Mountain className="h-3.5 w-3.5 text-emerald-900" />;
  return <Landmark className="h-3.5 w-3.5 text-slate-700" />;
};

export const ItineraryPanel: React.FC<ItineraryPanelProps> = ({
  cityLabel,
  center,
  config,
  stops,
  allPlaces,
  routeSummary,
  routeError,
  discovering,
  discoveryError,
  locating,
  userLocation,
  derivedAreaLabel,
  startFromUserLocation,
  locationPermission,
  locationPromptDismissed,
  onDismissLocationPrompt,
  onToggleStartFromUserLocation,
  onStopSharingLocation,
  selectedPlaceId,
  onSelectPlace,
  onHoverPlace,
  onSelectStart,
  onUseCurrentLocation,
  onChangeConfig,
  onReoptimize,
  onRetryDiscovery,
  onMoveStop,
  onChangeDwell,
  onRemoveStop,
  onSwapStop,
  onSaveWalk,
  savedJustNow,
  briefing,
  briefingLoading,
  briefingError,
  onGenerateBriefing,
  aiVibe,
  aiCurating,
  aiCurateError,
  onAiCurateWalk,
}) => {
  const [swappingIndex, setSwappingIndex] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const effectiveOrigin = startFromUserLocation && userLocation ? userLocation : null;

  const totalDwellMin = stops.reduce((acc, s) => acc + s.dwellMinutes, 0);
  const totalWalkSec = routeSummary
    ? routeSummary.totalDurationSeconds
    : stops.reduce((acc, s, i) => {
        if (i === 0) {
          return effectiveOrigin
            ? acc + estimateWalkSeconds(effectiveOrigin, s.place.location, config.pace)
            : acc;
        }
        return acc + estimateWalkSeconds(stops[i - 1].place.location, s.place.location, config.pace);
      }, 0);
  const totalWalkMin = Math.round(totalWalkSec / 60);
  const totalTourMin = totalDwellMin + totalWalkMin;
  const approxLegMeters = (a: LatLngPoint, b: LatLngPoint) => {
    const dx = (b.lat - a.lat) * 111320;
    const dy = (b.lng - a.lng) * 111320 * Math.cos((b.lat * Math.PI) / 180);
    return Math.sqrt(dx * dx + dy * dy) * 1.28;
  };
  const totalDistMeters = routeSummary
    ? routeSummary.totalDistanceMeters
    : stops.reduce((acc, s, i) => {
        if (i === 0) {
          return effectiveOrigin
            ? acc + approxLegMeters(effectiveOrigin, s.place.location)
            : acc;
        }
        return acc + approxLegMeters(stops[i - 1].place.location, s.place.location);
      }, 0);

  const overBudget = totalTourMin > config.timeBudgetMinutes + 10;
  const finishClock = formatClock(config.startTimeMinutes + totalTourMin);
  const mapsDirUrl = buildGoogleMapsDirectionsUrl(stops, effectiveOrigin);

  const toggleCategory = (cat: TourCategory) => {
    const next = {
      ...config.includeCategories,
      [cat]: !config.includeCategories[cat],
    };
    if (!next.landmark && !next.cafe && !next.viewpoint) return;
    onChangeConfig({ includeCategories: next });
  };

  const showLocationPrompt =
    !userLocation &&
    locationPermission !== 'unsupported' &&
    !locationPromptDismissed;

  return (
    <div className="flex flex-col">
      {/* Start Location & Time Controls */}
      <div className="space-y-4 border-b border-slate-200 px-5 py-4">
        {/* Permission-first location card or active sharing bar */}
        {userLocation ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/80 bg-blue-50/70 px-3 py-2 text-xs text-slate-800">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-600" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-900">
                  Using your location{derivedAreaLabel ? ` · ${derivedAreaLabel}` : ''}
                </p>
                <label className="mt-0.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                  <input
                    type="checkbox"
                    checked={startFromUserLocation}
                    onChange={(e) => onToggleStartFromUserLocation(e.target.checked)}
                    className="h-3 w-3 rounded accent-emerald-900"
                  />
                  Start walking route from here
                </label>
              </div>
            </div>
            <button
              type="button"
              onClick={onStopSharingLocation}
              className="shrink-0 text-[11px] font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
            >
              Stop sharing
            </button>
          </div>
        ) : showLocationPrompt ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">
                  {locationPermission === 'denied'
                    ? 'Location access is off'
                    : 'Tailor a walk right where you are'}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                  {locationPermission === 'denied'
                    ? 'Allow location in your browser settings to start from your doorstep, or pick any neighborhood below.'
                    : 'Share your location to discover nearby landmarks, cafes, and viewpoints starting from your doorstep. You can stop sharing anytime.'}
                </p>
              </div>
            </div>
            <div className="mt-2.5 flex items-center gap-3">
              <button
                type="button"
                onClick={onUseCurrentLocation}
                disabled={locating}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-950 disabled:opacity-60 whitespace-nowrap"
              >
                {locating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5" />
                )}
                {locating
                  ? 'Finding location...'
                  : locationPermission === 'denied'
                    ? 'Try again'
                    : 'Use my location'}
              </button>
              <button
                type="button"
                onClick={onDismissLocationPrompt}
                className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-800 whitespace-nowrap"
              >
                Not now
              </button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <PlaceSearchInput
            currentLabel={cityLabel}
            locationBias={center}
            onSelect={(sel) => onSelectStart({ label: sel.label, location: sel.location })}
            onUseCurrentLocation={onUseCurrentLocation}
            locating={locating}
          />
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs">
            <span className="shrink-0 text-slate-400">Jump to:</span>
            {CITY_ANCHORS.map((anchor) => {
              const active = anchor.label === cityLabel;
              return (
                <button
                  key={anchor.label}
                  type="button"
                  onClick={() =>
                    onSelectStart({ label: anchor.label, location: anchor.center })
                  }
                  className={`whitespace-nowrap shrink-0 rounded-md px-2 py-0.5 transition-colors ${
                    active
                      ? 'bg-slate-900 font-medium text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {anchor.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Time Budget & Start Time */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500">Available time</p>
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
              {TIME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeConfig({ timeBudgetMinutes: opt.value })}
                  className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                    config.timeBudgetMinutes === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="start-time-select"
              className="mb-1.5 block text-xs font-medium text-slate-500"
            >
              Start
            </label>
            <select
              id="start-time-select"
              value={config.startTimeMinutes}
              onChange={(e) => onChangeConfig({ startTimeMinutes: Number(e.target.value) })}
              className="h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 tabular-nums focus:border-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-900/10"
            >
              {START_HOURS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Pace & Mix Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
            {PACE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChangeConfig({ pace: opt.value })}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  config.pace === opt.value
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {(['landmark', 'cafe', 'viewpoint'] as TourCategory[]).map((cat) => {
              const active = config.includeCategories[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-slate-300 bg-white text-slate-900'
                      : 'border-transparent bg-slate-50 text-slate-400 hover:text-slate-600'
                  }`}
                >
                  <StopCategoryGlyph category={cat} />
                  {CATEGORY_LABELS[cat]}s
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-0.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={config.openOnly}
              onChange={(e) => onChangeConfig({ openOnly: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-900 accent-emerald-900 focus:ring-emerald-900/20"
            />
            Prefer spots open now
          </label>
          <button
            type="button"
            onClick={onReoptimize}
            disabled={discovering}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-900 transition-colors hover:text-emerald-950 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
            Resequence
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      {stops.length > 0 && (
        <div className="grid grid-cols-4 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
          <div className="px-3 py-3 text-center">
            <p className={`font-mono text-sm font-semibold tabular-nums ${overBudget ? 'text-amber-700' : 'text-slate-900'}`}>
              {formatDurationCompact(totalTourMin)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {overBudget ? 'Over budget' : 'Total time'}
            </p>
          </div>
          <div className="px-3 py-3 text-center">
            <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">
              {formatDistance(totalDistMeters)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Distance</p>
          </div>
          <div className="px-3 py-3 text-center">
            <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">
              {stops.length}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Stops</p>
          </div>
          <div className="px-3 py-3 text-center">
            <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">
              {finishClock.replace(' ', '')}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Finish</p>
          </div>
        </div>
      )}

      {/* Alerts */}
      {routeError && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-900">
          {routeError}
        </div>
      )}

      {discoveryError && (
        <div className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-5 py-2.5 text-xs text-red-800">
          <span>{discoveryError}</span>
          <button
            type="button"
            onClick={onRetryDiscovery}
            className="font-medium underline hover:text-red-950 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {discovering && stops.length === 0 && (
        <div className="space-y-4 px-5 py-6">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="flex animate-pulse gap-3">
              <div className="h-7 w-7 shrink-0 rounded-full bg-slate-200" />
              <div className="flex-1 space-y-2 py-0.5">
                <div className="h-3.5 w-3/4 rounded bg-slate-200" />
                <div className="h-3 w-1/2 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!discovering && !discoveryError && stops.length === 0 && (
        <div className="px-5 py-12 text-center">
          <p className="text-sm font-medium text-slate-900">
            No matching stops found nearby
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Try enabling another category, turning off open-now filtering, or choosing a different starting spot.
          </p>
          <button
            type="button"
            onClick={() =>
              onChangeConfig({
                openOnly: false,
                includeCategories: { landmark: true, cafe: true, viewpoint: true },
              })
            }
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
          >
            Reset filters
          </button>
        </div>
      )}

      {/* AI Walk Curator & Vibe Card */}
      {allPlaces.length > 0 && (
        <div className="border-b border-slate-200 px-5 py-3.5">
          {!aiVibe && !aiCurating && (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={onAiCurateWalk}
                disabled={discovering || aiCurating}
                className="flex w-full items-center justify-between rounded-lg border border-emerald-900/20 bg-emerald-50/70 px-3.5 py-2.5 text-left text-xs font-medium text-emerald-950 transition-colors hover:border-emerald-900/40 hover:bg-emerald-50 disabled:opacity-60"
              >
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-emerald-900" />
                  Let AI plan the vibe &amp; best stops
                </span>
                <span className="text-[11px] font-normal text-emerald-800/80">
                  Uses your settings
                </span>
              </button>

              {aiCurateError && (
                <div className="flex items-center justify-between gap-2 text-xs text-red-700">
                  <span>{aiCurateError}</span>
                  <button
                    type="button"
                    onClick={onAiCurateWalk}
                    className="shrink-0 font-medium underline"
                  >
                    Retry
                  </button>
                </div>
              )}

              {stops.length > 0 && !briefing && !briefingLoading && !briefingError && (
                <button
                  type="button"
                  onClick={onGenerateBriefing}
                  className="text-[11px] font-medium text-slate-500 underline underline-offset-2 transition-colors hover:text-emerald-900"
                >
                  Or just write fun notes for the current order
                </button>
              )}
            </div>
          )}

          {aiCurating && (
            <div className="flex items-center gap-2 rounded-lg bg-emerald-50/60 px-3.5 py-3 text-xs text-emerald-950">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-900" />
              Picking iconic spots, scenery &amp; pacing for your settings...
            </div>
          )}

          {aiVibe && !aiCurating && (
            <div className="space-y-3 rounded-lg border border-emerald-900/15 bg-emerald-50/40 p-3.5 text-xs text-slate-800">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-semibold leading-snug text-slate-900">
                    {aiVibe.title}
                  </h3>
                  {aiVibe.settingsNote && (
                    <p className="mt-0.5 text-[11px] text-emerald-900/80">
                      {aiVibe.settingsNote}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onAiCurateWalk}
                  className="shrink-0 text-[11px] font-medium text-emerald-900 hover:underline"
                >
                  Re-plan
                </button>
              </div>

              {aiVibe.feelingSummary && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    How it&rsquo;ll feel
                  </p>
                  <p className="mt-0.5 leading-relaxed text-slate-700">
                    {aiVibe.feelingSummary}
                  </p>
                </div>
              )}

              {aiVibe.iconicSpot && (
                <div className="rounded-md bg-white/80 px-2.5 py-2 border border-slate-200/70">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                    Well-known highlight · {aiVibe.iconicSpot.name}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                    {aiVibe.iconicSpot.whyFamous}
                  </p>
                </div>
              )}

              {aiVibe.sceneryHighlight && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Scenery to soak in
                  </p>
                  <p className="mt-0.5 leading-relaxed text-slate-700">
                    {aiVibe.sceneryHighlight}
                  </p>
                </div>
              )}

              {aiVibe.whatToLookFor.length > 0 && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    What to look for
                  </p>
                  <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-slate-700">
                    {aiVibe.whatToLookFor.map((cue, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-800" aria-hidden="true" />
                        <span>{cue}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {aiVibe.places.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-emerald-900/10 pt-2">
                  {aiVibe.places.slice(0, 5).map((p) => (
                    <a
                      key={p.url}
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-900 hover:underline"
                    >
                      {p.name || 'Google Maps'}
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {briefingLoading && (
            <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-900" />
              Writing the vibe &amp; scenery notes for your walk...
            </div>
          )}

          {briefingError && (
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-red-700">
              <span>{briefingError}</span>
              <button
                type="button"
                onClick={onGenerateBriefing}
                className="font-medium underline"
              >
                Retry
              </button>
            </div>
          )}

          {briefing && !briefingLoading && !aiVibe && (
            <div className="mt-2.5 space-y-2 rounded-lg bg-slate-50 p-3.5 text-xs text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-900">Walk vibe &amp; notes</span>
                <button
                  type="button"
                  onClick={onGenerateBriefing}
                  className="text-slate-500 hover:text-emerald-900"
                >
                  Refresh
                </button>
              </div>
              {briefing.notice && (
                <p className="rounded border border-amber-200/70 bg-amber-50/80 px-2 py-1 text-[11px] text-amber-800">
                  {briefing.notice}
                </p>
              )}
              <div className="guide-prose text-xs text-slate-700">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {briefing.text}
                </ReactMarkdown>
              </div>
              {briefing.places.length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-200/80 pt-2">
                  {briefing.places.slice(0, 5).map((p) => (
                    <a
                      key={p.url}
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-900 hover:underline"
                    >
                      {p.name || 'Google Maps'}
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Timeline Stops */}
      {stops.length > 0 && (
        <div className="divide-y divide-slate-100">
          {stops.map((stop, idx) => {
            const isSelected = selectedPlaceId === stop.place.id;
            const prevStop = idx > 0 ? stops[idx - 1] : null;
            const hasUserStartLeg = idx === 0 && Boolean(effectiveOrigin);
            const leg = hasUserStartLeg
              ? routeSummary?.legs.find(
                  (l) => l.fromPlaceId === USER_ORIGIN_ID && l.toPlaceId === stop.place.id
                ) ?? null
              : prevStop
                ? routeSummary?.legs.find(
                    (l) => l.fromPlaceId === prevStop.place.id && l.toPlaceId === stop.place.id
                  ) ?? null
                : null;
            const legOriginPt = hasUserStartLeg
              ? effectiveOrigin
              : prevStop
                ? prevStop.place.location
                : null;
            const legWalkMin = legOriginPt
              ? leg
                ? Math.max(1, Math.round(leg.durationSeconds / 60))
                : Math.max(
                    1,
                    Math.round(
                      estimateWalkSeconds(
                        legOriginPt,
                        stop.place.location,
                        config.pace
                      ) / 60
                    )
                  )
              : 0;
            const legMeters = legOriginPt
              ? leg
                ? leg.distanceMeters
                : Math.round(approxLegMeters(legOriginPt, stop.place.location))
              : 0;
            const alternatives =
              swappingIndex === idx
                ? getAlternativesForStop(allPlaces, stops, stop)
                : [];
            const showPhoto = Boolean(stop.place.photoURI && !failedImages[stop.place.id]);

            return (
              <div key={stop.place.id}>
                {/* Walking leg connector (including starting leg from user's location) */}
                {(idx > 0 || hasUserStartLeg) && (
                  <div className="flex items-center gap-2 bg-slate-50/40 px-5 py-1.5 text-[11px] text-slate-500">
                    <Footprints className="h-3 w-3 shrink-0 text-emerald-900/70" />
                    {hasUserStartLeg && (
                      <>
                        <span className="font-medium text-blue-700">From your location</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="font-mono tabular-nums">
                      {legWalkMin} min walk
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDistance(legMeters)}
                    </span>
                  </div>
                )}

                {/* Stop Card Row */}
                <div
                  onMouseEnter={() => onHoverPlace(stop.place.id)}
                  onMouseLeave={() => onHoverPlace(null)}
                  onClick={() => onSelectPlace(stop.place.id)}
                  className={`cursor-pointer px-5 py-4 transition-colors ${
                    isSelected ? 'bg-emerald-50/50' : 'bg-white hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex gap-3.5">
                    {/* Index Number */}
                    <div className="flex flex-col items-center pt-0.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold text-white ${
                          stop.place.category === 'cafe'
                            ? 'bg-amber-700'
                            : stop.place.category === 'viewpoint'
                              ? 'bg-emerald-900'
                              : 'bg-slate-800'
                        }`}
                      >
                        {idx + 1}
                      </span>
                    </div>

                    {/* Content */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            <Clock className="h-3 w-3" />
                            <span>
                              {stop.etaMinutes != null
                                ? formatClock(stop.etaMinutes)
                                : '—'}
                            </span>
                            <span aria-hidden="true">–</span>
                            <span>
                              {stop.departMinutes != null
                                ? formatClock(stop.departMinutes)
                                : '—'}
                            </span>
                          </div>
                          <h3 className="mt-0.5 text-[15px] font-semibold leading-snug text-slate-900">
                            {stop.place.name}
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600">
                            <span>{CATEGORY_LABELS[stop.place.category]}</span>
                            {stop.place.rating != null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono font-medium text-slate-800 tabular-nums">
                                  {stop.place.rating.toFixed(1)}
                                </span>
                                {stop.place.userRatingCount != null && (
                                  <span className="text-slate-400 tabular-nums">
                                    ({stop.place.userRatingCount.toLocaleString()})
                                  </span>
                                )}
                              </>
                            )}
                            {stop.place.isOpenNow === true && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-800">Open</span>
                              </>
                            )}
                            {stop.place.isOpenNow === false && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-700">Closed</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Photo thumbnail with graceful fallback */}
                        {showPhoto ? (
                          <img
                            src={stop.place.photoURI}
                            alt={stop.place.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => ({
                                ...prev,
                                [stop.place.id]: true,
                              }))
                            }
                            className="h-14 w-14 shrink-0 rounded-lg object-cover bg-slate-100"
                          />
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                            <StopCategoryGlyph category={stop.place.category} />
                          </div>
                        )}
                      </div>

                      {(stop.note || stop.lookFor) ? (
                        <div className="mt-2 space-y-0.5 rounded-md bg-emerald-50/50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700">
                          {stop.note && <p>{stop.note}</p>}
                          {stop.lookFor && (
                            <p className="text-emerald-900">
                              <span className="font-semibold">Look for:</span> {stop.lookFor}
                            </p>
                          )}
                        </div>
                      ) : stop.place.editorialSummary ? (
                        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
                          {stop.place.editorialSummary}
                        </p>
                      ) : null}

                      {/* Inline Action Controls */}
                      <div
                        className="mt-3 flex flex-wrap items-center justify-between gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* Dwell Adjuster */}
                        <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1 py-0.5 text-xs text-slate-700">
                          <button
                            type="button"
                            onClick={() => onChangeDwell(idx, -10)}
                            disabled={stop.dwellMinutes <= 10}
                            aria-label="Decrease stop duration"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="min-w-[38px] text-center font-mono text-[11px] font-medium tabular-nums">
                            {stop.dwellMinutes}m
                          </span>
                          <button
                            type="button"
                            onClick={() => onChangeDwell(idx, 10)}
                            disabled={stop.dwellMinutes >= 90}
                            aria-label="Increase stop duration"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onMoveStop(idx, -1)}
                            disabled={idx === 0}
                            title="Move earlier"
                            aria-label="Move stop earlier"
                            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onMoveStop(idx, 1)}
                            disabled={idx === stops.length - 1}
                            title="Move later"
                            aria-label="Move stop later"
                            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSwappingIndex(swappingIndex === idx ? null : idx)
                            }
                            title="Swap with nearby alternative"
                            aria-label="Swap stop"
                            className={`rounded-md p-1.5 transition-colors ${
                              swappingIndex === idx
                                ? 'bg-slate-900 text-white'
                                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <Repeat2 className="h-3.5 w-3.5" />
                          </button>
                          {stop.place.googleMapsURI && (
                            <a
                              href={stop.place.googleMapsURI}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open on Google Maps"
                              aria-label="Open on Google Maps"
                              className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-emerald-900"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveStop(stop.place.id)}
                            title="Remove stop"
                            aria-label="Remove stop"
                            className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Swap Picker */}
                      {swappingIndex === idx && (
                        <div
                          className="mt-3 rounded-lg border border-slate-200 bg-white p-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <p className="mb-2 text-[11px] font-medium text-slate-500">
                            Swap for another nearby {CATEGORY_LABELS[stop.place.category].toLowerCase()}
                          </p>
                          {alternatives.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              No other nearby alternatives available in this category.
                            </p>
                          ) : (
                            <ul className="divide-y divide-slate-100">
                              {alternatives.map((alt) => (
                                <li key={alt.id}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSwapStop(idx, alt);
                                      setSwappingIndex(null);
                                    }}
                                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs transition-colors hover:text-emerald-900"
                                  >
                                    <span className="truncate font-medium text-slate-900">
                                      {alt.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                                      {alt.rating ? `${alt.rating.toFixed(1)} · ` : ''}
                                      Use
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer Actions */}
      {stops.length > 0 && (
        <div className="mt-auto border-t border-slate-200 bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <a
              href={mapsDirUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-950 whitespace-nowrap"
            >
              Open walk in Google Maps
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={onSaveWalk}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {savedJustNow ? (
                <>
                  <Check className="h-4 w-4 text-emerald-800" />
                  Saved
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4" />
                  Save
                </>
              )}
            </button>
          </div>
          <p className="mt-2.5 text-center text-[11px] text-slate-400">
            Live places & walking directions powered by Google Maps.{' '}
            <a
              href="https://cloud.google.com/maps-platform/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-slate-600"
            >
              Terms
            </a>
          </p>
        </div>
      )}
    </div>
  );
};
