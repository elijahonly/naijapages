import React, { useState } from 'react';
import { ArrowUpRight, Check, CircleHelp, MapPin, MoveHorizontal, Split } from 'lucide-react';
import type { ReviewListing } from '../api';
import { ComparisonMap, PinKey } from './ComparisonMap';
import { changedWords, comparisonRows, distanceLabel, linkUrl, mapLink, matchSummary, type Match } from './reviewFields';

const dim = 'text-slate-500 dark:text-slate-400';
const linkStyle = 'inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline';

export function OutsideLink({ href, children }: { href?: string | null; children: React.ReactNode }) {
  const safe = linkUrl(href);
  return safe ? <a className={linkStyle} href={safe} target="_blank" rel="noopener noreferrer">
    {children}<ArrowUpRight size={13} aria-hidden />
  </a> : null;
}

export function ListingLinks({ listing, live }: { listing: ReviewListing; live?: boolean }) {
  const pin = listing.coordinates;
  return <div className="flex flex-wrap gap-x-3 gap-y-1 items-center">
    {live && <a href={'/business/' + encodeURIComponent(listing.id)} target="_blank" rel="noopener noreferrer" className={linkStyle}>
      View listing <ArrowUpRight size={13} aria-hidden />
    </a>}
    <OutsideLink href={mapLink(listing)}><MapPin size={12} aria-hidden />Map</OutsideLink>
    <OutsideLink href={listing.sourceUrl}>Source</OutsideLink>
    {pin && <span className={'text-[11px] tabular-nums ' + dim}>{pin.latitude.toFixed(5)}, {pin.longitude.toFixed(5)}</span>}
  </div>;
}

function ComparedText({ value, other }: { value: string; other: string }) {
  const [before, different, after] = changedWords(value,other);
  if (!different) return <>{value}</>;
  return <>{before}<mark className="rounded-sm bg-amber-200 text-amber-950 dark:bg-amber-400/40 dark:text-amber-50">{different}</mark>{after}</>;
}

function Difference({ status }: { status: string }) {
  const [Icon, color] = status === 'Different' ? [Split, 'text-amber-800 dark:text-amber-300'] as const
    : status === 'Same' ? [Check, 'text-emerald-700 dark:text-emerald-300'] as const
    : [CircleHelp, dim] as const;
  return <span className={'inline-flex items-center gap-1 font-medium text-[11px] ' + color}>
    <Icon size={12} aria-hidden />{status}
  </span>;
}

export function ListingComparison({ candidate, match }: { candidate: ReviewListing; match: Match }) {
  const [onlyChanges, setOnlyChanges] = useState(false);
  const other = match.listing!;
  const rows = comparisonRows(candidate, other);
  const order = ['Different', 'Missing', 'Same'];
  const available = rows.filter(r => r.status !== 'Absent' && r.key !== 'name')
    .sort((a,b) => order.indexOf(a.status)-order.indexOf(b.status));
  const nameStatus = rows[0].status;
  const absent = rows.filter(r => r.status === 'Absent').map(r => r.label === 'LGA' ? r.label : r.label.toLowerCase());
  const visible = available.filter(r => !onlyChanges || r.status !== 'Same');
  const hasChanges = available.some(r => r.status !== 'Same');
  const summary = matchSummary(rows);
  const compared = 'min-w-0 px-3 py-2 sm:px-4 [overflow-wrap:anywhere]';
  const grid = 'grid grid-cols-2 md:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)]';
  const divider = 'border-l border-slate-200 dark:border-slate-700';
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <p className="text-sm font-semibold">{summary}</p>
      <span title="Straight-line distance between saved coordinates" className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-1 text-xs font-bold tabular-nums">
        <MoveHorizontal size={15} aria-hidden />{distanceLabel(match.distanceMeters)}
      </span>
    </div>
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden text-sm">
      <ComparisonMap candidate={candidate} other={other}/>
      <div role="table" aria-label="Listing differences">
        <div role="row" className={grid + ' grid-rows-[auto_auto] bg-slate-50 dark:bg-slate-800/60'}>
          <div role="columnheader" className="hidden row-span-2 md:flex flex-col justify-center px-3 text-xs font-semibold gap-1">
            Name <Difference status={nameStatus}/>
          </div>
          {[candidate, other].map((p,i) => (
            <div key={i} role="columnheader" className={compared + ' grid row-span-2 grid-rows-subgrid ' + (i ? divider : 'bg-sky-50 dark:bg-sky-950/50 md:border-l border-slate-200 dark:border-slate-700')}>
              <div className={'flex flex-wrap gap-1 items-center font-bold text-xs mb-1 ' + (i ? 'text-slate-600 dark:text-slate-300' : 'text-sky-800 dark:text-sky-300')}>
                <PinKey index={i}/>
                {i === 1 && <span className={match.published ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}>
                  · {match.published ? 'Live' : 'Not live'}
                </span>}
              </div>
              <div className="text-sm sm:text-base font-bold leading-snug">
                {nameStatus === 'Different' ? <ComparedText value={p.name} other={i ? candidate.name : other.name}/> : p.name}
              </div>
            </div>
          ))}
        </div>
        {visible.map(r => (
          <div role="row" key={r.key} className={grid + ' border-t border-slate-200 dark:border-slate-700 ' +
              (r.status === 'Different' ? 'bg-amber-50 dark:bg-amber-950/30' : '')}>
            <div role="rowheader" className="px-3 pt-2 md:py-2 col-span-2 md:col-span-1 flex md:flex-col gap-x-2 md:justify-center items-center md:items-start font-bold text-xs">
              {r.label} <Difference status={r.status}/>
            </div>
            {[r.a,r.b].map((value,i) => (
              <div key={i} role="cell" className={compared + ' flex items-center ' + (i ? divider : 'md:border-l border-slate-200 dark:border-slate-700') +
                (r.status === 'Different' ? ' font-semibold' : '')}>
                {r.status === 'Different' && (r.key === 'address' || r.key === 'branch')
                  ? <span><ComparedText value={value} other={i ? r.a : r.b} /></span>
                  : value || <span className={'text-xs italic ' + dim}>Not provided</span>}
              </div>
            ))}
          </div>
        ))}
        <div role="row" className={grid + ' border-t border-slate-200 dark:border-slate-700'}>
          <div role="rowheader" className="px-3 pt-2 md:py-2 col-span-2 md:col-span-1 flex md:items-center text-xs font-bold">Check sources</div>
          {[candidate,other].map((p,i) => <div role="cell" key={i} className={compared + ' ' + (i ? divider : 'md:border-l border-slate-200 dark:border-slate-700')}>
            <ListingLinks listing={p} live={i === 1 && match.published} />
          </div>)}
        </div>
      </div>
    </div>
    <div className={'flex flex-wrap gap-x-4 gap-y-2 items-center text-xs ' + dim}>
      {hasChanges && available.some(r => r.status === 'Same') && <label className="flex gap-2 items-center font-semibold cursor-pointer">
        <input type="checkbox" className="accent-emerald-600" checked={onlyChanges} onChange={e => setOnlyChanges(e.target.checked)} />
        Hide matching fields
      </label>}
      {absent.length > 0 && <details>
        <summary className="cursor-pointer">Missing from both ({absent.length})</summary>
        <p className="mt-1">{absent.join(', ')}</p>
      </details>}
    </div>
  </div>;
}
