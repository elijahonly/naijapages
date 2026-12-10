import { ExternalLink, MapPin, MessageCircle, Navigation, Phone, Star } from 'lucide-react';
import React from 'react';
import { formatTelUrl, formatWhatsAppUrl, getGoogleMapsDirectionsUrl, getGoogleMapsEmbedUrl } from '../data/nigeriaData';
import { ratingSummary } from '../lib/format';
import type { Business } from '../types';
import { VerifiedBadge } from './ui/Badge';

interface SplitMapViewProps {
  selectedBusiness: Business | null;
  activeState: string;
  onViewDetails: (business: Business) => void;
}

/** The pinned map beside the results list: the selected business, or the chosen state, or Nigeria. */
export const SplitMapView: React.FC<SplitMapViewProps> = ({ selectedBusiness, activeState, onViewDetails }) => {
  const embedUrl = selectedBusiness
    ? getGoogleMapsEmbedUrl(selectedBusiness.address, selectedBusiness.name, selectedBusiness.state)
    : `https://maps.google.com/maps?q=${encodeURIComponent(activeState ? `${activeState} State, Nigeria` : 'Nigeria')}&t=&z=${activeState ? '9' : '6'}&ie=UTF8&iwloc=&output=embed`;

  const directionsUrl = selectedBusiness
    ? getGoogleMapsDirectionsUrl(selectedBusiness.address, selectedBusiness.name, selectedBusiness.state)
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(activeState ? `${activeState} State, Nigeria` : 'Nigeria businesses')}`;

  const whatsappUrl = selectedBusiness?.whatsapp
    ? formatWhatsAppUrl(selectedBusiness.whatsapp, selectedBusiness.name)
    : selectedBusiness?.phone
      ? formatWhatsAppUrl(selectedBusiness.phone, selectedBusiness.name)
      : null;

  return (
    <div className="sticky top-[9.5rem] flex flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-ink-200/90 dark:bg-ink-900 dark:ring-ink-800">
      <div className="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-4 dark:border-ink-800">
        <div className="flex min-w-0 items-center gap-2">
          <MapPin className="h-4 w-4 shrink-0 text-jade-600" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-ink-900 dark:text-white">{selectedBusiness ? selectedBusiness.name : activeState ? `${activeState} on the map` : 'Nigeria on the map'}</h2>
        </div>
        <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-jade-700 hover:underline dark:text-jade-300">
          <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
          Directions
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      <div className="relative h-[320px] w-full bg-ink-100 sm:h-[400px] dark:bg-ink-950">
        <iframe src={embedUrl} title={selectedBusiness ? `Map: ${selectedBusiness.name}` : 'Map of Nigeria'} className="h-full w-full border-0" loading="lazy" allowFullScreen />
        {!selectedBusiness && (
          <p className="pointer-events-none absolute inset-x-3 top-3 rounded-2xl bg-white/90 p-3 text-xs text-ink-700 shadow-sm backdrop-blur dark:bg-ink-900/90 dark:text-ink-200">
            Select a business in the list to pin it here and get directions.
          </p>
        )}
      </div>

      {selectedBusiness ? (
        <div className="space-y-3 border-t border-ink-100 p-5 dark:border-ink-800">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-ink-900 dark:text-white">{selectedBusiness.name}</h3>
                {selectedBusiness.isVerified && <VerifiedBadge />}
              </div>
              <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-300">{selectedBusiness.address}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brass-50 px-2.5 py-1 text-xs font-semibold text-brass-800 dark:bg-brass-950/60 dark:text-brass-200">
              <Star className="h-3.5 w-3.5 fill-brass-400 text-brass-500" aria-hidden="true" />
              {ratingSummary(selectedBusiness).label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {whatsappUrl && (
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-jade-600 px-4 text-[13px] font-semibold text-white hover:bg-jade-700">
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
            )}
            {selectedBusiness.phone && (
              <a href={formatTelUrl(selectedBusiness.phone)} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-ink-800 ring-1 ring-inset ring-ink-200 hover:bg-ink-100 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800">
                <Phone className="h-4 w-4" aria-hidden="true" />
                Call
              </a>
            )}
            <button type="button" onClick={() => onViewDetails(selectedBusiness)} className="inline-flex h-10 items-center rounded-full bg-ink-900 px-4 text-[13px] font-semibold text-white hover:bg-ink-800 dark:bg-ivory dark:text-ink-950 dark:hover:bg-white">
              Full profile
            </button>
          </div>
        </div>
      ) : (
        <p className="border-t border-ink-100 p-4 text-center text-sm text-ink-500 dark:border-ink-800 dark:text-ink-300">Showing the area covered by the current results.</p>
      )}
    </div>
  );
};
