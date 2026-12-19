import React, { useEffect, useRef, useState } from 'react';
import { MapPinOff, Maximize, Minus, Plus } from 'lucide-react';
import type { ReviewListing } from '../api';
import { fitPins, mapFrame, maxZoom, minZoom, pinOffsets, project, tileSize, worldSize, type Point, type View } from './reviewMap';

const pins = [
  { letter: 'A', label: 'New listing', color: '#1556c1' },
  { letter: 'B', label: 'Existing listing', color: '#b93806' },
];

export function PinKey({ index }: { index: number }) {
  const { letter, color, label } = pins[index];
  return <span className="inline-flex items-center gap-1.5">
    <span style={{ backgroundColor: color }} className="grid place-items-center size-5 text-white rounded-full text-[11px]">{letter}</span>
    {label}
  </span>;
}

function MapButton({ label, disabled, onClick, children }: {
  label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled}
    className="grid place-items-center size-9 bg-white hover:bg-slate-100 text-slate-900 disabled:text-slate-400 focus-visible:relative">
    {children}
  </button>;
}

const directions: Record<string, Point> = {
  ArrowLeft: { x: -64, y: 0 }, ArrowRight: { x: 64, y: 0 },
  ArrowUp: { x: 0, y: -64 }, ArrowDown: { x: 0, y: 64 },
};

function move(view: View, dx: number, dy: number): View {
  const scale = worldSize(view.zoom);
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return { zoom: view.zoom, x: clamp(view.x + dx / scale), y: clamp(view.y + dy / scale) };
}

