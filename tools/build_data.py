#!/usr/bin/env python3
"""Build data/ruzomberok-data.js from the raw Overture/OSM extracts, the
Terrarium elevation tiles and the imhd.sk timetable scrape.

Inputs  (raw/):  geo/*.parquet, tiles/14_x_y.png, timetables.json, lines_raw.json
Output (data/):  ruzomberok-data.js  ->  window.RK_DATA = {...}

Coordinates: local metric frame, origin LAT0/LON0, x = east, z = south
(three.js convention: north is -z). Stored as integer decimetres.
"""
import base64, json, math, os, re, sys, collections
import numpy as np
import pyarrow.parquet as pq
import shapely.wkb as W
from shapely.geometry import LineString, Polygon, MultiPolygon, Point
from shapely.ops import substring
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'raw')
OUT = os.path.join(ROOT, 'data', 'ruzomberok-data.js')

LAT0, LON0 = 49.0800, 19.2950
BBOX = (19.235, 49.020, 19.360, 49.115)  # lon0, lat0, lon1, lat1
M_LAT = 111132.954 - 559.822 * math.cos(2 * math.radians(LAT0)) + 1.175 * math.cos(4 * math.radians(LAT0))
M_LON = 111412.84 * math.cos(math.radians(LAT0)) - 93.5 * math.cos(3 * math.radians(LAT0))


def proj(lon, lat):
    return ((lon - LON0) * M_LON, -(lat - LAT0) * M_LAT)


def dm(v):
    return int(round(v * 10))


def flat(coords):
    out = []
    for lon, lat in coords:
        x, z = proj(lon, lat)
        out += [dm(x), dm(z)]
    return out


def rdp_xy(pts, eps):
    """Ramer-Douglas-Peucker on a list of (x,z) tuples (metres)."""
    if len(pts) < 3:
        return pts
    a, b = np.array(pts[0]), np.array(pts[-1])
    ab = b - a
    L = np.hypot(*ab)
    best, idx = 0.0, 0
    for i in range(1, len(pts) - 1):
        p = np.array(pts[i])
        d = abs(ab[0] * (a[1] - p[1]) - ab[1] * (a[0] - p[0])) / L if L > 1e-9 else np.hypot(*(p - a))
        if d > best:
            best, idx = d, i
    if best > eps:
        return rdp_xy(pts[:idx + 1], eps)[:-1] + rdp_xy(pts[idx:], eps)
    return [pts[0], pts[-1]]


