"""Journey history, recorded safety events (route deviations etc.) and in-app notifications. Signed-in users only; anonymous
users still get live deviation alerts in the browser, they just aren't stored."""
from datetime import timedelta

from flask import Blueprint, jsonify, request

import validators as v
from auth import login_required
from extensions import db
from models import Journey, Notification, RouteDeviation, iso, utcnow
from ratelimit import limited

bp = Blueprint("journeys", __name__, url_prefix="/api")
KINDS = ("deviation", "unsafe", "hazard", "gps_weak")
MAX_COORDS, MAX_EVENTS = 500, 300


def _json():
    return request.get_json(silent=True) or {}


def _nf():
    return jsonify(error="Not found."), 404


def _owned(jid, u):
    return Journey.query.filter_by(id=jid, user_id=u.id).first()


def _pt(p):
    return v.latlon((p or {}).get("lat"), (p or {}).get("lon")) if isinstance(p, dict) else None


def event_dict(e):
    return dict(id=e.id, at=iso(e.at), kind=e.kind, lat=e.lat, lon=e.lon, distance_m=e.distance_m, message=e.message, response=e.response)


def journey_dict(j, detail=False):
    out = dict(id=j.id, started_at=iso(j.started_at), ended_at=iso(j.ended_at), status=j.status, mode=j.mode, origin=j.origin_label, destination=j.dest_label,
               route_meters=j.route_meters, route_safety=j.route_safety, events=len(j.deviations),
               deviations=sum(1 for e in j.deviations if e.kind == "deviation"))
    if detail:
        out.update(route=j.route_coords or [], event_list=[event_dict(e) for e in j.deviations])
    return out


@bp.post("/journeys")
@login_required
def start(u):
    if limited("journey-start", 40, 3600, key=str(u.id)): return jsonify(error="Too many walks started. Try again later."), 429
    b = _json()
    o, d = _pt(b.get("origin")), _pt(b.get("destination"))
    coords = []
    for p in (b.get("route") or [])[:MAX_COORDS]:
        try:
            ll = v.latlon(p[0], p[1])
        except (TypeError, IndexError, KeyError):
            ll = None
        if ll: coords.append([round(ll[0], 5), round(ll[1], 5)])
    for old in Journey.query.filter_by(user_id=u.id, status="active").all():   # a new walk closes any walk left open
        old.status, old.ended_at = "cancelled", utcnow()
    j = Journey(user_id=u.id, mode="simulated" if b.get("mode") == "simulated" else "gps", origin_label=v.clean(b.get("origin", {}).get("label") if isinstance(b.get("origin"), dict) else "", 120),
                dest_label=v.clean(b.get("destination", {}).get("label") if isinstance(b.get("destination"), dict) else "", 120), route_coords=coords or None,
                origin_lat=o[0] if o else None, origin_lon=o[1] if o else None, dest_lat=d[0] if d else None, dest_lon=d[1] if d else None)
    for key, col in (("route_meters", "route_meters"), ("route_safety", "route_safety")):
        try: setattr(j, col, max(0, min(100000, int(b.get(key)))))
        except (TypeError, ValueError): pass
    db.session.add(j)
    db.session.commit()
    return jsonify(journey_dict(j)), 201


@bp.post("/journeys/<int:jid>/events")
@login_required
def add_event(u, jid):
    j = _owned(jid, u)
    if not j: return _nf()
    b = _json()
    if b.get("kind") not in KINDS: return jsonify(error="Unknown event type."), 400
    if len(j.deviations) >= MAX_EVENTS: return jsonify(error="Too many events for this walk."), 429
    ll = _pt(b)
    try: dist = max(0.0, min(100000.0, float(b["distance_m"]))) if b.get("distance_m") is not None else None
    except (TypeError, ValueError): dist = None
    e = RouteDeviation(journey_id=j.id, user_id=u.id, kind=b["kind"], lat=ll[0] if ll else None, lon=ll[1] if ll else None, distance_m=dist, message=v.clean(b.get("message"), 200))
    db.session.add(e)
    s = u.settings
    wanted = (s.notify_deviation if s else True) if e.kind == "deviation" else (s.notify_unsafe_zone if s else True) if e.kind in ("unsafe", "hazard") else False
    if wanted:
        db.session.add(Notification(user_id=u.id, kind=e.kind, title={"deviation": "Left your planned route", "unsafe": "Low-safety area", "hazard": "Reported hazard ahead"}[e.kind], body=e.message, journey_id=j.id))
    db.session.commit()
    return jsonify(event_dict(e)), 201


@bp.post("/journeys/<int:jid>/events/<int:eid>/response")
@login_required
def respond(u, jid, eid):
    e = RouteDeviation.query.filter_by(id=eid, journey_id=jid, user_id=u.id).first()
    if not e: return _nf()
    r = _json().get("response")
    if r not in ("intentional", "unintentional"): return jsonify(error="Response must be intentional or unintentional."), 400
    e.response, e.resolved_at = r, utcnow()
    db.session.commit()
    return jsonify(event_dict(e))


@bp.post("/journeys/<int:jid>/end")
@login_required
def end(u, jid):
    j = _owned(jid, u)
    if not j: return _nf()
    st = _json().get("status")
    if j.status == "active":
        j.status = st if st in ("completed", "cancelled", "sos") else "cancelled"
        j.ended_at = utcnow()
        db.session.commit()
    return jsonify(journey_dict(j))


@bp.get("/journeys")
@login_required
def history(u):
    rows = Journey.query.filter_by(user_id=u.id).order_by(Journey.started_at.desc()).limit(50).all()
    return jsonify([journey_dict(j) for j in rows])


@bp.get("/journeys/<int:jid>")
@login_required
def detail(u, jid):
    j = _owned(jid, u)
    return jsonify(journey_dict(j, True)) if j else _nf()


@bp.get("/notifications")
@login_required
def notifications(u):
    q = Notification.query.filter_by(user_id=u.id)
    if request.args.get("unread") == "1": q = q.filter_by(read=False)
    rows = q.order_by(Notification.created_at.desc()).limit(50).all()
    return jsonify([dict(id=n.id, kind=n.kind, title=n.title, body=n.body, journey_id=n.journey_id, created_at=iso(n.created_at), read=n.read) for n in rows])


@bp.post("/notifications/read")
@login_required
def mark_read(u):
    Notification.query.filter_by(user_id=u.id, read=False).update({"read": True})
    db.session.commit()
    return jsonify(ok=True)