function StreetMap({ listings, first, second }: { listings: ReviewListing[]; first: Point | null; second: Point | null }) {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; view: View } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [custom, setCustom] = useState<View | null>(null);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const el = container.current!;
    const observer = new ResizeObserver(() => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
      setCustom(null);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const view = custom ?? fitPins(first ?? second!, first && second, size);
  const { tiles, screen, scaleBar } = mapFrame(view, size);
  const a = first && screen(first), b = second && screen(second);
  const shifts = pinOffsets(a, b);
  const points = [a, b];
  const offscreen = points.some(p => p && (p.x < 20 || p.x > size.width - 20 || p.y < 52 || p.y > size.height - 22));
  const reset = () => setCustom(null);
  const tileError = tiles.some(t => failed.has(t.path));

  return <>
    <div ref={container} role="region" aria-label="Listing locations" className="relative isolate h-56 sm:h-64 overflow-hidden bg-slate-100 border-b border-slate-200 dark:border-slate-700">
      <div tabIndex={0} role="group" aria-label="Drag or use arrow keys to move the map. Press Home to reset."
        className="absolute inset-0 select-none touch-pinch-zoom cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
        style={{ backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)', backgroundSize: '16px 16px' }}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view };
        }}
        onPointerMove={e => {
          const start = drag.current;
          if (start?.id === e.pointerId) setCustom(move(start.view, start.x - e.clientX, start.y - e.clientY));
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={e => {
          const d = directions[e.key];
          if (d) setCustom(move(view, d.x, d.y));
          else if (e.key === 'Home') reset();
          else return;
          e.preventDefault();
        }}>
        {size.width > 0 && tiles.map(({ path, left, top }) => (
          <img key={path} alt="" draggable={false} referrerPolicy="strict-origin-when-cross-origin"
            src={'https://tile.openstreetmap.org/' + path + '.png'}
            style={{ position: 'absolute', left, top, width: tileSize, height: tileSize, maxWidth: 'none', visibility: failed.has(path) ? 'hidden' : 'visible' }}
            onError={() => setFailed(prev => new Set(prev).add(path))}
            onLoad={() => { if (failed.has(path)) setFailed(prev => { const next = new Set(prev); next.delete(path); return next; }); }} />
        ))}
        <svg className="absolute inset-0 pointer-events-none" width="100%" height="100%" aria-hidden>
          {a && b && <>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="white" strokeWidth="5" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#334155" strokeWidth="2" strokeDasharray="5 4" />
          </>}
          {points.map((p, i) => p && <g key={i} transform={'translate(' + p.x + ' ' + p.y + ')'}>
            <path d={'M0 0 L' + (shifts[i]-8) + ' -30 h16 Z'} fill={pins[i].color} stroke="white" strokeWidth="2" strokeLinejoin="round" />
          </g>)}
          {points.map((p, i) => p && <circle key={i} cx={p.x} cy={p.y} r="4" stroke="white" strokeWidth="2"
            fill={a && b && a.x === b.x && a.y === b.y ? '#334155' : pins[i].color}/>)}
        </svg>
      </div>
      {points.map((p, i) => {
        if (!p || p.x < 0 || p.x > size.width || p.y < 0 || p.y > size.height) return null;
        const { letter, color, label } = pins[i];
        const title = 'Zoom to ' + letter + ' · ' + label + ' · ' + listings[i].name;
        return <button key={i} type="button" aria-label={title} title={title}
          style={{ left: p.x + shifts[i], top: p.y - 32, backgroundColor: color }}
          onClick={() => setCustom({ ...(i ? second! : first!), zoom: maxZoom })}
          className="absolute -translate-x-1/2 -translate-y-1/2 grid place-items-center size-9 rounded-full border-[3px] border-white shadow-md text-base font-extrabold text-white hover:scale-110 focus-visible:outline-slate-900">
          {letter}
        </button>;
      })}
      <div className="absolute top-2.5 left-2.5 rounded-lg overflow-hidden shadow-md divide-y divide-slate-200 ring-1 ring-black/10">
        <MapButton label="Zoom in" disabled={view.zoom >= maxZoom} onClick={() => setCustom({ ...view, zoom: view.zoom + 1 })}><Plus size={18}/></MapButton>
        <MapButton label="Zoom out" disabled={view.zoom <= minZoom} onClick={() => setCustom({ ...view, zoom: view.zoom - 1 })}><Minus size={18}/></MapButton>
        <MapButton label={a && b ? 'Show both pins' : 'Reset map'} onClick={reset}><Maximize size={16}/></MapButton>
      </div>
      {offscreen && custom && <button type="button" onClick={reset}
        className="absolute top-2.5 right-2.5 bg-white text-slate-900 rounded-lg px-3 h-9 text-xs font-bold shadow-md">
        {a && b ? 'Show both' : 'Find pin'}
      </button>}
      <div style={{ width: scaleBar.width }} className="absolute bottom-1 left-1.5 text-[10px] font-semibold text-center bg-white/90 text-slate-900 border-x border-b-2">
        {scaleBar.label}
      </div>
      <a className="absolute right-0 bottom-0 bg-white/95 text-[10px] leading-5 px-1.5 text-slate-800 hover:underline"
        href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
    </div>
    {tileError && <p role="status" className="text-xs px-3 py-2">Some streets could not load. Pins still show the saved locations.</p>}
  </>;
}

export function ComparisonMap({ candidate, other }: { candidate: ReviewListing; other: ReviewListing }) {
  const a = candidate.coordinates, b = other.coordinates;
  const same = a && b && a.latitude === b.latitude && a.longitude === b.longitude;
  const missing = !a && !b ? 'Neither listing has coordinates to show on a map.'
    : !a ? 'No coordinates for A (new listing). Only B is shown.'
    : !b ? 'No coordinates for B (existing listing). Only A is shown.' : null;
  return <>
    {(a || b) && <StreetMap key={[a?.latitude,a?.longitude,b?.latitude,b?.longitude].join('/')}
      first={a && project(a)} second={b && project(b)} listings={[candidate, other]}/>}
    {(same || missing) && <p className="flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b border-slate-200 dark:border-slate-700">
      {missing && <MapPinOff size={15} className="shrink-0" aria-hidden />}
      {missing || 'Both pins point to the same coordinates. Check the business details below.'}
    </p>}
  </>;
}
