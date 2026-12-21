"""SafeWalk Live: real streets from OpenStreetMap, scored by lighting, activity and open businesses.
Run:  pip install flask requests  &&  python app.py   ->  http://127.0.0.1:5000
Data: (c) OpenStreetMap contributors (ODbL). Geocoding: Nominatim. Areas are cached in ./cache so repeat loads are instant.
Scores are ESTIMATES from map tags and crowd reports, not a guarantee of safety.
"""
import hashlib, heapq, json, math, os, time, uuid
from collections import defaultdict
import requests
import re, threading
import click
from datetime import timedelta
from urllib.parse import urlparse
from flask import Flask, jsonify, request, send_from_directory, session
try:
    from dotenv import load_dotenv; load_dotenv()  # reads .env if python-dotenv is installed
except ImportError:
    pass

app = Flask(__name__, static_folder="static")
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "cache")
os.makedirs(CACHE, exist_ok=True)


# ---------------- Accounts, database, sessions (Phase 2) ----------------
os.makedirs(os.path.join(HERE, "instance"), exist_ok=True)


def _secret_key():
    """SECRET_KEY from the environment; otherwise a random key saved in ./instance so logins survive restarts in dev."""
    if os.environ.get("SECRET_KEY"): return os.environ["SECRET_KEY"]
    path = os.path.join(HERE, "instance", "secret.key")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        with open(path, "w") as fh: fh.write(uuid.uuid4().hex + uuid.uuid4().hex)
    return open(path).read().strip()


app.config.update(
    SECRET_KEY=_secret_key(),
    SQLALCHEMY_DATABASE_URI=os.environ.get("DATABASE_URL") or "sqlite:///" + os.path.join(HERE, "instance", "safewalk.db").replace("\\", "/"),
    SQLALCHEMY_TRACK_MODIFICATIONS=False,
    SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_SECURE=os.environ.get("SW_HTTPS") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(days=30),  # applies to "Remember me" sessions only
    MAX_CONTENT_LENGTH=12 * 1024 * 1024,
)
from extensions import db, migrate  # noqa: E402
db.init_app(app)
migrate.init_app(app, db)
import models  # noqa: E402,F401  (registers tables with SQLAlchemy)
from auth import bp as auth_bp, current_user  # noqa: E402
from account_api import bp as account_bp  # noqa: E402
from reports_api import bp as reports_bp, apply_to_area  # noqa: E402
from reporting import GEO_FX  # noqa: E402
from journeys_api import bp as journeys_bp  # noqa: E402
from sounds_api import bp as sounds_bp  # noqa: E402
import nearby_api  # noqa: E402
import assistant_api  # noqa: E402
app.register_blueprint(auth_bp)
app.register_blueprint(account_bp)
app.register_blueprint(reports_bp)
app.register_blueprint(journeys_bp)
app.register_blueprint(sounds_bp)
app.register_blueprint(nearby_api.bp)
app.register_blueprint(assistant_api.bp)


@app.cli.command("make-moderator")
@click.argument("email")
@click.option("--remove", is_flag=True, help="Remove moderator rights instead.")
def make_moderator(email, remove):
    """Give (or remove) report-moderation rights:  flask make-moderator you@example.com"""
    u = models.User.query.filter(db.func.lower(models.User.email) == email.strip().lower()).first()
    if not u: raise click.ClickException("No user with that email. Register first.")
    u.is_moderator = not remove
    db.session.commit()
    click.echo(f"{u.email} is {'no longer' if remove else 'now'} a moderator.")


@app.before_request
def _same_origin_posts():
    """Reject cross-site state-changing API calls (the session cookie is also SameSite=Lax)."""
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.path.startswith("/api/"):
        o = request.headers.get("Origin")
        if o and urlparse(o).netloc != request.host: return jsonify(error="Cross-site request blocked."), 403


@app.errorhandler(404)
def _nf(e):
    return (jsonify(error="Not found."), 404) if request.path.startswith("/api/") else e


