import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { STATE_CAPITALS } from '../../data/geo/capitals';
import { projectLonLat, stateToSvgPath } from '../../data/geo/nigeriaGeo';
import { STATES_DATA } from '../../data/nigeriaData';
import { nationalOutline, simplifyLoop } from './atlasOutline';
import { PALETTE, ZONE_TOP, intensityFor, maxCount, mixHex } from './atlasPalette';
import type { AtlasRendererProps } from './atlasTypes';

const SCALE = 1000; // 1 map unit (national width) = 1000 SVG units
const WALL = 15; // visible thickness of an unselected state
const LIFT = 15; // how far a hovered or selected state rises
const PAD = 28;
/** States smaller than this get an invisible, larger tap target. */
const SMALL_AREA = 0.0046;
const HIT_RADIUS = 17;

const ZONE_BY_KEY = new Map(STATES_DATA.map((s) => [s.key, s.zone]));

/**
 * A flat, top-down rendering of the same boundary data as the 3D scene, drawn as stacked copies of each state to
 * suggest relief. It is the instant poster while WebGL loads, the fallback where WebGL is missing, and the whole experience
 * on reduced-data connections, so it is interactive and keyboard-aware, not a picture.
 *
 * `decorated` adds the glowing border and the city lights. It is off while the SVG is only the poster for the 3D scene,
 * which brings its own lights on during its opening, so nothing appears, vanishes and appears again.
 */
