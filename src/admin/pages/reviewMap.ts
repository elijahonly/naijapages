import type { ReviewListing } from '../api';

type Location = NonNullable<ReviewListing['coordinates']>;
export type Point = { x: number; y: number };
export type View = Point & { zoom: number };
export type Size = { width: number; height: number };
export const minZoom = 3;
export const maxZoom = 19;
export const tileSize = 256;
export const worldSize = (zoom: number) => tileSize * 2 ** zoom;

// Fractional Web Mercator world coordinates keep the same centre across zoom levels.
export function project({ latitude, longitude }: Location): Point {
  return {
    x: (longitude + 180) / 360,
    y: (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2,
  };
}

export function fitPins(a: Point, b: Point | null, size: Size): View {
  if (!b) return { ...a, zoom: 16 };
  // Reserve room for pin heads, pan controls and the attribution strip.
  const pixels = Math.min(
    Math.max(1, size.width - 144) / Math.abs(a.x - b.x),
    Math.max(1, size.height - 128) / Math.abs(a.y - b.y),
  );
  const zoom = Math.min(maxZoom, Math.max(minZoom, Math.floor(Math.log2(pixels / tileSize))));
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, zoom };
}

export function mapFrame(view: View, size: Size) {
  const scale = worldSize(view.zoom);
  const left = Math.round(view.x * scale - size.width / 2);
  const top = Math.round(view.y * scale - size.height / 2);
  const tiles = [];
  for (let x = Math.max(0, Math.floor(left / tileSize)); x * tileSize < Math.min(scale, left + size.width); x++) {
    for (let y = Math.max(0, Math.floor(top / tileSize)); y * tileSize < Math.min(scale, top + size.height); y++) {
      tiles.push({ path: [view.zoom, x, y].join('/'), left: x * tileSize - left, top: y * tileSize - top });
    }
  }
  const screen = (p: Point) => ({ x: p.x * scale - left, y: p.y * scale - top });
  // Scale at the centre of the view, rounded to a familiar 1, 2 or 5 unit interval.
  const metresPerPixel = 40075016.686 / scale / Math.cosh(Math.PI * (1 - 2 * view.y));
  const target = metresPerPixel * 76;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const metres = magnitude * (target >= magnitude * 5 ? 5 : target >= magnitude * 2 ? 2 : 1);
  const scaleBar = { width: metres / metresPerPixel, label: metres >= 1000 ? metres / 1000 + ' km' : metres + ' m' };
  return { tiles, screen, scaleBar };
}

// Move only the heads of close pins. Their tips always stay at the saved locations.
export function pinOffsets(a: Point | null, b: Point | null): [number, number] {
  if (!a || !b || Math.abs(a.x - b.x) >= 44 || Math.abs(a.y - b.y) >= 56) return [0, 0];
  const shift = (48 - Math.abs(a.x - b.x)) / 2;
  return a.x <= b.x ? [-shift, shift] : [shift, -shift];
}