@app.errorhandler(405)
def _na(e):
    return jsonify(error="Method not allowed."), 405


@app.get("/login")
def login_page(): return send_from_directory("static", "login.html")


@app.get("/sw.js")
def service_worker():
    """Served from the site root so the service worker controls every page."""
    r = send_from_directory("static", "sw.js"); r.headers["Service-Worker-Allowed"] = "/"; r.headers["Cache-Control"] = "no-cache"; r.mimetype = "application/javascript"
    return r


@app.get("/register")
def register_page(): return send_from_directory("static", "register.html")


@app.get("/account")
def account_page(): return send_from_directory("static", "account.html")
UA = {"User-Agent": "SafeWalk-demo/1.0 (set your contact email here)"}
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
RADIUS_M, MAX_RADIUS = 1200, 2500
# highway class -> (default lighting, default foot activity) used only when OSM has no better tag
CLASS = {"trunk": (.8, .7), "primary": (.8, .8), "secondary": (.75, .75), "tertiary": (.65, .65), "unclassified": (.5, .45),
         "residential": (.5, .5), "living_street": (.6, .6), "pedestrian": (.8, .9), "footway": (.4, .4), "path": (.2, .25), "service": (.3, .25)}
SPOT_TYPES = {"pharmacy", "hospital", "police", "fuel", "clinic"}
SHARES = {}
AREAS = {}
REPORTS = os.path.join(HERE, "reports2.json")  # legacy anonymous street votes (kept working)
REPS = json.load(open(REPORTS)) if os.path.exists(REPORTS) else {}  # {edge_key: [{t: type, ts: time, v: anonymous voter}]}
DELTA = {"dark": (-.35, 0), "unsafe": (-.15, -.25), "safe": (.2, .15)}
HALF_LIFE_DAYS = 45  # old reports fade: weight halves every 45 days


def rep_effect(key):
    """Recent reports count more; one voter = one vote per street; a lone report has 35% strength,
    full strength once 3 different people agree."""
    reps = REPS.get(key)
    gl, gf = GEO_FX.get(key, (0, 0))  # verified detailed reports near this street (see reporting.py)
    if not reps: return gl, gf
    now, l, f = time.time(), 0.0, 0.0
    for r in reps:
        w = .5 ** ((now - r["ts"]) / 86400 / HALF_LIFE_DAYS)
        l += DELTA[r["t"]][0] * w; f += DELTA[r["t"]][1] * w
    k = .35 + .65 * min(1, len({r["v"] for r in reps}) / 3)
    return max(-.8, min(.5, l * k + gl)), max(-.8, min(.5, f * k + gf))


def hav(a, b, c, d):
    p = math.pi / 180
    x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))


def geocode(q):
    r = requests.get("https://nominatim.openstreetmap.org/search", params=dict(q=q, format="json", limit=1), headers=UA, timeout=15).json()
    if not r: raise ValueError("Place not found. Try a more specific name.")
    return float(r[0]["lat"]), float(r[0]["lon"])


def overpass(q):
    err = None
    for url in OVERPASS:
        try:
            return requests.post(url, data={"data": q}, headers=UA, timeout=60).json()["elements"]
        except Exception as ex:
            err = ex
    raise RuntimeError(f"Map data service is busy. Try again in a minute. ({err})")


class Grid:
    def __init__(self, cell): self.c, self.g = cell, defaultdict(int)
    def add(self, lat, lon): self.g[(int(lat / self.c), int(lon / self.c))] += 1
    def near(self, lat, lon):
        i, j = int(lat / self.c), int(lon / self.c)
        return sum(self.g.get((i + a, j + b), 0) for a in (-1, 0, 1) for b in (-1, 0, 1))


