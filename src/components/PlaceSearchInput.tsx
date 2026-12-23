import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { LocateFixed, Loader2, Search, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import { handleMapsError } from '../lib/quota';
import type { LatLngPoint } from '../types/tour';

interface PlaceSearchInputProps {
  placeholder?: string;
  currentLabel?: string;
  locationBias?: LatLngPoint;
  onSelect: (selection: { label: string; location: LatLngPoint; placeId?: string }) => void;
  onUseCurrentLocation?: () => void;
  locating?: boolean;
  compact?: boolean;
  includedPrimaryTypes?: string[];
}

export const PlaceSearchInput: React.FC<PlaceSearchInputProps> = ({
  placeholder = 'Search a city, neighborhood, or starting spot',
  currentLabel = '',
  locationBias,
  onSelect,
  onUseCurrentLocation,
  locating = false,
  compact = false,
  includedPrimaryTypes,
}) => {
  const placesLib = useMapsLibrary('places');
  const [inputValue, setInputValue] = useState(currentLabel);
  const [isOpen, setIsOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectError, setSelectError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInputValue(currentLabel);
  }, [currentLabel]);

  const { suggestions, isLoading, error, retry, resetSession } =
    useAutocompleteSuggestions(isOpen ? inputValue : '', {
      ...(locationBias
        ? { locationBias: { center: locationBias, radius: 15000 } }
        : {}),
      ...(includedPrimaryTypes ? { includedPrimaryTypes } : {}),
    });

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      setSelecting(true);
      setSelectError(null);
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['id', 'displayName', 'formattedAddress', 'location'],
        });
        if (!place.location) {
          setSelectError('No map coordinates found for this place.');
          return;
        }
        const label =
          place.displayName ||
          suggestion.placePrediction.mainText?.text ||
          suggestion.placePrediction.text.text;
        const loc = {
          lat: place.location.lat(),
          lng: place.location.lng(),
        };
        setInputValue(label);
        setIsOpen(false);
        resetSession();
        onSelect({ label, location: loc, placeId: place.id });
      } catch (err) {
        handleMapsError(err);
        setSelectError('Unable to load place details. Please try again.');
        console.error('Place detail fetch halted:', err);
      } finally {
        setSelecting(false);
      }
    },
    [placesLib, onSelect, resetSession]
  );

  const handleClear = () => {
    setInputValue('');
    setIsOpen(true);
    setSelectError(null);
    resetSession();
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div
        className={`flex items-center gap-2 rounded-lg border border-slate-200 bg-white transition-colors focus-within:border-emerald-800 focus-within:ring-2 focus-within:ring-emerald-900/10 ${
          compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
        }`}
      >
        <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsOpen(true);
            setSelectError(null);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          aria-label={placeholder}
          className={`w-full bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none ${
            compact ? 'text-xs' : 'text-sm'
          }`}
        />
        {(isLoading || selecting) && (
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400"
            aria-label="Searching"
          />
        )}
        {inputValue && !isLoading && !selecting && (
          <button
            type="button"
            onClick={handleClear}
            className="rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {onUseCurrentLocation && (
          <button
            type="button"
            onClick={onUseCurrentLocation}
            disabled={locating}
            title="Use my current location"
            aria-label="Use my current location"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-emerald-900 disabled:opacity-50"
          >
            {locating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LocateFixed className="h-4 w-4" />
            )}
          </button>
        )}
      </div>

      {isOpen && (suggestions.length > 0 || error || selectError) && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          {error && (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs text-red-700">
              <span>Search temporarily unavailable.</span>
              <button
                type="button"
                onClick={retry}
                className="font-medium underline hover:text-red-900"
              >
                Retry
              </button>
            </div>
          )}
          {selectError && (
            <div className="px-3 py-2 text-xs text-red-700">{selectError}</div>
          )}
          {suggestions.length > 0 && (
            <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
              {suggestions.map((suggestion) => {
                const pred = suggestion.placePrediction;
                if (!pred) return null;
                const main = pred.mainText?.text || pred.text.text;
                const secondary = pred.secondaryText?.text || '';
                return (
                  <li key={pred.placeId || pred.text.text}>
                    <button
                      type="button"
                      onClick={() => void handleSelectSuggestion(suggestion)}
                      className="flex w-full flex-col items-start px-3 py-2 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none"
                    >
                      <span className="truncate text-sm font-medium text-slate-900 w-full">
                        {main}
                      </span>
                      {secondary && (
                        <span className="truncate text-xs text-slate-500 w-full">
                          {secondary}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
