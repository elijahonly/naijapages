# Nigeria discovery backup

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The database in this directory is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). This licence covers the OSM extract, independently of the application's source code.

The source is [Geofabrik's Nigeria extract](https://download.geofabrik.de/africa/nigeria/). The bundled edition reflects OSM data through 16 December 2026 at 21:21:18 UTC. Live Overpass is tried on each hourly scan. Only outages, incomplete responses and resource limits activate this dated fallback. The fallback can miss recently added places, and a recorded business may have closed. It can only add candidates under the existing OSM source. Review records before publishing.

The Brotli-compressed JSON contains attribution, source, UTC cutoff and tiles in national scan order. Each row contains OSM element type, ID, latitude, longitude, name and the matched tag key and value. The generator keeps supported named features in Nigeria, omits contact fields and account metadata, and uses bounding-box centres for non-point features. Features with missing geometry or unsupported nested relations are omitted. The Worker identifies the edition in the job log and stored candidate data.

## Refreshing a snapshot

The archive is versioned with the application. Refresh it from a complete PBF when releasing updated data. Run from the repository root with the project's Node dependencies installed and Python 3 available.

```bash
set -euo pipefail
work=$(mktemp -d)
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install osmium==4.4.0
url=https://download.geofabrik.de/africa/nigeria/nigeria-latest.osm.pbf
curl -fsSL "$url" -o "$work/nigeria.osm.pbf"
curl -fsSL "$url.md5" -o "$work/checksum"
echo "$(cut -d ' ' -f1 "$work/checksum")  $work/nigeria.osm.pbf" | md5sum -c -
"$work/env/bin/python" scripts/read-osm-extract.py "$work/nigeria.osm.pbf" |
  node --import tsx scripts/build-osm-extract.ts
npm run cf:test
npm run build
```

Check the edition date and coverage before committing. Retain the attribution and update this document. The raw PBF and temporary environment stay outside the repository. The normal Vite build expands the archive into separate Worker assets. The discovery queue reads one area at a time.