# --------------------------------------------------------------------------- terrain
def build_terrain(cell=20.0):
    z = 14
    n = 2 ** z

    def tile_xy(lon, lat):
        r = math.radians(lat)
        return (lon + 180) / 360 * n, (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n

    cache = {}

    def tile(tx, ty):
        k = (tx, ty)
        if k not in cache:
            im = np.asarray(Image.open(os.path.join(RAW, 'tiles', f'{z}_{tx}_{ty}.png')).convert('RGB')).astype(np.float64)
            cache[k] = im[:, :, 0] * 256 + im[:, :, 1] + im[:, :, 2] / 256 - 32768
        return cache[k]

    def elev(lon, lat):
        fx, fy = tile_xy(lon, lat)
        px, py = fx * 256 - 0.5, fy * 256 - 0.5
        x0, y0 = math.floor(px), math.floor(py)
        tx_, ty_ = px - x0, py - y0
        def s(ix, iy):
            return tile(ix // 256, iy // 256)[iy % 256, ix % 256]
        return (s(x0, y0) * (1 - tx_) * (1 - ty_) + s(x0 + 1, y0) * tx_ * (1 - ty_)
                + s(x0, y0 + 1) * (1 - tx_) * ty_ + s(x0 + 1, y0 + 1) * tx_ * ty_)

    x0, z1 = proj(BBOX[0], BBOX[1])
    x1, z0 = proj(BBOX[2], BBOX[3])
    w = int((x1 - x0) / cell) + 1
    h = int((z1 - z0) / cell) + 1
    H = np.zeros((h, w))
    for j in range(h):
        zz = z0 + j * cell
        lat = LAT0 - zz / M_LAT
        for i in range(w):
            xx = x0 + i * cell
            lon = LON0 + xx / M_LON
            H[j, i] = elev(lon, lat)
    hmin = math.floor(H.min())
    q = np.clip(np.round((H - hmin) * 10), 0, 65535).astype('<u2')
    print('terrain', w, h, 'min', hmin, 'max', H.max())
    return {'w': w, 'h': h, 'x0': round(x0, 2), 'z0': round(z0, 2), 'cell': cell, 'base': hmin,
            'data': base64.b64encode(q.tobytes()).decode('ascii')}, elev


# --------------------------------------------------------------------------- roads
DRIVE = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'living_street',
         'unclassified', 'service', 'unknown'}
PATHS = {'footway', 'path', 'cycleway', 'steps', 'pedestrian', 'track', 'bridleway'}
DEF_SPEED = {'motorway': 130, 'trunk': 90, 'primary': 50, 'secondary': 50, 'tertiary': 50,
             'residential': 40, 'living_street': 20, 'unclassified': 40, 'service': 20, 'unknown': 30}


def flag_ranges(rules, flag):
    out = []
    for r in rules or []:
        if flag in (r['values'] or []):
            out.append(list(r['between']) if r['between'] else [0.0, 1.0])
    return out


def oneway_of(seg):
    ow = 0
    for a in seg['access_restrictions'] or []:
        w = a['when'] or {}
        if a['access_type'] == 'denied' and w.get('heading') and not w.get('mode') and not w.get('using') and not w.get('recognized'):
            ow = 1 if w['heading'] == 'backward' else -1
    return ow


def bus_allowed(seg):
    for a in seg['access_restrictions'] or []:
        w = a['when'] or {}
        if a['access_type'] == 'allowed' and 'bus' in (w.get('mode') or []):
            return True
    return False


def build_roads():
    segs = pq.read_table(os.path.join(RAW, 'geo', 'segment.parquet')).to_pylist()
    nodes, node_ix = [], {}
    edges, paths, rails = [], [], []

    def node(cid, x, z):
        if cid not in node_ix:
            node_ix[cid] = len(nodes)
            nodes.append([dm(x), dm(z)])
        return node_ix[cid]

    for s in segs:
        g = W.loads(s['geometry'])
        if g.geom_type != 'LineString':
            continue
        name = (s['names'] or {}).get('primary') or ''
        cls = s['class'] or 'unknown'
        xy = [proj(lon, lat) for lon, lat in g.coords]
        line = LineString(xy)
        if s['subtype'] == 'rail':
            if cls in ('standard_gauge', 'narrow_gauge', 'unknown'):
                rails.append({'p': [v for p in xy for v in (dm(p[0]), dm(p[1]))],
                              'b': [[round(a, 4), round(b, 4)] for a, b in flag_ranges(s['rail_flags'], 'is_bridge')],
                              't': [[round(a, 4), round(b, 4)] for a, b in flag_ranges(s['rail_flags'], 'is_tunnel')]})
            continue
        if s['subtype'] != 'road':
            continue
        if cls in PATHS or cls not in DRIVE:
            pts = rdp_xy(xy, 0.5)
            paths.append({'c': cls, 'p': [v for p in pts for v in (dm(p[0]), dm(p[1]))],
                          'b': 1 if flag_ranges(s['road_flags'], 'is_bridge') else 0})
            continue
        if any(f for f in flag_ranges(s['road_flags'], 'is_under_construction')):
            continue
        speed = DEF_SPEED.get(cls, 30)
        for sl in s['speed_limits'] or []:
            if sl['max_speed'] and not sl['when'] and not sl['between']:
                speed = sl['max_speed']['value']
        width = None
        for wr in s['width_rules'] or []:
            if not wr['between']:
                width = wr['value']
        bridges = flag_ranges(s['road_flags'], 'is_bridge')
        tunnels = flag_ranges(s['road_flags'], 'is_tunnel')
        ow = oneway_of(s)
        conns = sorted(s['connectors'] or [], key=lambda c: c['at'])
        if len(conns) < 2:
            continue
        L = line.length
        for a, b in zip(conns, conns[1:]):
            fa, fb = a['at'], b['at']
            if fb - fa <= 1e-6:
                continue
            piece = substring(line, fa * L, fb * L)
            if piece.geom_type != 'LineString' or piece.length < 0.3:
                continue
            pts = rdp_xy(list(piece.coords), 0.15)
            def rel(rs):
                out = []
                for r0, r1 in rs:
                    lo, hi = max(r0, fa), min(r1, fb)
                    if hi > lo:
                        out.append([round((lo - fa) / (fb - fa), 4), round((hi - fa) / (fb - fa), 4)])
                return out
            n0 = node(a['connector_id'], *pts[0])
            n1 = node(b['connector_id'], *pts[-1])
            e = {'a': n0, 'z': n1, 'c': cls, 'n': name, 's': speed, 'o': ow,
                 'p': [v for p in pts for v in (dm(p[0]), dm(p[1]))]}
            if width:
                e['w'] = round(width, 1)
            rb, rt = rel(bridges), rel(tunnels)
            if rb:
                e['b'] = rb
            if rt:
                e['t'] = rt
            if bus_allowed(s):
                e['bus'] = 1
            edges.append(e)
    print('roads: nodes', len(nodes), 'edges', len(edges), 'paths', len(paths), 'rails', len(rails))
    return nodes, edges, paths, rails


# --------------------------------------------------------------------------- buildings
def building_height(b, area, rid):
    if b['height']:
        return float(b['height'])
    if b['num_floors']:
        return float(b['num_floors']) * 3.0 + 0.8
    cls = b['class'] or ''
    r = (int(rid.replace('-', '')[:8], 16) % 1000) / 1000.0
    if cls in ('garage', 'garages', 'shed', 'carport', 'roof', 'shelter', 'kiosk'):
        return 2.6 + r * 0.6
    if cls in ('apartments',):
        return 15.0 + r * 9.0 if area > 300 else 10.0 + r * 4.0
    if cls in ('industrial', 'warehouse', 'manufacture'):
        return 8.0 + r * 8.0
    if cls in ('commercial', 'retail', 'supermarket'):
        return 6.0 + r * 4.0
    if cls in ('church', 'cathedral', 'chapel'):
        return 14.0 + r * 6.0
    if cls in ('school', 'university', 'hospital', 'office', 'public', 'civic', 'government'):
        return 11.0 + r * 6.0
    if cls in ('barn', 'farm_auxiliary', 'cabin', 'bungalow'):
        return 4.0 + r * 1.5
    # Unknown class: infer from footprint area (Ružomberok: houses ~80-200 m2,
    # panel blocks 300-1500 m2 with 5-8 floors, industrial halls > 2000 m2).
    if area < 35:
        return 2.7 + r * 0.6
    if area < 220:
        return 6.5 + r * 3.0
    if area < 380:
        return 9.0 + r * 5.0
    if area < 2500:
        return 14.0 + r * 9.0
    return 9.0 + r * 6.0


def roof_kind(b, area, h):
    rs = b['roof_shape']
    if rs:
        return {'gabled': 1, 'hipped': 2, 'pyramidal': 2, 'flat': 0}.get(rs, 0)
    return 1 if (35 <= area < 260 and h < 11) else 0


def build_buildings():
    t = pq.read_table(os.path.join(RAW, 'geo', 'building.parquet'),
                      columns=['id', 'geometry', 'height', 'num_floors', 'class', 'roof_shape', 'names', 'min_height', 'is_underground'])
    out = []
    for b in t.to_pylist():
        if b['is_underground']:
            continue
        g = W.loads(b['geometry'])
        polys = list(g.geoms) if isinstance(g, MultiPolygon) else [g]
        for p in polys:
            if not isinstance(p, Polygon):
                continue
            xy = [proj(lon, lat) for lon, lat in p.exterior.coords]
            pp = Polygon(xy)
            area = pp.area
            if area < 6:
                continue
            ring = rdp_xy(xy[:-1] + [xy[0]], 0.25)[:-1]
            if len(ring) < 3:
                continue
            if Polygon(ring).exterior.is_ccw:  # store clockwise in x/z (=> CCW seen from +y)
                ring = ring[::-1]
            h = building_height(b, area, b['id'])
            item = {'h': round(h, 1), 'r': roof_kind(b, area, h), 'p': [v for q in ring for v in (dm(q[0]), dm(q[1]))]}
            c = b['class']
            if c:
                item['c'] = c
            nm = (b['names'] or {}).get('primary')
            if nm:
                item['n'] = nm
            out.append(item)
    print('buildings', len(out))
    return out


# --------------------------------------------------------------------------- water / landuse
def polys_of(g):
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    return []


def build_areas():
    water_lines, water_polys, areas = [], [], []
    for w in pq.read_table(os.path.join(RAW, 'geo', 'water.parquet')).to_pylist():
        g = W.loads(w['geometry'])
        if g.geom_type == 'LineString' and w['class'] in ('river', 'stream', 'canal', 'drain', 'ditch'):
            xy = rdp_xy([proj(*c) for c in g.coords], 1.0)
            water_lines.append({'c': w['class'], 'p': [v for p in xy for v in (dm(p[0]), dm(p[1]))]})
        for p in polys_of(g):
            xy = rdp_xy([proj(*c) for c in p.exterior.coords], 0.8)
            if len(xy) >= 4 and Polygon(xy).area > 30:
                water_polys.append({'c': w['class'] or 'water', 'p': [v for q in xy for v in (dm(q[0]), dm(q[1]))]})
    LU = {'meadow': 'grass', 'grass': 'grass', 'park': 'park', 'pitch': 'pitch', 'garden': 'park', 'allotments': 'farm',
          'farmland': 'farm', 'farmyard': 'farm', 'industrial': 'industrial', 'residential': 'residential',
          'cemetery': 'cemetery', 'playground': 'park', 'school': 'civic', 'university': 'civic', 'kindergarten': 'civic',
          'logging': 'forest', 'quarry': 'quarry', 'brownfield': 'industrial', 'greenfield': 'grass', 'downhill': 'grass',
          'recreation_ground': 'park', 'track': 'pitch', 'forest': 'forest', 'wood': 'forest', 'parking': 'paved',
          'commercial': 'industrial', 'retail': 'industrial', 'railway': 'industrial', 'hospital': 'civic'}
    for r in pq.read_table(os.path.join(RAW, 'geo', 'land_use.parquet')).to_pylist():
        k = LU.get(r['class'])
        if not k:
            continue
        for p in polys_of(W.loads(r['geometry'])):
            xy = rdp_xy([proj(*c) for c in p.exterior.coords], 1.5)
            if len(xy) >= 4:
                areas.append({'c': k, 'p': [v for q in xy for v in (dm(q[0]), dm(q[1]))]})
    LC = {'forest': 'forest', 'shrub': 'shrub', 'crop': 'farm', 'urban': 'urban', 'barren': 'rock'}
    for r in pq.read_table(os.path.join(RAW, 'geo', 'land_cover.parquet')).to_pylist():
        k = LC.get(r['subtype'])
        if not k:
            continue
        for p in polys_of(W.loads(r['geometry'])):
            xy = rdp_xy([proj(*c) for c in p.exterior.coords], 4.0)
            if len(xy) >= 4:
                areas.insert(0, {'c': k, 'p': [v for q in xy for v in (dm(q[0]), dm(q[1]))], 'lc': 1})
    print('water lines', len(water_lines), 'water polys', len(water_polys), 'areas', len(areas))
    return water_lines, water_polys, areas


# --------------------------------------------------------------------------- infrastructure + stops
def build_infra():
    d = pq.read_table(os.path.join(RAW, 'geo', 'infrastructure.parquet')).to_pylist()
    stops, signals, crossings, lamps, benches = [], [], [], [], []
    for r in d:
        g = W.loads(r['geometry'])
        c = g.centroid
        x, z = proj(c.x, c.y)
        tags = dict(r['source_tags'] or [])
        cls = r['class']
        if cls in ('bus_stop', 'platform') and (r['names'] or {}).get('primary'):
            stops.append({'n': r['names']['primary'].strip(), 'x': round(x, 1), 'z': round(z, 1),
                          'lat': round(c.y, 6), 'lon': round(c.x, 6),
                          'sh': 1 if tags.get('shelter') == 'yes' else 0, 'osm': 1})
        elif cls == 'traffic_signals':
            signals.append([dm(x), dm(z)])
        elif cls == 'crossing':
            crossings.append([dm(x), dm(z)])
        elif cls == 'street_lamp':
            lamps.append([dm(x), dm(z)])
        elif cls == 'bench':
            benches.append([dm(x), dm(z)])
    return stops, signals, crossings, lamps, benches


# Names used by imhd.sk that differ from the OSM stop names.
NAME_ALIAS = {
    'Námestie A. Hlinku': 'Nám. A. Hlinku',
    'Sládkovičova, ZŠ': 'Sládkovičova',
    'Černová, štadión': 'Černová,štadión',
    'Do Uhliska': 'Do uhliska',
    'Železničná stanica': 'Železničná stanica',
}


def build_lines(stop_points, edges_unused=None):
    raw = json.load(open(os.path.join(RAW, 'lines_raw.json'), encoding='utf8'))
    tts = json.load(open(os.path.join(RAW, 'timetables.json'), encoding='utf8'))
    by_name = collections.defaultdict(list)
    for s in stop_points:
        by_name[s['n']].append(s)
    lines = []
    LINE_NO = {'401': '1', '402': '2', '403': '3', '404': '4', '406': '6', '407': '7'}
    COLORS = {'1': '#e2231a', '2': '#0072bc', '3': '#00a651', '4': '#f7941d', '6': '#92278f', '7': '#00aeef'}
    missing = set()
    for lid, dirs in raw.items():
        ldirs = []
        for smer, seq in dirs.items():
            seq = [n for n, _ in seq]
            # imhd.sk repeats the list twice (desktop + mobile layouts)
            half = len(seq) // 2
            if half and seq[:half] == seq[half:]:
                seq = seq[:half]
            tt = tts[lid][smer]
            # The first stop on the stop page is the one we fetched (offset 0).
            prof = tt['profile']
            n = len(seq)
            offsets = [0] + [None] * (n - 1)
            k = 0
            for i in range(1, n):
                while k < len(prof) and prof[k][0] != seq[i]:
                    k += 1
                if k < len(prof):
                    offsets[i] = prof[k][1]
                    k += 1
            # fill gaps by linear interpolation; enforce monotonic
            last = 0
            for i in range(n):
                if offsets[i] is None or offsets[i] < last:
                    j = i + 1
                    while j < n and (offsets[j] is None or offsets[j] < last):
                        j += 1
                    nxt = offsets[j] if j < n else last + (n - i)
                    offsets[i] = round(last + (nxt - last) / (j - i + 1), 1)
                last = offsets[i]
            names = [NAME_ALIAS.get(x, x) for x in seq]
            for x in names:
                if x not in by_name:
                    missing.add(x)
            ldirs.append({'name': smer.replace('-', ' '), 'stops': names, 'min': offsets,
                          'deps': [d[0] for d in tt['deps']], 'notes': [d[1] for d in tt['deps']],
                          'daytype': tt['daytype']})
        no = LINE_NO[lid]
        lines.append({'id': no, 'imhd': int(lid), 'color': COLORS[no], 'dirs': ldirs})
    return lines, missing


def main():
    terrain, elev = build_terrain()
    nodes, edges, paths, rails = build_roads()
    buildings = build_buildings()
    wl, wp, areas = build_areas()
    stops, signals, crossings, lamps, benches = build_infra()
    # Estimated position for the only MHD stop not mapped in OSM ("Detský domov 2"
    # is the second platform of the Kalvária loop, ~120 m south-west of "Detský domov").
    dd = [s for s in stops if s['n'] == 'Detský domov']
    if dd:
        stops.append({'n': 'Detský domov 2', 'x': round(dd[0]['x'] - 90, 1), 'z': round(dd[0]['z'] + 80, 1),
                      'lat': None, 'lon': None, 'sh': 0, 'osm': 0})
    lines, missing = build_lines(stops)
    print('stops', len(stops), 'lines', len(lines), 'missing names', missing)
    data = {
        'meta': {'lat0': LAT0, 'lon0': LON0, 'mLat': M_LAT, 'mLon': M_LON, 'bbox': BBOX,
                 'attribution': '© OpenStreetMap contributors (ODbL) via Overture Maps Foundation; elevation: Mapzen Terrarium / AWS Open Data (EU-DEM, SRTM); MHD data: imhd.sk',
                 'timetableValidFrom': '13.12.2026'},
        'terrain': terrain,
        'nodes': nodes, 'edges': edges, 'paths': paths, 'rails': rails,
        'buildings': buildings,
        'water': {'lines': wl, 'polys': wp}, 'areas': areas,
        'stops': stops, 'signals': signals, 'crossings': crossings, 'lamps': lamps, 'benches': benches,
        'lines': lines,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf8') as f:
        f.write('/* Generated by tools/build_data.py – do not edit by hand. */\n')
        f.write('window.RK_DATA=')
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KiB')


if __name__ == '__main__':
    main()
