import { useEffect, useMemo, useState } from 'react';
import { loadNigeriaGeo, stateToSvgPath, type NigeriaGeo } from '../../data/geo/nigeriaGeo';

/**
 * One state's real outline, drawn large and faint on a state page. Uses the same boundary data as the homepage map
 * (already cached if the visitor came from there). Purely decorative, so it is hidden from assistive technology.
 */
export function StateSilhouette({ stateKey, className }: { stateKey: string; className?: string }) {
  const [geo, setGeo] = useState<NigeriaGeo | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadNigeriaGeo()
      .then((g) => !cancelled && setGeo(g))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const shape = useMemo(() => {
    const state = geo?.byKey.get(stateKey);
    if (!state) return null;
    const scale = 1000;
    const [minX, minY, maxX, maxY] = state.bbox;
    const pad = 30;
    return {
      d: stateToSvgPath(state, scale),
      viewBox: `${minX * scale - pad} ${-maxY * scale - pad} ${(maxX - minX) * scale + pad * 2} ${(maxY - minY) * scale + pad * 2}`,
      anchor: [state.anchor[0] * scale, -state.anchor[1] * scale] as const,
    };
  }, [geo, stateKey]);

  if (!shape) return <div className={className} />;
  return (
    <svg viewBox={shape.viewBox} aria-hidden="true" focusable="false" className={className}>
      <path d={shape.d} fill="#26356f" fillOpacity="0.55" stroke="#dcab45" strokeOpacity="0.8" strokeWidth="2.2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={shape.anchor[0]} cy={shape.anchor[1]} r="6" fill="#dcab45" />
    </svg>
  );
}
