import { Box, LocateFixed, Minus, Pause, Play, Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isolateState, loadNigeriaGeo, type NigeriaGeo } from '../../data/geo/nigeriaGeo';
import { STATES_DATA, ZONES } from '../../data/nigeriaData';
import { usePrefersReducedMotion } from '../../hooks/useMediaQuery';
import { cn } from '../../lib/cn';
import { navigate, paths } from '../../lib/router';
import type { StateInfo } from '../../types';
import { Link } from '../ui/Link';
import { ARROW_DIRECTIONS, atlasDestination, isDoubleTap, nearestInDirection, OPEN_MS, type AtlasTap } from './atlasNavigation';
import { detectAtlasPlan } from './atlasSupport';
import type { AtlasActivation, AtlasProject, AtlasQuality, StateStat } from './atlasTypes';
import { NigeriaMapSvg } from './NigeriaMapSvg';
import type { AtlasScene } from './atlasScene';

const INFO_BY_KEY = new Map(STATES_DATA.map((s) => [s.key, s]));

const LANDMARKS = [
  { key: 'lagos', label: 'Lagos' },
  { key: 'fct', label: 'Abuja' },
  { key: 'kano', label: 'Kano' },
  { key: 'rivers', label: 'Port Harcourt' },
];

// An explicit opt-in on a low-power device follows the visitor from the homepage into the directory.
let requested3D = false;

interface AtlasProps {
  loaded: boolean;
  stats: ReadonlyMap<string, StateStat>;
  /** Fraction of the width to shift the map right, leaving room for text on wide layouts. */
  layoutOffset?: number;
  className?: string;
}

export type NigeriaAtlasProps = AtlasProps & (
  | { stateInfo?: never; selectedKey: string | null; onSelect: (key: string | null) => void }
  | { stateInfo: StateInfo; selectedKey?: never; onSelect?: never }
);

const canEnable3D = (reason?: string) => reason === 'software-gl' || reason === 'low-end' || reason === 'save-data';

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
 * The country and individual state maps. The SVG relief paints as soon as the boundary data arrives; on capable devices it is then
 * replaced by the interactive 3D scene (loaded lazily). If 3D is unavailable, slow, or fails, the SVG map stays
 * and everything still works. Keyboard and screen-reader users get arrow-key navigation and spoken announcements.
 */