def build(q, lat=None, lon=None, r=RADIUS_M):
    if lat is None: lat, lon = geocode(q)
    dl, dn = r / 111320, r / (111320 * math.cos(math.radians(lat)))
    bb = f"{lat - dl},{lon - dn},{lat + dl},{lon + dn}"
    els = overpass(f"""[out:json][timeout:50];(
      way["highway"~"^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|footway|path|service)$"]({bb});
      node["highway"="street_lamp"]({bb});
      node["amenity"~"restaurant|cafe|fast_food|pharmacy|hospital|clinic|police|fuel|bank|atm|bar|pub"]({bb});
      node["shop"]({bb}););out geom;""")
    lamps, pois, nodes, ways, spots = Grid(.00025), Grid(.0005), {}, [], []
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "node":
            (lamps if t.get("highway") == "street_lamp" else pois).add(e["lat"], e["lon"])
            if t.get("amenity") in SPOT_TYPES:
                spots.append([e["lat"], e["lon"], t["amenity"], t.get("name", ""), t.get("opening_hours", "")])
        elif e["type"] == "way" and "geometry" in e:
            ways.append(e)
    edges = []
    for w in ways:
        t = w["tags"]
        dl_, df_ = CLASS.get(t["highway"], (.4, .4))
        for n, g in zip(w["nodes"], w["geometry"]): nodes[n] = (g["lat"], g["lon"])
        for a, b in zip(w["nodes"], w["nodes"][1:]):
            (la, oa), (lb, ob) = nodes[a], nodes[b]
            mla, mlo = (la + lb) / 2, (oa + ob) / 2
            nl, npoi = lamps.near(mla, mlo), pois.near(mla, mlo)
            lit = t.get("lit")
            light = .9 if lit in ("yes", "24/7", "automatic") else .12 if lit == "no" else min(1, max(dl_ * .6, .25 + .3 * nl) if nl else dl_ * .75)
            edges.append(dict(key=f"{a}-{b}", a=a, b=b, name=t.get("name") or t.get("ref") or "", len=hav(la, oa, lb, ob) or 1, light=light, tagged=lit is not None or nl > 0,
                              foot=min(1, df_ + .06 * npoi), shops=min(1, npoi / 4)))
    # keep only the largest connected piece so every snapped point can reach every other
    par = {}
    def f(x):
        while par.setdefault(x, x) != x: par[x] = par[par[x]]; x = par[x]
        return x
    for e in edges: par[f(e["a"])] = f(e["b"])
    big = max(set(f(e["a"]) for e in edges), key=lambda r: sum(1 for e in edges if f(e["a"]) == r))
    edges = [e for e in edges if f(e["a"]) == big]
    used = {n for e in edges for n in (e["a"], e["b"])}
    return dict(radius=r, spots=spots, center=[lat, lon], nodes={str(n): nodes[n] for n in used}, edges=edges)


def get_area(q="", lat=None, lon=None, r=RADIUS_M):
    key = f"{round(lat, 3)},{round(lon, 3)},{int(r)}" if lat is not None else q.lower().strip()
    aid = hashlib.md5(key.encode()).hexdigest()[:10]
    if aid not in AREAS:
        path = os.path.join(CACHE, aid + ".json")
        if os.path.exists(path): AREAS[aid] = json.load(open(path))
        else:
            AREAS[aid] = build(q, lat, lon, r)
            json.dump(AREAS[aid], open(path, "w"))
    _with_reports(aid)
    return aid, AREAS[aid]


def _with_reports(aid):
    """Fold verified community reports into this area's street scores. Never allowed to break routing itself."""
    try: apply_to_area(aid, AREAS[aid])
    except Exception: app.logger.exception("could not apply community reports to area %s", aid)


def area_by_id(aid):
    aid = str(aid)
    if aid not in AREAS:
        path = os.path.join(CACHE, aid + ".json")
        if aid.isalnum() and os.path.exists(path): AREAS[aid] = json.load(open(path))
        else: return None
    _with_reports(aid)
    return AREAS[aid]


GEO_CACHE, _LAST = {}, [0.0]


