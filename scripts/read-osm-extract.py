"""Stream named features from Geofabrik's Nigeria PBF. Requires osmium 4.4."""
import json
import sys

import osmium as osm

path = sys.argv[1]
keys = ("shop", "amenity", "office", "craft", "tourism", "healthcare",
        "leisure", "industrial", "building")
with osm.io.Reader(path) as reader:
    print(json.dumps({"asOf": reader.header().get("osmosis_replication_timestamp")}))


def named(processor):
    return processor.with_filter(osm.filter.KeyFilter("name")).with_filter(
        osm.filter.KeyFilter(*keys))


def tags(obj):
    # These extra signals are used only while filtering, never stored in the snapshot.
    signals = ("name", "addr:country", "addr:street", "addr:housenumber", "addr:full",
               "highway", "junction", "route", "type", "access", "landuse", "building:use",
               "residential", "boundary", "disused", "abandoned", "demolished", "place", "natural")
    return {k: obj.tags[k] for k in (*keys, *signals) if k in obj.tags}


def emit(kind, osm_id, bounds, attributes):
    if bounds is None:
        return
    south, west, north, east = bounds
    print(json.dumps({"type": kind, "id": osm_id, "tags": attributes,
                      "lat": round((south + north) / 2, 7),
                      "lon": round((west + east) / 2, 7)}, ensure_ascii=False))


def merge(boxes):
    if not boxes or None in boxes:
        return None
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def point(location):
    if location.valid():
        return location.lat, location.lon, location.lat, location.lon
    return None


# Match Overpass "center" using the middle of the bounding box. Never
# invent a center when the extract lacks any part of a feature.
processor = osm.FileProcessor(path).with_locations("sparse_mem_array")
relations = {}
for obj in named(processor):
    if obj.is_node():
        emit("node", obj.id, point(obj.location), tags(obj))
    elif obj.is_way():
        emit("way", obj.id, merge([point(n.location) for n in obj.nodes]), tags(obj))
    elif obj.is_relation():
        relations[obj.id] = (tags(obj), [(m.type, m.ref) for m in obj.members])

# Only read ways referenced by named relations on the second pass.
locations = processor.node_location_storage


def node_box(ref):
    try:
        return point(locations.get(ref))
    except KeyError:
        return None


way_ids = {ref for _, members in relations.values() for kind, ref in members if kind == "w"}
ways = {}
for way in osm.FileProcessor(path, osm.osm.WAY).with_filter(osm.filter.IdFilter(way_ids)):
    ways[way.id] = merge([node_box(n.ref) for n in way.nodes])
for osm_id, (attributes, members) in relations.items():
    if all(kind in ("n", "w") for kind, _ in members):
        emit("relation", osm_id, merge([node_box(ref) if kind == "n" else ways.get(ref)
                                        for kind, ref in members]), attributes)

print(json.dumps({"complete": True}))
