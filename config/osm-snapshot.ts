import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import type { Plugin } from 'vite';

// Unpack at build time so each queue invocation only reads its current area.
// The Worker handles /api/* before static assets and has no public snapshot route.
export function osmSnapshotPlugin(): Plugin {
  return {
    name: 'naijapages-osm-snapshot',
    apply: 'build',
    generateBundle() {
      const archive = readFileSync('worker/osm/nigeria.json.br');
      const { cells, asOf } = JSON.parse(brotliDecompressSync(archive).toString('utf8'));
      if (!cells?.length || !Number.isFinite(Date.parse(asOf))) throw new Error('Incomplete OSM snapshot');
      cells.forEach((tile: object, cell: number) => {
        this.emitFile({ type: 'asset', fileName: 'api/osm-snapshot/' + cell + '.json',
          source: JSON.stringify({ schema: 1, asOf, ...tile }) });
      });
    },
  };
}
