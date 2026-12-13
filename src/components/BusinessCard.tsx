import { Bookmark, Globe, MapPin, MessageCircle, Navigation, Phone, QrCode, Share2, Star } from 'lucide-react';
import React from 'react';
import { formatTelUrl, formatWhatsAppUrl } from '../data/nigeriaData';
import { cn } from '../lib/cn';
import { formatStateLabel, hasDistinctStreetAddress, ratingSummary } from '../lib/format';
import { paths } from '../lib/router';
import { categoryByKey } from '../lib/search';
import type { Business } from '../types';
import { VerifiedBadge } from './ui/Badge';
import { BusinessThumb } from './ui/BusinessThumb';

interface BusinessCardProps {
  business: Business;
  isSelected: boolean;
  isBookmarked: boolean;
  onSelect: () => void;
  onViewDetails: () => void;
  onToggleBookmark: () => void;
  onShare: () => void;
  onOpenQr?: () => void;
}

const iconButton =
  'grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-900 dark:text-ink-300 dark:hover:bg-ink-800 dark:hover:text-white';
const pill =
  'inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold ring-1 ring-inset ring-ink-200 text-ink-800 transition-colors hover:bg-ink-100 dark:text-ink-100 dark:ring-ink-700 dark:hover:bg-ink-800';

