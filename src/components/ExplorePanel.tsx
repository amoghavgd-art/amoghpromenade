import React, { useMemo, useState } from 'react';
import {
  Check,
  Coffee,
  ExternalLink,
  Landmark,
  Mountain,
  Plus,
  Search,
} from 'lucide-react';
import { CATEGORY_LABELS, formatDistance, haversineMeters } from '../lib/tourPlanner';
import { PlaceSearchInput } from './PlaceSearchInput';
import type { LatLngPoint, TourCategory, TourPlace } from '../types/tour';

interface ExplorePanelProps {
  center: LatLngPoint;
  places: TourPlace[];
  inTourIds: Set<string>;
  loading: boolean;
  onAddPlace: (place: TourPlace) => void;
  onRemovePlace: (placeId: string) => void;
  onSelectPlaceOnMap: (placeId: string) => void;
  onAddCustomPlaceId: (placeId: string) => void;
}

type CategoryFilter = 'all' | TourCategory;

export const ExplorePanel: React.FC<ExplorePanelProps> = ({
  center,
  places,
  inTourIds,
  loading,
  onAddPlace,
  onRemovePlace,
  onSelectPlaceOnMap,
  onAddCustomPlaceId,
}) => {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [openNowOnly, setOpenNowOnly] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return places
      .filter((p) => {
        if (filter !== 'all' && p.category !== filter) return false;
        if (openNowOnly && p.isOpenNow === false) return false;
        if (q && !p.name.toLowerCase().includes(q) && !(p.address || '').toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  }, [places, filter, openNowOnly, query]);

  return (
    <div className="flex flex-col">
      {/* Add any specific place directly */}
      <div className="space-y-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Add a specific spot</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Search Google Maps to insert any cafe, museum, or viewpoint into your route.
          </p>
        </div>
        <PlaceSearchInput
          placeholder="Search a place to add to your walk"
          locationBias={center}
          compact
          onSelect={(sel) => {
            if (sel.placeId) onAddCustomPlaceId(sel.placeId);
          }}
        />
      </div>

      {/* Filters */}
      <div className="space-y-3 border-b border-slate-200 px-5 py-3.5">
        <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'landmark', label: 'Landmarks' },
              { id: 'cafe', label: 'Cafes' },
              { id: 'viewpoint', label: 'Views' },
            ] as Array<{ id: CategoryFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter discovered places"
              className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-800 focus:outline-none"
            />
          </div>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap">
            <input
              type="checkbox"
              checked={openNowOnly}
              onChange={(e) => setOpenNowOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-emerald-900"
            />
            Open now
          </label>
        </div>
      </div>

      {/* Places list */}
      {loading && places.length === 0 ? (
        <div className="space-y-3 px-5 py-6">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-16 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-5 py-12 text-center text-xs text-slate-500">
          No discovered places match your filter.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {filtered.map((place) => {
            const added = inTourIds.has(place.id);
            const dist = haversineMeters(center, place.location);

            return (
              <li
                key={place.id}
                className="flex items-start justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/70"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlaceOnMap(place.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    {place.category === 'cafe' ? (
                      <Coffee className="h-3 w-3 text-amber-700" />
                    ) : place.category === 'viewpoint' ? (
                      <Mountain className="h-3 w-3 text-emerald-900" />
                    ) : (
                      <Landmark className="h-3 w-3 text-slate-700" />
                    )}
                    <span>{CATEGORY_LABELS[place.category]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatDistance(dist)}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {place.name}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-600">
                    {place.rating != null && (
                      <span className="font-mono font-medium text-slate-800 tabular-nums">
                        {place.rating.toFixed(1)}
                      </span>
                    )}
                    {place.userRatingCount != null && (
                      <span className="text-slate-400 tabular-nums">
                        ({place.userRatingCount.toLocaleString()})
                      </span>
                    )}
                    {place.isOpenNow === true && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-800">Open</span>
                      </>
                    )}
                    {place.isOpenNow === false && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700">Closed</span>
                      </>
                    )}
                  </div>
                </button>

                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => (added ? onRemovePlace(place.id) : onAddPlace(place))}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      added
                        ? 'border border-emerald-900/20 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {added ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Added
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </>
                    )}
                  </button>
                  {place.googleMapsURI && (
                    <a
                      href={place.googleMapsURI}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-900"
                    >
                      Maps
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
