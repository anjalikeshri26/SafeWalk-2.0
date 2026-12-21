"""Pure logic for community safety reports (no Flask / database imports, so it is easy to test).

Reports are allegations made by users. Nothing here ever labels an incident as a confirmed crime: "verified" only
means a moderator or several different users judged the report plausible. Only VERIFIED, RECENT reports change street
scores, weighted by severity, recency and how it was verified."""
import math
import re
from datetime import datetime, timedelta, timezone

# category -> label, lighting delta, foot-activity delta (both <= 0), marker colour, marker glyph
CATEGORIES = {
    "poor_lighting":          dict(label="Poor street lighting",        dl=-.30, df=0,    color="#F5A623", glyph="💡"),
    "harassment":             dict(label="Harassment",                  dl=-.10, df=-.25, color="#E5484D", glyph="⚠"),
    "suspicious_activity":    dict(label="Suspicious activity",         dl=-.05, df=-.20, color="#9B6BDF", glyph="👁"),
    "unsafe_road":            dict(label="Unsafe or isolated road",     dl=-.10, df=-.25, color="#D9622B", glyph="🚧"),
    "broken_streetlight":     dict(label="Broken streetlight",          dl=-.35, df=0,    color="#E8B400", glyph="🔦"),
    "dangerous_gathering":    dict(label="Dangerous public gathering",  dl=-.05, df=-.25, color="#C2417A", glyph="👥"),
    "theft_robbery":          dict(label="Theft or robbery",            dl=-.10, df=-.30, color="#B3261E", glyph="🛡"),
    "accident_obstruction":   dict(label="Accident or road obstruction", dl=0,   df=-.15, color="#3E8EDE", glyph="🚗"),
    "unsafe_transport_stop":  dict(label="Unsafe public transport stop", dl=-.10, df=-.20, color="#2F9E8F", glyph="🚏"),
    "other":                  dict(label="Other",                       dl=-.05, df=-.10, color="#7A8499", glyph="•"),
}
SEVERITY = {"low": .6, "medium": 1.0, "high": 1.5}
VERIFICATION = {"moderator": 1.0, "community": .8}      # how much a verified report counts
STATUS_LABELS = {"pending": "Awaiting review", "verified": "Verified report", "rejected": "Not accepted", "withdrawn": "Withdrawn"}
DISCLAIMER = ("User-submitted report. “Verified” means it was reviewed as plausible, not that a crime or incident "
              "was confirmed. Safety scores are estimates, not guarantees.")
HALF_LIFE_DAYS = 45      # a report's weight halves every 45 days (same as the existing street votes)
MAX_AGE_DAYS = 180       # reports older than this no longer affect scores
RADIUS_M = 60            # a report affects street segments within 60 m, fading linearly with distance
MAX_PENALTY = .6         # cap on the combined effect of reports on one street segment
COMMUNITY_CONFIRMS = 3   # distinct other users needed to community-verify a pending report

GEO_FX = {}              # edge_key -> (lighting delta, foot delta); filled per area by reports_api.apply_to_area


def dist_m(lat1, lon1, lat2, lon2):
    p = math.pi / 180
    x = math.sin((lat2 - lat1) * p / 2) ** 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lon2 - lon1) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))


def seg_dist_m(plat, plon, alat, alon, blat, blon):
    """Distance in metres from a point to the segment a-b (local flat-earth approximation, fine for < 1 km)."""
    kx, ky = 111320 * math.cos(math.radians(plat)), 110540
    ax, ay, bx, by = (alon - plon) * kx, (alat - plat) * ky, (blon - plon) * kx, (blat - plat) * ky
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    t = 0 if l2 == 0 else max(0, min(1, -(ax * dx + ay * dy) / l2))
    return math.hypot(ax + t * dx, ay + t * dy)


def weight(severity, verified_by, age_days):
    """Influence of one verified report: severity x verification x recency. 0 when unverified or too old."""
    if verified_by not in VERIFICATION or severity not in SEVERITY or age_days > MAX_AGE_DAYS:
        return 0.0
    return SEVERITY[severity] * VERIFICATION[verified_by] * .5 ** (max(age_days, 0) / HALF_LIFE_DAYS)


class EdgeIndex:
    """Grid index of an area's street segments so each report only checks nearby segments."""
    CELL = .001  # ~111 m

    def __init__(self, nodes, edges):
        self.nodes, self.grid = nodes, {}
        for e in edges:
            (la, lo), (lb, ob) = nodes[str(e["a"])], nodes[str(e["b"])]
            for i in range(int(min(la, lb) / self.CELL) - 1, int(max(la, lb) / self.CELL) + 2):
                for j in range(int(min(lo, ob) / self.CELL) - 1, int(max(lo, ob) / self.CELL) + 2):
                    self.grid.setdefault((i, j), []).append(e)

    def near(self, lat, lon):
        return self.grid.get((int(lat / self.CELL), int(lon / self.CELL)), [])