def nominatim(path, **params):
    """Polite, cached access to the free Nominatim service (max 1 request per second)."""
    key = path + json.dumps(params, sort_keys=True)
    if key not in GEO_CACHE:
        wait = 1.1 - (time.time() - _LAST[0])
        if wait > 0: time.sleep(wait)
        _LAST[0] = time.time()
        GEO_CACHE[key] = requests.get("https://nominatim.openstreetmap.org/" + path, params=dict(format="json", **params), headers=UA, timeout=15).json()
    return GEO_CACHE[key]


def night(h):
    return min(1, (h - 17) / 3) if h >= 17 else 1 if h < 6 else 1 - (h - 6) / 1.5 if h < 7.5 else 0


def late(h):
    return 1 if h >= 22 or h < 5 else max(0, (h - 20) / 2)


def safety(e, h):
    dl, df = rep_effect(e["key"])
    n, l = night(h), late(h)
    light = max(0, min(1, e["light"] + dl))
    foot = max(0, min(1, e["foot"] + df))
    return round(100 * (.4 * ((1 - n) * .85 + n * light) + .3 * foot * (1 - .45 * n) + .3 * e["shops"] * (1 - .6 * l)))


def route(area, src, dst, h, mode, w=.65):
    nodes, adj = area["nodes"], defaultdict(list)
    for e in area["edges"]:
        s = safety(e, h)
        c = e["len"] * (1 + 14 * w * (1 - s / 100) ** 2) if mode == "safe" else e["len"]
        adj[str(e["a"])].append((str(e["b"]), c, e, s)); adj[str(e["b"])].append((str(e["a"]), c, e, s))
    dist, prev, pq = {src: 0}, {}, [(0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == dst: break
        if d > dist.get(u, 1e18): continue
        for v, c, e, s in adj[u]:
            if d + c < dist.get(v, 1e18): dist[v], prev[v] = d + c, (u, e, s); heapq.heappush(pq, (d + c, v))
    if dst != src and dst not in prev: return None
    path, segs, cur = [dst], [], dst
    while cur != src: u, e, s = prev[cur]; segs.append((e, s)); path.append(u); cur = u
    path.reverse(); segs.reverse()
    steps = []
    for e, _ in segs:
        nm = e.get("name") or "Unnamed lane"
        if steps and steps[-1]["name"] == nm: steps[-1]["m"] += e["len"]
        else: steps.append(dict(name=nm, m=e["len"]))
    for st in steps: st["m"] = round(st["m"])
    m = sum(e["len"] for e, _ in segs) or 1
    return dict(profile=[[round(e["len"]), sc] for e, sc in segs], steps=steps, coords=[nodes[p] for p in path], meters=round(m), minutes=max(1, round(m / 80)),
                safety=round(sum(e["len"] * s for e, s in segs) / m), exposed=round(sum(e["len"] for e, s in segs if s < 40)))


def snap(area, lat, lon):
    return min(area["nodes"], key=lambda n: hav(lat, lon, *area["nodes"][n]))


@app.get("/")
def index(): return send_from_directory("static", "index.html")


@app.get("/api/area")
def api_area():
    g = request.args.get
    try:
        if g("lat"):
            aid, a = get_area(g("q", ""), float(g("lat")), float(g("lon")), max(600, min(MAX_RADIUS, float(g("r", RADIUS_M)))))
        else:
            aid, a = get_area(g("q") or "Park Street, Kolkata")
    except (ValueError, RuntimeError, requests.RequestException) as ex: return jsonify(error=str(ex)), 502
    tagged = round(100 * sum(e["tagged"] for e in a["edges"]) / len(a["edges"]))
    return jsonify(spots=a.get("spots", []), id=aid, q=g("q", ""), center=a["center"], radius=a.get("radius", RADIUS_M), tagged=tagged,
                   edges=[a["nodes"][str(e["a"])] + a["nodes"][str(e["b"])] for e in a["edges"]])


@app.get("/api/geocode")
def api_geocode():
    g = request.args.get
    q = (g("q") or "").strip()
    if len(q) < 3: return jsonify([])
    p = dict(q=q, limit=5)
    if g("lat"):
        la, lo = float(g("lat")), float(g("lon"))
        p["viewbox"] = f"{lo - .25},{la + .25},{lo + .25},{la - .25}"  # prefer results near the map, but do not restrict
    try: res = nominatim("search", **p)
    except requests.RequestException: return jsonify(error="Place search is busy. Try again in a moment."), 502
    return jsonify([dict(name=x["display_name"], lat=float(x["lat"]), lon=float(x["lon"])) for x in res])


@app.get("/api/reverse")
def api_reverse():
    g = request.args.get
    try: r = nominatim("reverse", lat=g("lat"), lon=g("lon"), zoom=17)
    except requests.RequestException: return jsonify(error="busy"), 502
    return jsonify(name=", ".join((r.get("display_name") or "").split(", ")[:3]))


@app.get("/api/scores")
def api_scores():
    a = area_by_id(request.args["id"])
    if not a: return jsonify(error="Area expired. Please reload the page."), 410
    h = float(request.args.get("hour", 22))
    return jsonify([safety(e, h) for e in a["edges"]])


@app.get("/api/route")
def api_route():
    a, g = area_by_id(request.args["id"]), request.args.get
    if not a: return jsonify(error="Area expired. Please reload the page."), 410
    h = float(g("hour", 22))
    al, ao, bl, bo = (float(g(k)) for k in ("alat", "alon", "blat", "blon"))
    s, d = snap(a, al, ao), snap(a, bl, bo)
    if max(hav(al, ao, *a["nodes"][s]), hav(bl, bo, *a["nodes"][d])) > 250:
        return jsonify(error="That point is not near a walkable street. Pick a spot on a road or path."), 400
    fast, safe = route(a, s, d, h, "fast"), route(a, s, d, h, "safe", max(0, min(1, float(g("w", .65)))))
    return jsonify(fast=fast, safe=safe) if fast else (jsonify(error="No walking route between these points."), 404)


@app.post("/api/report")
def api_report():
    b = request.get_json(force=True)
    a = area_by_id(b.get("id"))
    if not a or b.get("type") not in DELTA: return jsonify(error="Pick a street and a report type."), 400
    voter = hashlib.md5(((request.remote_addr or "") + request.headers.get("User-Agent", "")).encode()).hexdigest()[:10]
    now = time.time()
    if sum(1 for rs in REPS.values() for r in rs if r["v"] == voter and now - r["ts"] < 3600) >= 20:
        return jsonify(error="Too many reports in the last hour. Please try again later."), 429
    e = min(a["edges"], key=lambda e: hav(b["lat"], b["lon"], *[(x + y) / 2 for x, y in zip(a["nodes"][str(e["a"])], a["nodes"][str(e["b"])])]))
    rs = [r for r in REPS.get(e["key"], []) if r["v"] != voter]  # one vote per person per street
    rs.append(dict(t=b["type"], ts=now, v=voter))
    REPS[e["key"]] = rs
    json.dump(REPS, open(REPORTS, "w"))
    return jsonify(ok=True, voters=len({r["v"] for r in rs}))


@app.get("/api/ward")
def api_ward():
    a = area_by_id(request.args.get("id"))
    if not a: return jsonify(error="Area expired. Please reload the app and open the report again."), 410
    h = float(request.args.get("hour", 23))
    g = defaultdict(lambda: dict(len=0, w=0, min=100, reps=0, voters=set()))
    low = tot = nrep = 0
    for e in a["edges"]:
        sc, rs = safety(e, h), REPS.get(e["key"], [])
        tot += e["len"]; low += e["len"] if sc < 40 else 0; nrep += len(rs)
        if not e.get("name"): continue
        r = g[e["name"]]
        r["len"] += e["len"]; r["w"] += e["len"] * sc; r["min"] = min(r["min"], sc)
        r["reps"] += len(rs); r["voters"] |= {x["v"] for x in rs}
    rows = [dict(name=n, meters=round(r["len"]), score=round(r["w"] / r["len"]), worst=r["min"], reports=r["reps"], voters=len(r["voters"]))
            for n, r in g.items() if r["len"] >= 120]
    rows.sort(key=lambda r: (r["score"], -r["reports"]))
    return jsonify(q=request.args.get("q", ""), hour=h, streets=rows[:15], pct_low=round(100 * low / max(tot, 1)),
                   segments=len(a["edges"]), reports=nrep, km=round(tot / 1000, 1))


@app.get("/report/<aid>")
def report_page(aid): return send_from_directory("static", "report.html")


@app.post("/api/share")
def share_new():
    b = request.get_json(force=True)
    sid = uuid.uuid4().hex[:8]
    SHARES[sid] = dict(coords=b.get("coords", [])[:5000], pos=None, t=0, done=False)
    return jsonify(id=sid)


@app.post("/api/share/<sid>/pos")
def share_pos(sid):
    sh, b = SHARES.get(sid), request.get_json(force=True)
    if not sh: return jsonify(error="Share link expired."), 404
    sh.update(pos=[b["lat"], b["lon"]], t=time.time(), done=bool(b.get("done")))
    return jsonify(ok=True)


@app.get("/api/share/<sid>")
def share_get(sid):
    sh = SHARES.get(sid)
    if not sh: return jsonify(error="This walk link is not active."), 404
    return jsonify(coords=sh["coords"], pos=sh["pos"], age=round(time.time() - sh["t"]) if sh["t"] else None, done=sh["done"])


@app.get("/watch/<sid>")
def watch(sid): return send_from_directory("static", "watch.html")


# ---------------- Emergency alerts: SOS + Guardian (safe-arrival timer) ----------------
# Real SMS needs a provider. Set TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM before starting. Without them the app runs in
# demo mode: alerts are composed and logged but NOT sent, and the UI says so. Messages are server-built from a fixed
# template so the endpoint cannot be used to send arbitrary text to arbitrary numbers.
SMS_ON = all(os.environ.get(k) for k in ("TWILIO_SID", "TWILIO_TOKEN", "TWILIO_FROM"))
PHONE = re.compile(r"^\+\d{10,14}$")
GUARDS, HITS = {}, defaultdict(list)


def send_sms(to, body):
    if not SMS_ON: return "dry"
    try:
        r = requests.post(f"https://api.twilio.com/2010-04-01/Accounts/{os.environ['TWILIO_SID']}/Messages.json",
                          auth=(os.environ["TWILIO_SID"], os.environ["TWILIO_TOKEN"]),
                          data=dict(To=to, From=os.environ["TWILIO_FROM"], Body=body[:600]), timeout=15)
        return "sent" if r.status_code < 300 else "error"
    except requests.RequestException:
        return "error"


def phones_of(v): return [p for p in (v or [])[:3] if isinstance(p, str) and PHONE.match(p)]


def recipients(b):
    """Signed-in users always alert THEIR stored contacts (the client cannot choose numbers); anonymous demo use keeps the
    original behaviour of numbers supplied by the browser, limited to 3 and rate-limited."""
    u = current_user()
    if u: return [c.phone for c in u.contacts][:5]
    return phones_of(b.get("phones"))


def limited(kind, limit):
    key, now = f"{kind}:{request.remote_addr}", time.time()
    HITS[key] = [t for t in HITS[key] if now - t < 3600]
    if len(HITS[key]) >= limit: return True
    HITS[key].append(now)
    return False


def alert_text(pos, sid, origin, head):
    m = head
    if pos: m += f" Location: https://maps.google.com/?q={pos[0]:.5f},{pos[1]:.5f}."
    if sid in SHARES: m += f" Live track: {origin}/watch/{sid}"
    return m


def check_guards():
    now = time.time()
    for g in list(GUARDS.values()):
        if g["state"] == "watching" and now >= g["deadline"]:
            msg = alert_text((SHARES.get(g["sid"]) or {}).get("pos"), g["sid"], g["origin"], "SafeWalk alert: your contact has not marked arrival safely.")
            res = [send_sms(p, msg) for p in g["phones"]]
            g.update(state="alerted", preview=msg, mode="sent" if "sent" in res else "dry" if "dry" in res else "error")
        if now - g["created"] > 86400: GUARDS.pop(g["id"], None)


def _watchdog():
    while True:
        time.sleep(5)
        try: check_guards()
        except Exception: pass


@app.get("/api/capabilities")
def api_caps(): return jsonify(sms=SMS_ON)


def _local_time(at, tz):
    """Format the client's timestamp in the client's local time (tz = JS getTimezoneOffset minutes). Falls back to UTC."""
    from datetime import datetime, timedelta, timezone as _tz
    try:
        dt = datetime.fromisoformat(str(at).replace("Z", "+00:00")).astimezone(_tz.utc)
        off = int(tz)
        if abs(off) > 14 * 60: raise ValueError
        return (dt - timedelta(minutes=off)).strftime("%d %b %Y, %H:%M") + " (local time)"
    except (TypeError, ValueError):
        return datetime.now(_tz.utc).strftime("%d %b %Y, %H:%M") + " UTC"


def sos_text(kind, pos, sid, origin, at=None, tz=None):
    """The exact wording of each kind of emergency message (includes a Google Maps link and the time)."""
    link = f"https://maps.google.com/?q={pos[0]:.5f},{pos[1]:.5f}" if pos else "(location unavailable)"
    when = _local_time(at, tz)
    if kind == "codeword":
        m = f"EMERGENCY! I need help. My SafeWalk emergency codeword has been activated. My latest available location is: {link}. Time: {when}. Please contact me immediately."
    elif kind == "location":
        m = f"SafeWalk: I'm sharing my location with you: {link}. Sent at {when}."
    else:
        m = f"SafeWalk SOS: I need immediate help. My current location is {link}. My emergency was triggered at {when}."
        if kind == "assistant": m += " I asked SafeWalk's voice assistant to alert you."
    if sid in SHARES: m += f" Live track: {origin}/watch/{sid}"
    return m


@app.post("/api/sos")
def api_sos():
    b = request.get_json(force=True)
    ph = recipients(b)
    if not ph: return jsonify(error="Add a valid emergency contact first."), 400
    if limited("sos", 8): return jsonify(error="Too many alerts. Call 112 directly."), 429
    import validators as _v
    kind = b.get("kind") if b.get("kind") in ("button", "codeword", "assistant", "location") else "button"
    ll = _v.latlon(b.get("lat"), b.get("lon")) if b.get("lat") is not None else None
    msg = sos_text(kind, list(ll) if ll else None, b.get("sid"), request.host_url.rstrip("/"), b.get("at"), b.get("tz"))
    sent, status = 0, "demo"                                   # demo = no SMS provider: nothing was sent automatically
    if SMS_ON:
        sent = sum(send_sms(p, msg) == "sent" for p in ph)
        status = "sent" if sent else "failed"
    u, alert_id = current_user(), None
    if u:
        jid = b.get("journey_id") if isinstance(b.get("journey_id"), int) and models.Journey.query.filter_by(id=b.get("journey_id"), user_id=u.id).first() else None
        row = models.SOSAlert(user_id=u.id, journey_id=jid, source=kind, status=status, lat=ll[0] if ll else None, lon=ll[1] if ll else None, message=msg[:500], recipients=len(ph), sent=sent)
        db.session.add(row); db.session.commit(); alert_id = row.id
    return jsonify(mode="sent" if SMS_ON else "link", status=status, sent=sent, recipients=len(ph), message=msg, alert_id=alert_id)


@app.post("/api/sos/report")
def api_sos_report():
    """The Android app reports alerts it handled ITSELF (direct SMS from the phone, SMS composer opened, delivery receipts, queued
    offline) so they appear in SOS history with their real status. Nothing is sent from here, and a client can never claim 'sent'."""
    from auth import csrf_ok
    u = current_user()
    if not u: return jsonify(error="Please sign in."), 401
    if not csrf_ok(): return jsonify(error="Request blocked."), 403
    import validators as _v
    b = request.get_json(silent=True) or {}
    if limited("sosrep", 40): return jsonify(error="Too many reports."), 429
    kind = b.get("kind") if b.get("kind") in ("button", "codeword", "assistant", "location") else "button"
    status = b.get("status")
    if status not in ("dev_sent", "dev_fail", "delivered", "opened", "queued"): return jsonify(error="Unknown status."), 400
    ll = _v.latlon(b.get("lat"), b.get("lon")) if b.get("lat") is not None else None
    try: rec = max(0, min(20, int(b.get("recipients") or 0))); sent = max(0, min(rec, int(b.get("sent") or 0)))
    except (TypeError, ValueError): rec = sent = 0
    row = models.SOSAlert(user_id=u.id, source=kind, status=status, lat=ll[0] if ll else None, lon=ll[1] if ll else None, message=_v.clean(b.get("message"), 500), recipients=rec, sent=sent)
    db.session.add(row); db.session.commit()
    return jsonify(alert_id=row.id, status=status), 201


@app.post("/api/guard")
def guard_new():
    b = request.get_json(force=True)
    ph = recipients(b)
    if not ph or b.get("sid") not in SHARES: return jsonify(error="Add a valid emergency contact first."), 400
    if limited("guard", 6): return jsonify(error="Too many Guardian sessions. Try again later."), 429
    gid = uuid.uuid4().hex[:8]
    secs = max(10, min(14400, int(b.get("seconds", 1800))))
    GUARDS[gid] = dict(id=gid, phones=ph, sid=b["sid"], deadline=time.time() + secs, state="watching", mode=None, preview=None,
                       origin=request.host_url.rstrip("/"), created=time.time())
    return jsonify(id=gid, seconds=secs, sms=SMS_ON)


@app.get("/api/guard/<gid>")
def guard_get(gid):
    g = GUARDS.get(gid)
    if not g: return jsonify(error="Guardian session ended."), 404
    return jsonify(state=g["state"], remaining=max(0, round(g["deadline"] - time.time())), mode=g["mode"], preview=g["preview"])


@app.post("/api/guard/<gid>/safe")
def guard_safe(gid):
    g = GUARDS.get(gid)
    if g and g["state"] == "watching": g["state"] = "safe"
    return jsonify(ok=True)


@app.post("/api/guard/<gid>/extend")
def guard_extend(gid):
    g, b = GUARDS.get(gid), request.get_json(force=True)
    if g and g["state"] == "watching": g["deadline"] += max(60, min(1800, int(b.get("seconds", 600))))
    return jsonify(ok=True)


threading.Thread(target=_watchdog, daemon=True).start()


def area_containing(lat, lon):
    """An already loaded or cached street area that covers this point (never triggers a slow map download)."""
    def covers(a):
        pts = a["nodes"].values()
        return min(p[0] for p in pts) <= lat <= max(p[0] for p in pts) and min(p[1] for p in pts) <= lon <= max(p[1] for p in pts)
    for aid, a in list(AREAS.items()):
        if covers(a): return aid, a
    for fn in os.listdir(CACHE):
        aid = fn[:-5]
        if fn.endswith(".json") and aid not in AREAS and aid.isalnum():
            try: AREAS[aid] = json.load(open(os.path.join(CACHE, fn)))
            except (OSError, ValueError): continue
            if covers(AREAS[aid]): return aid, AREAS[aid]
    return None, None


nearby_api.configure(overpass, area_by_id, limited)
assistant_api.configure(area_containing, safety, limited)  # emergency-service lookups reuse the map-data helpers above


if __name__ == "__main__":
    # debug mode exposes an interactive debugger, so it is opt-in: set FLASK_DEBUG=1 for local development only
    app.run(host=os.environ.get("FLASK_HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 5000)), debug=os.environ.get("FLASK_DEBUG") == "1")   # FLASK_HOST=0.0.0.0 lets a phone on your Wi-Fi reach it