export const BusinessCard: React.FC<BusinessCardProps> = ({ business, isSelected, isBookmarked, onSelect, onViewDetails, onToggleBookmark, onShare, onOpenQr }) => {
  const whatsappUrl = business.whatsapp
    ? formatWhatsAppUrl(business.whatsapp, business.name)
    : business.originType !== 'bot_discovered' && business.phone
      ? formatWhatsAppUrl(business.phone, business.name)
      : null;
  const rating = ratingSummary(business);
  const categoryLabel = categoryByKey(business.category)?.label ?? business.category;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <article
      onClick={onSelect}
      className={cn(
        'group relative rounded-3xl bg-white p-4 transition-[box-shadow,--tw-ring-color] sm:p-5 dark:bg-ink-900',
        isSelected ? 'shadow-md ring-2 ring-jade-600 dark:ring-jade-400' : 'ring-1 ring-ink-200/90 hover:ring-ink-300 dark:ring-ink-800 dark:hover:ring-ink-700',
      )}
    >
      <div className="flex gap-4">
        <BusinessThumb business={business} variant="logo" className="h-16 w-16 shrink-0 sm:h-[4.5rem] sm:w-[4.5rem]" />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[17px] font-semibold leading-snug text-ink-900 dark:text-white">
                <a
                  href={paths.business(business.id)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    stop(e);
                    onViewDetails();
                  }}
                  className="text-left underline-offset-4 hover:underline"
                >
                  {business.name}
                </a>
              </h3>
              <p className="mt-0.5 text-sm font-medium text-jade-700 dark:text-jade-300">{categoryLabel}</p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold',
                  rating.hasRating ? 'bg-brass-50 text-brass-800 dark:bg-brass-950/60 dark:text-brass-200' : 'text-ink-500 dark:text-ink-300',
                )}
              >
                {rating.hasRating && <Star className="h-3.5 w-3.5 fill-brass-400 text-brass-500" aria-hidden="true" />}
                <span className="sr-only">Rating: </span>
                {rating.label}
                {rating.hasRating && <span className="font-normal">({business.reviewsCount})</span>}
              </span>
              <button
                type="button"
                aria-pressed={isBookmarked}
                aria-label={isBookmarked ? `Remove ${business.name} from saved` : `Save ${business.name}`}
                title={isBookmarked ? 'Remove from saved' : 'Save business'}
                onClick={(e) => {
                  stop(e);
                  onToggleBookmark();
                }}
                className={cn(iconButton, isBookmarked && 'bg-brass-400 text-ink-950 hover:bg-brass-300 hover:text-ink-950 dark:text-ink-950 dark:hover:text-ink-950')}
              >
                <Bookmark className={cn('h-[18px] w-[18px]', isBookmarked && 'fill-current')} aria-hidden="true" />
              </button>
            </div>
          </div>

          <p className="mt-1.5 flex items-start gap-1.5 text-sm text-ink-600 dark:text-ink-300">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
            <span>
              {business.lga ? `${business.lga}, ` : ''}
              {formatStateLabel(business.state)}
            </span>
          </p>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 empty:hidden">
            {business.isVerified && <VerifiedBadge />}
            {business.isUserAdded && <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-semibold text-ink-700 dark:bg-ink-800 dark:text-ink-200">Community added</span>}
            {business.originType === 'bot_discovered' && !business.isVerified && (
              <span title="Found in public sources and not yet confirmed by the owner" className="rounded-full bg-brass-50 px-2 py-0.5 text-[11px] font-semibold text-brass-800 dark:bg-brass-950/60 dark:text-brass-200">
                Public listing, not yet verified
              </span>
            )}
            {business.cacNumber && business.isVerified && <span className="text-[11px] font-semibold tabular-nums text-ink-500 dark:text-ink-300">CAC {business.cacNumber}</span>}
          </div>

          {hasDistinctStreetAddress(business.address, business.lga, business.state) && (
            <p className="mt-2.5 line-clamp-1 text-sm text-ink-500 dark:text-ink-300">{business.address}</p>
          )}
          {business.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-ink-600 dark:text-ink-300">{business.description}</p>}

          {business.sourceAttribution && (
            <p className="mt-2 text-[11px] text-ink-500 dark:text-ink-400">
              Source:{' '}
              {business.sourceLicenceUrl ? (
                <a href={business.sourceLicenceUrl} target="_blank" rel="noopener noreferrer" onClick={stop} className="underline underline-offset-2 hover:text-jade-700 dark:hover:text-jade-300">
                  {business.sourceAttribution}
                </a>
              ) : (
                <span>{business.sourceAttribution}</span>
              )}
            </p>
          )}

          {business.tags && business.tags.length > 0 && (
            <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Tags">
              {business.tags.slice(0, 3).map((tag) => (
                <li key={tag} className="rounded-full bg-ink-100 px-2.5 py-0.5 text-[11px] font-medium text-ink-600 dark:bg-ink-800 dark:text-ink-200">
                  {tag}
                </li>
              ))}
              {business.tags.length > 3 && <li className="self-center text-[11px] text-ink-500 dark:text-ink-300">+{business.tags.length - 3} more</li>}
            </ul>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-3 dark:border-ink-800">
        <div className="flex flex-wrap items-center gap-2">
          {whatsappUrl && (
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={stop} title="Chat on WhatsApp" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-jade-600 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-jade-700">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              WhatsApp
            </a>
          )}
          {business.phone && (
            <a href={formatTelUrl(business.phone)} onClick={stop} title={`Call ${business.phone}`} aria-label={`Call ${business.name}`} className={pill}>
              <Phone className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Call</span>
            </a>
          )}
          {business.website && (
            <a href={business.website} target="_blank" rel="noopener noreferrer" onClick={stop} title="Visit website" aria-label={`${business.name} website`} className={pill}>
              <Globe className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Website</span>
            </a>
          )}
          {business.googleMapUrl && (
            <a href={business.googleMapUrl} target="_blank" rel="noopener noreferrer" onClick={stop} title="Open in Google Maps" aria-label={`Directions to ${business.name} on Google Maps`} className={pill}>
              <Navigation className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Directions</span>
            </a>
          )}
        </div>

        <div className="flex items-center gap-1">
          {onOpenQr && (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                onOpenQr();
              }}
              title="QR code"
              aria-label={`QR code for ${business.name}`}
              className={iconButton}
            >
              <QrCode className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              stop(e);
              onShare();
            }}
            title="Share"
            aria-label={`Share ${business.name}`}
            className={iconButton}
          >
            <Share2 className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              stop(e);
              onViewDetails();
            }}
            className="ml-1 inline-flex h-10 items-center rounded-full bg-ink-900 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-ink-800 dark:bg-ivory dark:text-ink-950 dark:hover:bg-white"
          >
            View details
          </button>
        </div>
      </div>
    </article>
  );
};
