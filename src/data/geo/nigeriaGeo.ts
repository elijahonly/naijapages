import type { FlatRing, GeoState, NigeriaGeo, NigeriaGeoFile, NigeriaGeoMeta } from './types';

export type { FlatRing, GeoState, NigeriaGeo } from './types';

/** Decodes the compact, delta-encoded dataset into flat Float32 rings in map units. */
export function decodeNigeriaGeo(file: NigeriaGeoFile): NigeriaGeo {
  const { precision } = file.meta;

  const states: GeoState[] = file.states.map((s) => ({
    key: s.key,
    code: s.code,
    name: s.name,
    anchor: s.anchor,
    centroid: s.centroid,
    bbox: s.bbox,
    area: s.area,
    polygons: s.polygons.map((rings) =>
      rings.map((flat) => {
        const out = new Float32Array(flat.length);
        let x = 0;
        let y = 0;
        for (let i = 0; i < flat.length; i += 2) {
          x += flat[i];
          y += flat[i + 1];
          out[i] = x * precision;
          out[i + 1] = y * precision;
        }
        return out;
      }),
    ),
  }));

  return { meta: file.meta, states, byKey: new Map(states.map((s) => [s.key, s])) };
}

let pending: Promise<NigeriaGeo> | null = null;

/**
 * Loads the boundary data on demand. The JSON becomes its own chunk, so visitors who never
 * reach the map never download it. Concurrent callers share one request; a failed load can be retried.
 */
export function loadNigeriaGeo(): Promise<NigeriaGeo> {
  if (!pending) {
    pending = import('./nigeriaStates.json')
      .then((mod) => decodeNigeriaGeo((mod.default ?? mod) as unknown as NigeriaGeoFile))
      .catch((err) => {
        pending = null;
        throw err;
      });
  }
  return pending;
}

/** Projects a WGS84 longitude/latitude (degrees) into map space (national width = 1, north = +y). */
export function projectLonLat(meta: NigeriaGeoMeta, lon: number, lat: number): [number, number] {
  const x = (lon * Math.PI) / 180;
  const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [(x - meta.mercatorCenter[0]) / meta.mercatorWidth, (y - meta.mercatorCenter[1]) / meta.mercatorWidth];
}

/** SVG path data (`M…L…Z`) for one state, with y flipped so north is up. Units are `scale` per map unit. */
export function stateToSvgPath(state: GeoState, scale: number, originX = 0, originY = 0): string {
  const parts: string[] = [];
  for (const rings of state.polygons) {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = (ring[i] * scale + originX).toFixed(2);
        const y = (-ring[i + 1] * scale + originY).toFixed(2);
        parts.push(i === 0 ? `M${x} ${y}` : `L${x} ${y}`);
      }
      parts.push('Z');
    }
  }
  return parts.join('');
}