function NigeriaMapSvgImpl({ geo, stats, selectedKey, focusKey, onActivate, onHover, onProject, decorated = false }: AtlasRendererProps & { decorated?: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);

  const layout = useMemo(() => {
    const [minX, minY, maxX, maxY] = geo.meta.bounds;
    const x = minX * SCALE - PAD;
    const y = -maxY * SCALE - PAD;
    const w = (maxX - minX) * SCALE + PAD * 2;
    const h = (maxY - minY) * SCALE + PAD * 2 + WALL + LIFT * 0.4;
    return { x, y, w, h };
  }, [geo]);

  const paths = useMemo(() => new Map(geo.states.map((s) => [s.key, stateToSvgPath(s, SCALE)])), [geo]);
  const peak = useMemo(() => maxCount(stats), [stats]);
  const detail = geo.states.length === 1;
  const active = detail ? null : focusKey ?? selectedKey;

  const colours = useMemo(() => {
    const out = new Map<string, { top: string; wall: string }>();
    for (const s of geo.states) {
      const zone = ZONE_BY_KEY.get(s.key);
      let top = zone ? ZONE_TOP[zone] : ZONE_TOP.NC;
      const t = intensityFor(stats.get(s.key), peak);
      if (t > 0) top = mixHex(top, PALETTE.listed, t * 0.7);
      if (selectedKey && s.key !== selectedKey) top = mixHex(top, PALETTE.stage, 0.42);
      out.set(s.key, { top, wall: mixHex(top, '#000000', 0.55) });
    }
    return out;
  }, [geo, stats, peak, selectedKey]);

  const project = useCallback(
    (key: string, capital = false) => {
      const svg = svgRef.current;
      const state = geo.byKey.get(key);
      if (!svg || !state) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0) return null;
      const scale = Math.min(rect.width / layout.w, rect.height / layout.h);
      const offX = (rect.width - layout.w * scale) / 2;
      const offY = (rect.height - layout.h * scale) / 2;
      const lifted = key === active ? LIFT : 0;
      const coords = STATE_CAPITALS[key];
      const [x, y] = capital && coords ? projectLonLat(geo.meta, coords[1], coords[0]) : state.anchor;
      return {
        x: offX + (x * SCALE - layout.x) * scale,
        y: offY + (-y * SCALE - layout.y - lifted) * scale,
      };
    },
    [geo, layout, active],
  );

  useEffect(() => {
    onProject?.(project);
  }, [onProject, project]);

  const keyFromEvent = (e: React.SyntheticEvent): string | null => {
    const el = (e.target as Element).closest?.('[data-key]');
    return el?.getAttribute('data-key') ?? null;
  };

  const small = useMemo(() => geo.states.filter((s) => s.area < SMALL_AREA), [geo]);

  const outlinePath = useMemo(() => {
    if (!decorated) return '';
    return nationalOutline(geo)
      .map((loop) => {
        const simple = simplifyLoop(loop, 0.0012);
        let d = '';
        for (let i = 0; i < simple.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${(simple[i] * SCALE).toFixed(1)} ${(-simple[i + 1] * SCALE).toFixed(1)}`;
        return `${d}Z`;
      })
      .join('');
  }, [geo, decorated]);

  const capitals = useMemo(
    () =>
      decorated
        ? geo.states.flatMap((s) => {
            const c = STATE_CAPITALS[s.key];
            if (!c) return [];
            const [x, y] = projectLonLat(geo.meta, c[1], c[0]);
            return [{ key: s.key, x: x * SCALE, y: -y * SCALE }];
          })
        : [],
    [geo, decorated],
  );

  return (
    <svg
      ref={svgRef}
      viewBox={`${layout.x} ${layout.y} ${layout.w} ${layout.h}`}
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full select-none overflow-visible"
      style={{ touchAction: 'manipulation' }}
      aria-hidden="true"
      focusable="false"
      onPointerMove={(e) => {
        if (detail || e.pointerType === 'touch') return;
        onHover(keyFromEvent(e));
      }}
      onPointerLeave={() => onHover(null)}
      onClick={(e) => {
        const key = keyFromEvent(e);
        onActivate(key, e);
      }}
    >
      <defs>
        {geo.states.map((s) => (
          <path key={s.key} id={`ng-${s.key}`} d={paths.get(s.key)} />
        ))}
        <linearGradient id="ng-relief" gradientUnits="userSpaceOnUse" x1="-250" y1="-410" x2="170" y2="410">
          <stop stopColor="#abffdd" stopOpacity="0.23" />
          <stop offset="0.55" stopColor="#48eec6" stopOpacity="0.03" />
          <stop offset="1" stopColor="#002322" stopOpacity="0.36" />
        </linearGradient>
        <filter id="ng-drop" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#02050f" floodOpacity="0.55" />
        </filter>
        {decorated && (
          <>
            <filter id="ng-glow" x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="6" />
            </filter>
            <radialGradient id="ng-light">
              <stop offset="0" stopColor="#fff8e8" />
              <stop offset="0.3" stopColor={PALETTE.cityLight} stopOpacity="0.9" />
              <stop offset="1" stopColor={PALETTE.cityLight} stopOpacity="0" />
            </radialGradient>
            <radialGradient id="ng-light-on">
              <stop offset="0" stopColor="#fff8e8" />
              <stop offset="0.3" stopColor={PALETTE.edge} stopOpacity="0.95" />
              <stop offset="1" stopColor={PALETTE.edge} stopOpacity="0" />
            </radialGradient>
          </>
        )}
      </defs>

      {/* A jade halo round the whole country, under everything else so only its outer half shows. */}
      {decorated && outlinePath && (
        <g pointerEvents="none">
          <path className="atlas-trace" d={outlinePath} pathLength="1" fill="none" stroke={PALETTE.borderHot} strokeWidth="5" />
          <path d={outlinePath} fill="none" stroke={PALETTE.border} strokeWidth={12} strokeOpacity={0.4} strokeLinejoin="round" filter="url(#ng-glow)" />
          <path d={outlinePath} fill="none" stroke={PALETTE.borderHot} strokeWidth={1.6} strokeOpacity={0.55} strokeLinejoin="round" />
        </g>
      )}

      {/* Ground shadow for the whole country, then each state's wall and top. */}
      <g filter="url(#ng-drop)" pointerEvents="none">
        {geo.states.map((s) => (
          <g key={s.key} fill={colours.get(s.key)?.wall}>
            {(detail ? [32, 26, 20, 14, 8, 2] : [WALL, WALL / 2]).map((depth) => (
              <use key={depth} href={`#ng-${s.key}`} transform={`translate(0 ${depth})`} />
            ))}
          </g>
        ))}
      </g>
      <g stroke={PALETTE.groove} strokeWidth={1.65} strokeLinejoin="round" style={{ vectorEffect: 'non-scaling-stroke' }}>
        {geo.states.map((s) => (
          <use key={`t-${s.key}`} href={`#ng-${s.key}`} data-key={s.key} fill={colours.get(s.key)?.top} className="cursor-pointer" />
        ))}
      </g>

      <g pointerEvents="none" fill="url(#ng-relief)">
        {geo.states.map((s) => <use key={s.key} href={`#ng-${s.key}`} />)}
      </g>

      {/* Generous tap targets for the smallest states (FCT, Lagos, Ekiti…). */}
      <g fill="transparent">
        {small.map((s) => (
          <circle key={s.key} data-key={s.key} cx={s.anchor[0] * SCALE} cy={-s.anchor[1] * SCALE} r={HIT_RADIUS} className="cursor-pointer" />
        ))}
      </g>

      {/* The raised state is drawn last so it overlaps its neighbours. A stack of copies gives it thickness. */}
      {active && paths.has(active) && (
        <g key={active} pointerEvents="none" className="atlas-rise">
          {[WALL, WALL * 0.2, -LIFT * 0.25, -LIFT * 0.5, -LIFT * 0.75].map((dy, i) => (
            <use key={i} href={`#ng-${active}`} fill={active === selectedKey ? PALETTE.selectedSide : mixHex(PALETTE.hoverTop, '#000000', 0.5)} transform={`translate(0 ${dy})`} />
          ))}
          <use
            href={`#ng-${active}`}
            fill={active === selectedKey ? PALETTE.selectedTop : PALETTE.hoverTop}
            stroke={PALETTE.groove}
            strokeWidth={1.2}
            strokeLinejoin="round"
            transform={`translate(0 ${-LIFT})`}
          />
        </g>
      )}

      {/* City lights at each state capital; the active state's rides up with it. */}
      {capitals.length > 0 && (
        <g pointerEvents="none">
          {capitals.map((c, i) => {
            const on = c.key === active;
            return (
              <circle
                key={c.key}
                cx={c.x}
                cy={c.y - (on ? LIFT : 0)}
                r={on ? 11 : c.key === 'fct' ? 8.5 : 7}
                fill={on ? 'url(#ng-light-on)' : 'url(#ng-light)'}
                opacity={selectedKey && c.key !== selectedKey ? 0.5 : 1}
                className={on ? undefined : 'atlas-twinkle'}
                style={on ? undefined : { animationDelay: `${((i * 0.61) % 3.4).toFixed(2)}s` }}
              />
            );
          })}
        </g>
      )}
    </svg>
  );
}

export const NigeriaMapSvg = memo(NigeriaMapSvgImpl);