def edge_effects(index, reports, now):
    """reports: dicts with lat, lon, category, severity, verified_by, occurred (aware or naive UTC datetime).
    Returns {edge_key: (lighting_delta, foot_delta)} with every delta in [-MAX_PENALTY, 0]."""
    fx = {}
    for r in reports:
        occurred = r["occurred"].replace(tzinfo=None) if r["occurred"].tzinfo else r["occurred"]
        w = weight(r["severity"], r["verified_by"], (now - occurred).total_seconds() / 86400)
        cat = CATEGORIES.get(r["category"])
        if w <= 0 or not cat:
            continue
        for e in index.near(r["lat"], r["lon"]):
            (la, lo), (lb, ob) = index.nodes[str(e["a"])], index.nodes[str(e["b"])]
            d = seg_dist_m(r["lat"], r["lon"], la, lo, lb, ob)
            if d > RADIUS_M:
                continue
            f = w * (1 - d / RADIUS_M)
            dl, df = fx.get(e["key"], (0.0, 0.0))
            fx[e["key"]] = (dl + cat["dl"] * f, df + cat["df"] * f)
    return {k: (max(-MAX_PENALTY, a), max(-MAX_PENALTY, b)) for k, (a, b) in fx.items()}


# ---------- input helpers ----------
def parse_when(s, now=None):
    """ISO-8601 -> naive UTC datetime. Not in the future (5 min grace), not older than 30 days. Returns (dt, error)."""
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    try:
        dt = datetime.fromisoformat(str(s).strip().replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None, "Enter a valid date and time."
    if dt.tzinfo:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    if dt > now + timedelta(minutes=5):
        return None, "The time of the incident can’t be in the future."
    if dt < now - timedelta(days=30):
        return None, "Reports can only be about the last 30 days."
    return dt, None


def looks_like_spam(text):
    t = re.sub(r"\s+", "", text.lower())
    if len(t) >= 15 and len(set(t)) < 6:
        return True                                   # "aaaaaaaaaaaaaaaa"
    return len(re.findall(r"https?://", text, re.I)) > 1  # link dumping


def clean_text(s, n):
    """Trim, normalise line breaks and cap length while keeping paragraphs."""
    if not isinstance(s, str):
        return ""
    s = "\n".join(line.strip() for line in re.sub(r"[ \t]+", " ", s.replace("\r", "")).split("\n")).strip()
    return re.sub(r"\n{3,}", "\n\n", s)[:n]


def valid_http_url(u):
    return isinstance(u, str) and len(u) <= 300 and re.fullmatch(r"https?://[^\s<>\"']+\.[^\s<>\"']+", u) is not None


def sanitize_jpeg(data):
    """Return the JPEG with EXIF/XMP/comments (which can contain GPS positions, device info) removed, or None if the bytes
    are not a well-formed JPEG. Only JPEG is accepted; the browser converts photos to JPEG before upload."""
    n = len(data)
    if n < 4 or data[:2] != b"\xff\xd8":
        return None
    out, i, saw_frame = bytearray(b"\xff\xd8"), 2, False
    while i < n:
        if data[i] != 0xFF:
            return None
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            return None
        m, i = data[i], i + 1
        if m == 0xD9:
            out += b"\xff\xd9"
            return bytes(out) if saw_frame else None
        if m == 0x01 or 0xD0 <= m <= 0xD7:
            out += bytes([0xFF, m]); continue
        if i + 2 > n:
            return None
        ln = int.from_bytes(data[i:i + 2], "big")
        if ln < 2 or i + ln > n:
            return None
        seg = data[i:i + ln]
        if m in (0xC0, 0xC1, 0xC2):
            saw_frame = True
            h, w = int.from_bytes(seg[3:5], "big"), int.from_bytes(seg[5:7], "big")
            if not (0 < h <= 10000 and 0 < w <= 10000):
                return None
        if m == 0xDA:                                  # start of scan: the rest is image data, keep it as is
            out += bytes([0xFF, m]) + data[i:]
            return bytes(out) if saw_frame else None
        drop = m == 0xE1 or 0xE3 <= m <= 0xEF or m == 0xFE   # keep JFIF (E0) and ICC colour profile (E2)
        if not drop:
            out += bytes([0xFF, m]) + seg
        i += ln
    return None