export function NigeriaAtlas({ stats, loaded, stateInfo, selectedKey: previewKey = null, onSelect, layoutOffset = 0, className }: NigeriaAtlasProps) {
  const descId = useId();
  const detailKey = stateInfo?.key;
  const prefersReducedMotion = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);
  const reducedMotion = paused || prefersReducedMotion;
  const [use3D, setUse3D] = useState(requested3D);
  const plan = useMemo(() => {
    if (typeof window === 'undefined') return { use3d: false, quality: 'low' as AtlasQuality, forced: false };
    const automatic = detectAtlasPlan(window.location.search);
    return use3D && canEnable3D(automatic.reason) ? { ...automatic, use3d: true } : automatic;
  }, [use3D]);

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

  const lastTap = useRef<(AtlasTap & { origin: ReturnType<AtlasProject> }) | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const cancelTap = useCallback(() => { lastTap.current = null; }, []);

  const reset = () => {
    cancelTap();
    setOpening(null);
    setKbKey(null);
    setHoverKey(null);
    onSelect?.(null);
    sceneRef.current?.resetView();
  };

  const open = useCallback((key: string) => {
    cancelTap();
    if (detailKey) {
      // The compatibility click after a touch release would otherwise return focus to the canvas.
      const results = document.getElementById('results');
      if (results) requestAnimationFrame(() => {
        results.focus({ preventScroll: true });
        results.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'instant' : 'smooth' });
      });
      return;
    }
    const destination = atlasDestination(key);
    if (!destination) return;
    if (reducedMotion) navigate(destination.href);
    else setOpening(destination);
  }, [cancelTap, detailKey, reducedMotion]);

  const activate = useCallback<AtlasActivation>((key, event) => {
    if (opening || drag.current?.moved) return;
    const tap = { key, clientX: event.clientX, clientY: event.clientY, timeStamp: event.timeStamp };
    const previous = lastTap.current;
    if (previous?.key && (detailKey || previewKey === previous.key)) {
      // Track movement of the original state, even when the cursor is now over water or a neighbour.
      const now = projectRef.current?.(previous.key);
      const moved = !detailKey && now && previous.origin &&
        Math.hypot(now.x - previous.origin.x, now.y - previous.origin.y) > 6;
      if (isDoubleTap(previous, tap, !!moved)) {
        open(previous.key);
        return;
      }
    }
    lastTap.current = key ? { ...tap, origin: projectRef.current?.(key) ?? null } : null;
    setKbKey(null);
    onSelect?.(key);
  }, [detailKey, onSelect, open, opening, previewKey]);

  useEffect(() => {
    if (!opening) return;
    const id = window.setTimeout(() => {
      const enter = () => navigate(opening.href);
      if (!reducedMotion && document.startViewTransition) document.startViewTransition(enter);
      else enter();
    }, reducedMotion ? 0 : OPEN_MS);
    return () => window.clearTimeout(id);
  }, [opening, reducedMotion]);

  useEffect(() => {
    window.addEventListener('scroll', cancelTap, { passive: true });
    window.addEventListener('blur', cancelTap);
    return () => {
      window.removeEventListener('scroll', cancelTap);
      window.removeEventListener('blur', cancelTap);
    };
  }, [cancelTap]);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<AtlasScene | null>(null);
  const projectRef = useRef<AtlasProject | null>(null);
  const landmarks = useRef(new Map<string, HTMLSpanElement>());
  const hoverLabelRef = useRef<HTMLDivElement>(null);
  const selectedLabelRef = useRef<HTMLDivElement>(null);

  // Latest values for callbacks that outlive a render (the scene is created once).
  const live = useRef({ stats, selectedKey, openingKey, activate, layoutOffset, reducedMotion, mode, active: null as string | null });
  live.current = { stats, selectedKey, openingKey, activate, layoutOffset, reducedMotion, mode, active: openingKey ?? kbKey ?? hoverKey };

  useEffect(() => {
    let cancelled = false;
    loadNigeriaGeo()
      .then((g) => !cancelled && setGeo(detailKey ? isolateState(g, detailKey) : g))
      .catch(() => !cancelled && setGeoFailed(true));
    return () => {
      cancelled = true;
    };
  }, [detailKey]);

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
      // For the two northern labels, show the count below the pin so the city link stays readable.
      const below = !live.current.openingKey && (key === 'kano' || key === 'fct') && p.y < height - 70;
      const y = Math.max(60, Math.min(height, p.y + (below ? 66 : -10)));
      el.style.opacity = '1';
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    };
    place(hoverLabelRef.current, active && active !== sel ? active : null);
    place(selectedLabelRef.current, !active || active === sel ? sel : null);
    if (!live.current.openingKey) {
      for (const [key, el] of landmarks.current) {
        const p = projectRef.current?.(key, true);
        const below = detailKey ? p && p.y < 58 : key === 'lagos' || key === 'rivers';
        if (detailKey && p) {
          el.dataset.below = String(Boolean(below));
          el.style.setProperty('--label-shift', `${Math.max(60 - p.x, Math.min(0, width - p.x - 60))}px`);
        }
        const visible = p && p.x > 12 && p.x < width - 12 && p.y > (below ? 5 : 32) && p.y < height - (below ? 24 : 6);
        el.style.visibility = visible ? 'visible' : 'hidden';
        if (visible) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      }
    }
  }, [detailKey]);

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
          onActivate: (key, event) => live.current.activate(key, event),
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
        created.setSelected(live.current.selectedKey, !!live.current.openingKey);
        const rect = container.getBoundingClientRect();
        created.setSize(rect.width, rect.height);

        ro = new ResizeObserver(([entry]) => created.setSize(entry.contentRect.width, entry.contentRect.height));
        ro.observe(container);
        io = new IntersectionObserver(([entry]) => {
          inView = entry.isIntersecting;
          created.setActive(inView && !document.hidden);
        }, { threshold: 0.01 });
        io.observe(container);
      } catch (err) {
        if (!cancelled) fallBack(err);
      }
    };

    let inView = true;
    const onVisibility = () => scene?.setActive(inView && !document.hidden);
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
  useEffect(() => void sceneRef.current?.setSelected(selectedKey, !!openingKey), [selectedKey, openingKey, mode]);
  useEffect(() => void sceneRef.current?.setFocus(kbKey), [kbKey, mode]);
  useEffect(() => void sceneRef.current?.setLayout(layoutOffset), [layoutOffset]);
  useEffect(() => void sceneRef.current?.setReducedMotion(reducedMotion), [reducedMotion]);

  // ---- Keyboard -------------------------------------------------------------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    cancelTap();
    if (e.key === 'Escape') {
      reset();
      return;
    }
    if (!geo || e.target !== e.currentTarget) return;
    const dir = ARROW_DIRECTIONS[e.key];
    if (dir) {
      e.preventDefault();
      if (detailKey) {
        sceneRef.current?.rotate(dir);
        return;
      }
      const from = kbKey ?? selectedKey;
      if (selectedKey) onSelect?.(null);
      setKbKey(from ? (nearestInDirection(geo.states, from, dir) ?? from) : 'fct');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) open(detailKey ?? kbKey ?? selectedKey ?? hoverKey ?? 'fct');
    } else if (e.key === ' ' && !detailKey) {
      e.preventDefault();
      onSelect?.(kbKey ?? hoverKey ?? selectedKey ?? 'fct');
      setKbKey(null);
    } else if (e.key === '+' || e.key === '=') sceneRef.current?.zoomBy(0.8);
    else if (e.key === '-') sceneRef.current?.zoomBy(1.25);
  };

  const hoverInfo = hoverKey || kbKey ? INFO_BY_KEY.get((kbKey ?? hoverKey)!) : undefined;
  const selectedInfo = selectedKey ? INFO_BY_KEY.get(selectedKey) : undefined;
  const showHover = !openingKey && hoverInfo && hoverInfo.key !== selectedKey;
  const previewOnMarker = !openingKey && LANDMARKS.some(({ key }) => key === selectedKey);
  const offer3D = !plan.use3d && canEnable3D(plan.reason);
  const animationControl = !prefersReducedMotion && (
    <MapButton label={paused ? 'Play map animation' : 'Pause map animation'} onClick={() => setPaused(!paused)}>
      {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
    </MapButton>
  );
  const spoken = kbKey ? INFO_BY_KEY.get(kbKey) : selectedInfo;
  const ready3d = mode === 'webgl';
  const markers = stateInfo ? [{ key: stateInfo.key, label: stateInfo.capital }] : LANDMARKS;

  const labelClass =
    'pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded-xl px-3 py-1.5 opacity-0 shadow-xl transition-opacity duration-200 ' +
    'after:absolute after:left-1/2 after:top-full after:h-2 after:w-px after:-translate-x-1/2 after:bg-current';

  return (
    <div
      ref={containerRef}
      role="group"
      tabIndex={0}
      aria-roledescription="interactive map"
      aria-label={stateInfo ? `Map of ${stateInfo.name}, capital ${stateInfo.capital}` : "Map of Nigeria's 36 states and the Federal Capital Territory"}
      data-renderer={mode}
      data-zoomed={!!selectedKey}
      data-paused={reducedMotion}
      aria-describedby={descId}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        if (!detailKey && e.currentTarget === e.target && e.currentTarget.matches(':focus-visible')) setKbKey(selectedKey ?? 'fct');
      }}
      onBlur={(e) => {
        if (e.target === e.currentTarget) setKbKey(null);
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) cancelTap();
      }}
      onPointerDownCapture={(e) => {
        if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button')) cancelTap();
        drag.current = { x: e.clientX, y: e.clientY, moved: !e.isPrimary };
      }}
      onPointerCancelCapture={cancelTap}
      onWheelCapture={cancelTap}
      onPointerMoveCapture={(e) => {
        if (kbKey) setKbKey(null);
        const press = drag.current;
        if (press && e.buttons && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
          press.moved = true;
          cancelTap();
        }
      }}
      className={cn('relative isolate rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-brass-400/80', className)}
    >
      <p id={descId} className="sr-only">
        {stateInfo
          ? 'Press Enter to jump to business listings. In 3D, use the arrow keys to rotate and plus or minus to zoom. Escape resets the view.'
          : 'Tap a state to zoom in. Double-tap to open its directory. Use arrow keys to move, Enter to open, Space to zoom and Escape to reset. You can also choose a state below.'}
      </p>

      {geo && !posterGone && (
        <div className={cn('atlas-surface absolute inset-0 duration-500', ready3d ? 'pointer-events-none opacity-0 blur-sm' : 'opacity-100')}>
          {/* The entrance animation lives on an inner element so it can never override the crossfade above. */}
          <div className={cn('h-full w-full', !reducedMotion && 'animate-fade-in')}>
            <NigeriaMapSvg
              key={fellBack ? 'fallback' : 'poster'}
              geo={geo}
              stats={stats}
              selectedKey={selectedKey}
              entering={!!openingKey}
              reducedMotion={reducedMotion}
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
          className={cn('atlas-surface absolute inset-0 h-full w-full cursor-grab duration-500', ready3d ? 'opacity-100' : 'pointer-events-none opacity-0')}
        />
      )}

      {geoFailed && (
        <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-ink-300">
          {stateInfo ? 'Map unavailable. Business listings are below.' : 'The map could not be loaded. Pick a state from the list instead.'}
        </p>
      )}

      <div className={cn('pointer-events-none absolute inset-0', opening && 'hidden')}>
        {markers.map(({ key, label }) => (
          <span
            key={key}
            ref={(el) => {
              if (el) landmarks.current.set(key, el);
              else landmarks.current.delete(key);
            }}
            className={cn('atlas-landmark', stateInfo && 'atlas-capital')}
            data-place={key}
            data-selected={key === selectedKey}
          >
            {stateInfo ? (
              <span className="capital-name">{label}</span>
            ) : (
              <Link
                to={paths.state(key)}
                aria-label={`Open ${label} directory`}
                title={loaded ? `${label} · ${countText(stats.get(key))}` : label}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                  event.preventDefault();
                  if (event.detail === 0) open(key);
                  else activate(key, event);
                }}
              >
                {label}
              </Link>
            )}
          </span>
        ))}
      </div>
      <div ref={hoverLabelRef} aria-hidden="true" className={cn(labelClass, 'bg-ink-950/95 text-ivory ring-1 ring-white/15', !showHover && 'hidden')}>
        {showHover && (
          <>
            <span className="block text-sm font-semibold">
              {hoverInfo.key === 'fct' ? 'Abuja (FCT)' : hoverInfo.name}
            </span>
            <span className="block text-xs text-ink-300">{loaded ? countText(stats.get(hoverInfo.key)) : ZONES[hoverInfo.zone].name}</span>
          </>
        )}
      </div>
      <div ref={selectedLabelRef} aria-hidden="true" className={cn(labelClass, 'bg-brass-400 text-ink-950 ring-1 ring-brass-200/60', previewOnMarker && 'hidden')}>
        {selectedInfo && (
          <>
            <span className="type-subtitle block text-[1.05rem] leading-tight">{selectedInfo.key === 'fct' ? 'Abuja (FCT)' : selectedInfo.name}</span>
            <span className="block text-[11px] text-ink-800">
              {openingKey ? 'Opening directory…' : (
                <>
                  <span className="pointer-coarse:hidden">Double-click to open</span>
                  <span className="hidden pointer-coarse:inline">Double-tap to open</span>
                </>
              )}
            </span>
          </>
        )}
      </div>

      {geo && ready3d && <div className="absolute right-0 top-1 z-30">{animationControl}</div>}
      {geo && (
        <div className="absolute bottom-1 right-0 z-30 flex flex-col items-end gap-1.5 sm:bottom-2">
          {!ready3d && animationControl}
          {offer3D && (
            <button
              type="button"
              aria-label="Enable 3D"
              title="Enable 3D"
              className="glass inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-white hover:bg-white/15"
              onClick={() => {
                requested3D = true;
                setUse3D(true);
              }}
            >
              <Box className="size-4" aria-hidden="true" /> <span className="hidden sm:inline">Enable</span> 3D
            </button>
          )}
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
              onClick={reset}
            >
              <LocateFixed className="h-4 w-4" />
            </MapButton>
          )}
        </div>
      )}

      {stateInfo && geo && (
        <p aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-full mt-1 text-center text-xs text-white/75">
          {ready3d && 'Drag to rotate · '}
          <span className="pointer-coarse:hidden">Double-click for listings</span>
          <span className="hidden pointer-coarse:inline">Double-tap for listings</span>
        </p>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {stateInfo ? `${stateInfo.capital}, capital of ${stateInfo.name}.` : spoken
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
