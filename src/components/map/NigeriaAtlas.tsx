import { ArrowUpRight, LocateFixed, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { loadNigeriaGeo, type NigeriaGeo } from '../../data/geo/nigeriaGeo';
import { STATES_DATA, ZONES } from '../../data/nigeriaData';
import { usePrefersReducedMotion } from '../../hooks/useMediaQuery';
import { cn } from '../../lib/cn';
import { navigate, paths } from '../../lib/router';
import { Link } from '../ui/Link';
import { ARROW_DIRECTIONS, atlasDestination, nearestInDirection } from './atlasNavigation';
import { detectAtlasPlan } from './atlasSupport';
import type { AtlasProject, AtlasQuality, StateStat } from './atlasTypes';
import { NigeriaMapSvg } from './NigeriaMapSvg';
import type { AtlasScene } from './atlasScene';

const INFO_BY_KEY = new Map(STATES_DATA.map((s) => [s.key, s]));

const LANDMARKS = [
  { key: 'lagos', label: 'Lagos' },
  { key: 'fct', label: 'Abuja' },
  { key: 'kano', label: 'Kano' },
  { key: 'rivers', label: 'Port Harcourt' },
];

export interface NigeriaAtlasProps {
  loaded: boolean;
  stats: ReadonlyMap<string, StateStat>;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Fraction of the width to shift the map right, leaving room for text on wide layouts. */
  layoutOffset?: number;
  className?: string;
}

const countText = (stat: StateStat | undefined) =>
  stat && stat.count > 0 ? `${stat.count.toLocaleString('en-NG')} ${stat.count === 1 ? 'business' : 'businesses'}` : 'No listings yet';

/** Runs `fn` once the browser is idle (or soon after), so loading 3D never competes with first paint. */
function whenIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(fn, { timeout: 1500 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(fn, 250);
  return () => window.clearTimeout(id);
}

/**
 * The homepage map. The SVG relief paints as soon as the boundary data arrives; on capable devices it is then
 * replaced by the interactive 3D scene (loaded lazily). If 3D is unavailable, slow, or fails, the SVG map stays
 * and everything still works. Keyboard and screen-reader users get arrow-key navigation and spoken announcements.
 */
export function NigeriaAtlas({ stats, loaded, selectedKey: previewKey, onSelect, layoutOffset = 0, className }: NigeriaAtlasProps) {
  const descId = useId();
  const reducedMotion = usePrefersReducedMotion();
  const plan = useMemo(() => (typeof window === 'undefined' ? { use3d: false, quality: 'low' as AtlasQuality, forced: false } : detectAtlasPlan(window.location.search)), []);

  const [geo, setGeo] = useState<NigeriaGeo | null>(null);
  const [geoFailed, setGeoFailed] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [kbKey, setKbKey] = useState<string | null>(null);
  const [mode, setMode] = useState<'svg' | 'webgl'>('svg');
  /** The poster is removed shortly after the 3D scene takes over; it comes back if 3D ever fails. */
  const [posterGone, setPosterGone] = useState(false);
  /** 3D was planned but failed, so the SVG map is now the whole experience. */
  const [fellBack, setFellBack] = useState(false);
  const [opening, setOpening] = useState<ReturnType<typeof atlasDestination>>(null);
  const openingKey = opening?.key;
  const selectedKey = openingKey ?? previewKey;

  // Both renderers and the keyboard enter the same state directory. Only an explicit activation
  // navigates. The native picker and Space can still preview a state and scope the search.
  const activate = useCallback((key: string | null) => {
    const destination = atlasDestination(key);
    if (!destination) {
      setOpening(null);
      onSelect(null);
      return;
    }
    if (reducedMotion) navigate(destination.href);
    else setOpening(destination);
  }, [onSelect, reducedMotion]);

  useEffect(() => {
    if (!opening) return;
    const id = window.setTimeout(() => navigate(opening.href), 300);
    return () => window.clearTimeout(id);
  }, [opening]);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<AtlasScene | null>(null);
  const projectRef = useRef<AtlasProject | null>(null);
  const landmarks = useRef(new Map<string, HTMLSpanElement>());
  const hoverLabelRef = useRef<HTMLDivElement>(null);
  const selectedLabelRef = useRef<HTMLDivElement>(null);

  // Latest values for callbacks that outlive a render (the scene is created once).
  const live = useRef({ stats, selectedKey, activate, layoutOffset, reducedMotion, mode, active: null as string | null });
  live.current = { stats, selectedKey, activate, layoutOffset, reducedMotion, mode, active: openingKey ?? kbKey ?? hoverKey };

  useEffect(() => {
    let cancelled = false;
    loadNigeriaGeo()
      .then((g) => !cancelled && setGeo(g))
      .catch(() => !cancelled && setGeoFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- Labels: React owns their text, the renderer owns their position ------------------------------------------
  const placeLabels = useCallback(() => {
    const { selectedKey: sel, active } = live.current;
    const container = containerRef.current;
    if (!container) return;
    const { clientWidth: width, clientHeight: height } = container;
    const place = (el: HTMLElement | null, key: string | null) => {
      if (!el) return;
      const p = key ? projectRef.current?.(key) : null;
      if (!p) {
        el.style.opacity = '0';
        return;
      }
      const x = Math.max(74, Math.min(width - 74, p.x));
      const y = Math.max(60, Math.min(height, p.y - 10));
      el.style.opacity = '1';
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    };
    place(hoverLabelRef.current, active && active !== sel ? active : null);
    place(selectedLabelRef.current, !active || active === sel ? sel : null);
    if (!sel) {
      for (const [key, el] of landmarks.current) {
        const p = projectRef.current?.(key, true);
        const below = key === 'lagos' || key === 'rivers';
        const visible = p && p.x > 12 && p.x < width - 12 && p.y > (below ? 5 : 32) && p.y < height - (below ? 24 : 6);
        el.style.visibility = visible ? 'visible' : 'hidden';
        if (visible) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      }
    }
  }, []);

  useLayoutEffect(() => {
    placeLabels();
  }, [placeLabels, hoverKey, kbKey, selectedKey, openingKey, geo, mode]);

  const handleSvgProject = useCallback(
    (project: AtlasProject) => {
      if (live.current.mode !== 'svg') return;
      projectRef.current = project;
      placeLabels();
    },
    [placeLabels],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mode !== 'svg') return;
    const ro = new ResizeObserver(placeLabels);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, placeLabels]);

  // ---- 3D upgrade -----------------------------------------------------------------------------------------------
  useEffect(() => {
    if (!geo || !plan.use3d) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let scene: AtlasScene | null = null;
    let ro: ResizeObserver | null = null;
    let io: IntersectionObserver | null = null;
    let revealed = false;

    const fallBack = (why: unknown) => {
      if (why) console.warn('[atlas] 3D unavailable, using the 2D map.', why);
      ro?.disconnect();
      io?.disconnect();
      setHoverKey(null);
      scene?.dispose();
      scene = null;
      sceneRef.current = null;
      projectRef.current = null;
      setMode('svg');
      setPosterGone(false);
      setFellBack(true);
    };

    const zoneOf = (key: string) => INFO_BY_KEY.get(key)?.zone;

    const boot = async () => {
      try {
        const { AtlasScene: Scene } = await import('./atlasScene');
        if (cancelled) return;
        const created = new Scene({
          canvas,
          geo,
          quality: plan.quality,
          adaptive: !plan.forced,
          reducedMotion: live.current.reducedMotion,
          zoneOf,
          onHover: setHoverKey,
          onActivate: (key) => live.current.activate(key),
          onRendered: () => {
            placeLabels();
            if (!revealed) {
              revealed = true;
              setMode('webgl');
            }
          },
          onContextLost: () => fallBack('WebGL context lost'),
        });
        scene = created;
        sceneRef.current = created;
        projectRef.current = (key, capital) => created.project(key, capital);
        created.setStats(live.current.stats);
        created.setLayout(live.current.layoutOffset);
        created.setSelected(live.current.selectedKey);
        const rect = container.getBoundingClientRect();
        created.setSize(rect.width, rect.height);

        ro = new ResizeObserver(([entry]) => created.setSize(entry.contentRect.width, entry.contentRect.height));
        ro.observe(container);
        io = new IntersectionObserver(([entry]) => created.setActive(entry.isIntersecting && !document.hidden), { threshold: 0.01 });
        io.observe(container);
      } catch (err) {
        if (!cancelled) fallBack(err);
      }
    };

    const onVisibility = () => scene?.setActive(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    const cancelIdle = whenIdle(boot);

    return () => {
      cancelled = true;
      cancelIdle();
      document.removeEventListener('visibilitychange', onVisibility);
      ro?.disconnect();
      io?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
      projectRef.current = null;
    };
  }, [geo, plan, placeLabels]);

  useEffect(() => {
    if (mode !== 'webgl') {
      setPosterGone(false);
      return;
    }
    const t = window.setTimeout(() => setPosterGone(true), 700);
    return () => window.clearTimeout(t);
  }, [mode]);

  useEffect(() => void sceneRef.current?.setStats(stats), [stats]);
  useEffect(() => void sceneRef.current?.setSelected(selectedKey), [selectedKey, mode]);
  useEffect(() => void sceneRef.current?.setFocus(kbKey), [kbKey, mode]);
  useEffect(() => void sceneRef.current?.setLayout(layoutOffset), [layoutOffset]);
  useEffect(() => void sceneRef.current?.setReducedMotion(reducedMotion), [reducedMotion]);

  // ---- Keyboard -------------------------------------------------------------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!geo || e.target !== e.currentTarget) return;
    const dir = ARROW_DIRECTIONS[e.key];
    if (dir) {
      e.preventDefault();
      const from = kbKey ?? selectedKey;
      if (selectedKey) activate(null);
      setKbKey(from ? (nearestInDirection(geo.states, from, dir) ?? from) : 'fct');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) activate(kbKey ?? selectedKey ?? hoverKey ?? 'fct');
    } else if (e.key === ' ') {
      e.preventDefault();
      onSelect(kbKey ?? hoverKey ?? selectedKey ?? 'fct');
      setKbKey(null);
    } else if (e.key === 'Escape') {
      setKbKey(null);
      activate(null);
    } else if (e.key === '+' || e.key === '=') sceneRef.current?.zoomBy(0.8);
    else if (e.key === '-') sceneRef.current?.zoomBy(1.25);
  };

  const hoverInfo = hoverKey || kbKey ? INFO_BY_KEY.get((kbKey ?? hoverKey)!) : undefined;
  const selectedInfo = selectedKey ? INFO_BY_KEY.get(selectedKey) : undefined;
  const showHover = !openingKey && hoverInfo && hoverInfo.key !== selectedKey;
  const spoken = kbKey ? INFO_BY_KEY.get(kbKey) : selectedInfo;
  const ready3d = mode === 'webgl';

  const labelClass =
    'pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded-xl px-3 py-1.5 text-ivory opacity-0 shadow-xl transition-opacity duration-200 ' +
    'after:absolute after:left-1/2 after:top-full after:h-2 after:w-px after:-translate-x-1/2 after:bg-current';

  return (
    <div
      ref={containerRef}
      role="group"
      tabIndex={0}
      aria-roledescription="interactive map"
      aria-label="Map of Nigeria's 36 states and the Federal Capital Territory"
      aria-describedby={descId}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        if (e.currentTarget === e.target && e.currentTarget.matches(':focus-visible')) setKbKey(selectedKey ?? 'fct');
      }}
      onBlur={(e) => {
        if (e.target === e.currentTarget) setKbKey(null);
      }}
      onPointerMove={() => kbKey && setKbKey(null)}
      className={cn('relative isolate rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-brass-400/80', className)}
    >
      <p id={descId} className="sr-only">
        Use arrow keys to move between states. Enter opens the state directory. Space previews a state. Escape resets the map. You can also choose a state below.
      </p>

      {geo && !posterGone && (
        <div className={cn('absolute inset-0 transition-[opacity,filter] duration-500', ready3d ? 'pointer-events-none opacity-0 blur-sm' : 'opacity-100')}>
          {/* The entrance animation lives on an inner element so it can never override the crossfade above. */}
          <div className={cn('h-full w-full', !reducedMotion && 'animate-fade-in')}>
            <NigeriaMapSvg
              geo={geo}
              stats={stats}
              selectedKey={selectedKey}
              focusKey={openingKey ?? kbKey ?? hoverKey}
              onActivate={activate}
              onHover={setHoverKey}
              onProject={handleSvgProject}
              decorated={!plan.use3d || fellBack}
            />
          </div>
        </div>
      )}

      {plan.use3d && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={cn('absolute inset-0 h-full w-full cursor-grab transition-opacity duration-500', ready3d ? 'opacity-100' : 'pointer-events-none opacity-0')}
        />
      )}

      {geoFailed && (
        <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-ink-300">
          The map could not be loaded. Pick a state from the list instead.
        </p>
      )}

      <div className={cn('pointer-events-none absolute inset-0 transition-opacity', selectedKey && 'hidden', hoverInfo && 'opacity-40')}>
        {LANDMARKS.map(({ key, label }) => (
          <span
            key={key}
            ref={(el) => {
              if (el) landmarks.current.set(key, el);
              else landmarks.current.delete(key);
            }}
            className="atlas-landmark"
            data-place={key}
          >
            <Link
              to={paths.state(key)}
              aria-label={`Open ${label} directory`}
              title={loaded ? `${label} · ${countText(stats.get(key))}` : label}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                activate(key);
              }}
            >
              {label}
            </Link>
          </span>
        ))}
      </div>
      <div ref={hoverLabelRef} aria-hidden="true" className={cn(labelClass, 'bg-ink-950/95 ring-1 ring-white/15', !showHover && 'hidden')}>
        {showHover && (
          <>
            <span className="flex items-center justify-between gap-2 text-sm font-semibold">
              {hoverInfo.key === 'fct' ? 'Abuja (FCT)' : hoverInfo.name}
              <ArrowUpRight className="size-4 text-jade-300" />
            </span>
            <span className="block text-xs text-ink-300">{loaded ? countText(stats.get(hoverInfo.key)) : ZONES[hoverInfo.zone].name}</span>
          </>
        )}
      </div>
      <div ref={selectedLabelRef} aria-hidden="true" className={cn(labelClass, 'bg-brass-400 text-ink-950 ring-1 ring-brass-200/60')}>
        {selectedInfo && (
          <>
            <span className="type-subtitle block text-[1.05rem] leading-tight">{selectedInfo.key === 'fct' ? 'Abuja (FCT)' : selectedInfo.name}</span>
            <span className="block text-[11px] text-ink-800">{openingKey ? 'Opening directory…' : ZONES[selectedInfo.zone].name}</span>
          </>
        )}
      </div>

      {geo && (
        <div className="absolute bottom-3 right-3 z-30 flex flex-col gap-2 sm:bottom-4 sm:right-4">
          {ready3d && (
            <>
              <MapButton label="Zoom in" onClick={() => sceneRef.current?.zoomBy(0.8)}>
                <Plus className="h-4 w-4" />
              </MapButton>
              <MapButton label="Zoom out" onClick={() => sceneRef.current?.zoomBy(1.25)}>
                <Minus className="h-4 w-4" />
              </MapButton>
            </>
          )}
          {(selectedKey || ready3d) && (
            <MapButton
              label={selectedKey ? 'Back to all of Nigeria' : 'Reset view'}
              onClick={() => {
                setKbKey(null);
                activate(null);
                sceneRef.current?.resetView();
              }}
            >
              <LocateFixed className="h-4 w-4" />
            </MapButton>
          )}
        </div>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {spoken
          ? `${spoken.name}, ${ZONES[spoken.zone].name}. ${loaded ? countText(stats.get(spoken.key)) + '. ' : ''}Press Enter to open the directory.`
          : 'Showing all of Nigeria.'}
      </div>
    </div>
  );
}

function MapButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="glass grid h-10 w-10 place-items-center rounded-full text-ivory transition hover:bg-white/15 active:scale-95"
    >
      {children}
    </button>
  );
}
