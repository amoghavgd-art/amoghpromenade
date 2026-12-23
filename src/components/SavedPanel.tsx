import React from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import { formatClock, formatDurationCompact } from '../lib/tourPlanner';
import type { SavedWalk } from '../types/tour';

interface SavedPanelProps {
  savedWalks: SavedWalk[];
  onLoadWalk: (walk: SavedWalk) => void;
  onDeleteWalk: (walkId: string) => void;
  loadingWalkId: string | null;
}

export const SavedPanel: React.FC<SavedPanelProps> = ({
  savedWalks,
  onLoadWalk,
  onDeleteWalk,
  loadingWalkId,
}) => {
  return (
    <div className="flex flex-col">
      <div className="border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">Saved walks</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Stored on this device. Opening a saved walk refreshes live hours and ratings from Google Maps.
        </p>
      </div>

      {savedWalks.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <p className="text-sm font-medium text-slate-900">No saved walks yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Save any sequenced itinerary from the Itinerary tab to revisit it later.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {savedWalks.map((walk) => {
            const isLoading = loadingWalkId === walk.id;
            const dateLabel = new Date(walk.savedAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            });
            return (
              <li key={walk.id} className="px-5 py-4 transition-colors hover:bg-slate-50/70">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-slate-900">
                      {walk.title}
                    </h3>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 tabular-nums">
                      <span>{walk.placeIds.length} stops</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDurationCompact(walk.timeBudgetMinutes)} budget</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatClock(walk.startTimeMinutes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dateLabel}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteWalk(walk.id)}
                    aria-label="Delete saved walk"
                    className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onLoadWalk(walk)}
                  disabled={isLoading}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-900 hover:underline disabled:opacity-50"
                >
                  {isLoading ? 'Refreshing live details...' : 'Open walk'}
                  {!isLoading && <ArrowRight className="h-3.5 w-3.5" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
