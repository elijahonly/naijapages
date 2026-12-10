import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { stateToSvgPath } from '../../data/geo/nigeriaGeo';
import { STATES_DATA } from '../../data/nigeriaData';
import { PALETTE, ZONE_TOP, intensityFor, maxCount, mixHex } from './atlasPalette';
import type { AtlasRendererProps } from './atlasTypes';

const SCALE = 1000; // 1 map unit (national width) = 1000 SVG units
const WALL = 7; // visible thickness of an unselected state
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
 */
function NigeriaMapSvgImpl({ geo, stats, selectedKey, focusKey, onSelect, onHover, onProject }: AtlasRendererProps) {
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
  const active = focusKey ?? selectedKey;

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
    (key: string) => {
      const svg = svgRef.current;
      const state = geo.byKey.get(key);
      if (!svg || !state) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0) return null;
      const scale = Math.min(rect.width / layout.w, rect.height / layout.h);
      const offX = (rect.width - layout.w * scale) / 2;
      const offY = (rect.height - layout.h * scale) / 2;
      const lifted = key === active ? LIFT : 0;
      return {
        x: offX + (state.anchor[0] * SCALE - layout.x) * scale,
        y: offY + (-state.anchor[1] * SCALE - layout.y - lifted) * scale,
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
        if (e.pointerType === 'touch') return;
        onHover(keyFromEvent(e));
      }}
      onPointerLeave={() => onHover(null)}
      onClick={(e) => {
        const key = keyFromEvent(e);
        onSelect(key && key === selectedKey ? null : key);
      }}
    >
      <defs>
        {geo.states.map((s) => (
          <path key={s.key} id={`ng-${s.key}`} d={paths.get(s.key)} />
        ))}
        <filter id="ng-drop" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="14" stdDeviation="14" floodColor="#02050f" floodOpacity="0.55" />
        </filter>
      </defs>

      {/* Ground shadow for the whole country, then each state's wall and top. */}
      <g filter="url(#ng-drop)">
        {geo.states.map((s) => (
          <use key={`w-${s.key}`} href={`#ng-${s.key}`} fill={colours.get(s.key)?.wall} transform={`translate(0 ${WALL})`} />
        ))}
      </g>
      <g stroke={PALETTE.groove} strokeWidth={1.3} strokeLinejoin="round" style={{ vectorEffect: 'non-scaling-stroke' }}>
        {geo.states.map((s) => (
          <use key={`t-${s.key}`} href={`#ng-${s.key}`} data-key={s.key} fill={colours.get(s.key)?.top} className="cursor-pointer" />
        ))}
      </g>

      {/* Generous tap targets for the smallest states (FCT, Lagos, Ekiti…). */}
      <g fill="transparent">
        {small.map((s) => (
          <circle key={s.key} data-key={s.key} cx={s.anchor[0] * SCALE} cy={-s.anchor[1] * SCALE} r={HIT_RADIUS} className="cursor-pointer" />
        ))}
      </g>

      {/* The raised state is drawn last so it overlaps its neighbours. A stack of copies gives it thickness. */}
      {active && paths.has(active) && (
        <g pointerEvents="none" className="atlas-rise">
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
    </svg>
  );
}

export const NigeriaMapSvg = memo(NigeriaMapSvgImpl);
