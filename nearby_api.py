"""Nearby emergency services (hospital, police, pharmacy, clinic, fire station) from OpenStreetMap via Overpass.
No account needed: emergency lookups are never gated. Only facts present in the map data are returned. Phone numbers and
addresses are shown when OSM has them and are NEVER invented; opening hours are not returned at all."""
import re
import time

from flask import Blueprint, jsonify, request

import reporting as R
import validators as v

bp = Blueprint("nearby", __name__, url_prefix="/api")

# kind -> OSM tag filters (both the classic amenity tag and the newer healthcare tag are used where they exist)
KINDS = {
    "hospital": ['["amenity"="hospital"]', '["healthcare"="hospital"]'],
    "clinic": ['["amenity"="clinic"]', '["healthcare"="clinic"]'],
    "pharmacy": ['["amenity"="pharmacy"]', '["healthcare"="pharmacy"]'],
    "police": ['["amenity"="police"]'],
    "fire": ['["amenity"="fire_station"]'],
}
GROUPS = {"emergency": ("hospital", "police", "fire")}          # one query for "emergency facilities"
LABEL = {"hospital": "Hospital", "clinic": "Clinic", "pharmacy": "Pharmacy", "police": "Police station", "fire": "Fire station"}
PHONE_OK = re.compile(r"^\+?[\d][\d\s\-().]{5,24}$")
CACHE_TTL, CACHE_MAX = 600, 300
_CACHE = {}

# set by app.py (avoids a circular import): overpass(query)->elements, area_by_id(id)->area|None, limited(kind, per_hour)->bool
overpass = None
area_by_id = None
limited = None


def configure(overpass_fn, area_fn, limit_fn):
    global overpass, area_by_id, limited
    overpass, area_by_id, limited = overpass_fn, area_fn, limit_fn


def kinds_for(t):
    return GROUPS.get(t) or ((t,) if t in KINDS else None)


def build_query(kinds, lat, lon, radius):
    parts = "".join(f"nwr(around:{int(radius)},{lat:.6f},{lon:.6f}){f};" for k in kinds for f in KINDS[k])
    return f"[out:json][timeout:25];({parts});out center tags 120;"


def _kind_of(tags):
    a, h = tags.get("amenity"), tags.get("healthcare")
    if a == "hospital" or h == "hospital": return "hospital"
    if a == "clinic" or h == "clinic": return "clinic"
    if a == "pharmacy" or h == "pharmacy": return "pharmacy"
    if a == "police": return "police"
    if a == "fire_station": return "fire"
    return None


def _phone(tags):
    raw = (tags.get("phone") or tags.get("contact:phone") or "").split(";")[0].strip()
    return raw if raw and PHONE_OK.match(raw) else None


def _address(tags):
    if tags.get("addr:full"): return v.clean(tags["addr:full"], 140)
    street = " ".join(x for x in (tags.get("addr:housenumber"), tags.get("addr:street")) if x)
    parts = [tags.get("addr:housename"), street, tags.get("addr:suburb"), tags.get("addr:city")]
    return v.clean(", ".join(p for p in parts if p), 140) or None


def parse_places(elements, lat, lon, wanted, limit=8):
    """Overpass elements -> distance-sorted result list (deduplicated)."""
    seen, out = set(), []
    for e in elements or []:
        tags = e.get("tags") or {}
        k = _kind_of(tags)
        if k not in wanted: continue
        la, lo = e.get("lat"), e.get("lon")
        if la is None and isinstance(e.get("center"), dict): la, lo = e["center"].get("lat"), e["center"].get("lon")
        if la is None or lo is None: continue
        name = v.clean(tags.get("name") or tags.get("name:en") or "", 80)
        key = (k, name.lower(), round(la, 4), round(lo, 4))
        if key in seen: continue
        seen.add(key)
        out.append(dict(id=f"{e.get('type', 'n')[0]}{e.get('id')}", kind=k, kind_label=LABEL[k], name=name or f"Unnamed {LABEL[k].lower()}", named=bool(name), lat=la, lon=lo,
                        distance_m=round(R.dist_m(lat, lon, la, lo)), address=_address(tags), phone=_phone(tags), has_emergency=(tags.get("emergency") == "yes") if k == "hospital" else None))
    out.sort(key=lambda r: r["distance_m"])
    return out[:limit]


def from_area(area, lat, lon, wanted, radius, limit=8):
    """Fallback when the live map service is unavailable: the amenities already stored with the loaded street area."""
    out = []
    for sp in (area or {}).get("spots", []):
        la, lo, amenity, name = sp[0], sp[1], sp[2], sp[3] if len(sp) > 3 else ""
        k = {"hospital": "hospital", "clinic": "clinic", "pharmacy": "pharmacy", "police": "police", "fire_station": "fire"}.get(amenity)
        d = R.dist_m(lat, lon, la, lo)
        if k in wanted and d <= radius:
            nm = v.clean(name or "", 80)
            out.append(dict(id=f"a{len(out)}", kind=k, kind_label=LABEL[k], name=nm or f"Unnamed {LABEL[k].lower()}", named=bool(nm), lat=la, lon=lo, distance_m=round(d), address=None, phone=None, has_emergency=None))
    out.sort(key=lambda r: r["distance_m"])
    return out[:limit]


@bp.get("/nearby")
def nearby():
    ll = v.latlon(request.args.get("lat"), request.args.get("lon"))
    if not ll: return jsonify(error="Provide your location (lat and lon)."), 400
    t = (request.args.get("type") or "hospital").lower()
    wanted = kinds_for(t)
    if not wanted: return jsonify(error="type must be one of: " + ", ".join(list(KINDS) + list(GROUPS))), 400
    try: radius = max(300, min(5000, int(float(request.args.get("radius", 2000)))))
    except ValueError: return jsonify(error="radius must be a number of metres."), 400
    try: limit = max(1, min(20, int(request.args.get("limit", 8))))
    except ValueError: limit = 8
    if limited and limited("nearby", 200): return jsonify(error="Too many lookups. Try again in a few minutes."), 429
    key = (round(ll[0], 3), round(ll[1], 3), t, radius)
    hit = _CACHE.get(key)
    if hit and time.time() - hit[0] < CACHE_TTL:
        res = [dict(r, distance_m=round(R.dist_m(ll[0], ll[1], r["lat"], r["lon"]))) for r in hit[1]]   # distances are re-measured from the exact position
        res.sort(key=lambda r: r["distance_m"])
        return jsonify(results=res[:limit], radius=radius, source="osm", cached=True)
    try:
        els = overpass(build_query(wanted, ll[0], ll[1], radius))
        res = parse_places(els, ll[0], ll[1], wanted, 40)
        if len(_CACHE) >= CACHE_MAX: _CACHE.pop(next(iter(_CACHE)))
        _CACHE[key] = (time.time(), res)
        return jsonify(results=res[:limit], radius=radius, source="osm", cached=False)
    except Exception as ex:
        area = area_by_id(request.args.get("aid")) if area_by_id and request.args.get("aid") else None
        if area is not None:
            return jsonify(results=from_area(area, ll[0], ll[1], wanted, radius, limit), radius=radius, source="area_cache",
                           note="Live map service unavailable. Showing places stored with your loaded map area; phone numbers are not available.")
        return jsonify(error="The map service is busy right now. If this is an emergency, call 112."), 503
