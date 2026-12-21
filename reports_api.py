"""Detailed community reports: submit, edit own pending reports, history, map markers, corroboration votes, photo upload,
and moderator review. Reports are allegations; see reporting.py for how verified ones influence street scores."""
import os
import uuid
from datetime import date, timedelta

from flask import Blueprint, Response, current_app, jsonify, request
from sqlalchemy import func

import reporting as R
import validators as v
from auth import current_user, login_required, moderator_required
from extensions import db
from models import ReportConfirmation, SafetyReport, User, iso, utcnow
from ratelimit import limited

bp = Blueprint("reports", __name__, url_prefix="/api")
MAX_PHOTO_BYTES = 5 * 1024 * 1024
HOURLY_LIMIT, DAILY_LIMIT = 5, 20
VOTE_MIN_ACCOUNT_HOURS = float(os.environ.get("SW_VOTE_MIN_ACCOUNT_AGE_HOURS", "0"))  # raise (e.g. 24) in production against sock-puppets


def _json():
    return request.get_json(silent=True) or {}


def _not_found():
    return jsonify(error="Report not found."), 404


def upload_dir():
    d = os.path.join(current_app.root_path, "instance", "uploads", "reports")
    os.makedirs(d, exist_ok=True)
    return d


def _remove_photo(name):
    if name and os.path.basename(name) == name:
        try: os.remove(os.path.join(upload_dir(), name))
        except FileNotFoundError: pass
        except OSError: current_app.logger.warning("could not delete report photo %s", name, exc_info=True)


def delete_photos_for(user):
    """Called when an account is deleted so uploaded photos do not outlive their owner."""
    for r in user.reports: _remove_photo(r.photo)


def votes(r):
    c = sum(1 for x in r.confirmations if x.kind == "confirm")
    return c, len(r.confirmations) - c


def public(r, viewer=None):
    c, d = votes(r)
    cat = R.CATEGORIES[r.category]
    mine = bool(viewer and viewer.id == r.user_id)
    out = dict(id=r.id, category=r.category, category_label=cat["label"], color=cat["color"], glyph=cat["glyph"], title=r.title,
               description=r.description, severity=r.severity, lat=r.lat, lon=r.lon, address=r.address, occurred_at=iso(r.occurred_at),
               created_at=iso(r.created_at), status=r.status, status_label=R.STATUS_LABELS[r.status], verified_by=r.verified_by,
               confirmations=c, disputes=d, has_photo=bool(r.photo), evidence_url=r.evidence_url, mine=mine, disclaimer=R.DISCLAIMER,
               confirms_needed=R.COMMUNITY_CONFIRMS)
    if viewer:
        out["my_vote"] = next((x.kind for x in r.confirmations if x.user_id == viewer.id), None)
        if mine or viewer.is_moderator: out["review_note"] = r.review_note
        if viewer.is_moderator: out["author"] = r.author.name
    return out


def visible_to(r, viewer):
    return r.status == "verified" or bool(viewer and (viewer.id == r.user_id or viewer.is_moderator))


def recompute(r):
    """Community verification rules. Moderator decisions are final and are never changed by votes."""
    if r.verified_by == "moderator" or r.status in ("rejected", "withdrawn"): return
    c, d = votes(r)
    if r.status == "pending" and c >= R.COMMUNITY_CONFIRMS and c > d:
        r.status, r.verified_by = "verified", "community"
    elif r.status == "verified" and d >= R.COMMUNITY_CONFIRMS and d >= c:
        r.status, r.verified_by = "pending", None  # back under review when several users dispute it


def parse(b, base=None):
    """Validate report fields. base (a dict of current values) makes this usable for partial edits."""
    base, f, d = base or {}, {}, {}
    d["category"] = b.get("category", base.get("category"))
    if d["category"] not in R.CATEGORIES: f["category"] = "Choose a category."
    d["title"] = v.clean(b.get("title", base.get("title")), 80)
    if len(d["title"]) < 3: f["title"] = "Give the report a short title (at least 3 characters)."
    d["description"] = R.clean_text(b.get("description", base.get("description")), 1000)
    if len(d["description"]) < 10: f["description"] = "Describe what you saw (at least 10 characters)."
    elif R.looks_like_spam(d["description"]) or R.looks_like_spam(d["title"]): f["description"] = "This looks like spam. Please describe what actually happened."
    d["severity"] = b.get("severity", base.get("severity", "medium"))
    if d["severity"] not in R.SEVERITY: f["severity"] = "Choose low, medium or high."
    ll = v.latlon(b.get("lat", base.get("lat")), b.get("lon", base.get("lon")))
    if ll: d["lat"], d["lon"] = ll
    else: f["location"] = "Choose the exact location on the map or use your current location."
    d["address"] = v.clean(b.get("address", base.get("address", "")), 200)
    when = b.get("occurred_at", base.get("occurred_at"))
    dt, err = R.parse_when(when)
    if err: f["occurred_at"] = err
    else: d["occurred_at"] = dt
    ev = (b.get("evidence_url", base.get("evidence_url", "")) or "").strip()
    if ev and not R.valid_http_url(ev): f["evidence_url"] = "Enter a full link starting with http:// or https://, or leave it empty."
    d["evidence_url"] = ev
    return d, f


@bp.get("/reports/categories")
def categories():
    return jsonify(categories=[dict(key=k, label=c["label"], color=c["color"], glyph=c["glyph"]) for k, c in R.CATEGORIES.items()],
                   severities=list(R.SEVERITY), disclaimer=R.DISCLAIMER, confirms_needed=R.COMMUNITY_CONFIRMS)


@bp.post("/reports")
@login_required
def create(u):
    now = utcnow()
    q = SafetyReport.query.filter(SafetyReport.user_id == u.id)
    if q.filter(SafetyReport.created_at > now - timedelta(hours=1)).count() >= HOURLY_LIMIT or q.filter(SafetyReport.created_at > now - timedelta(days=1)).count() >= DAILY_LIMIT:
        return jsonify(error="You’ve submitted several reports recently. Please wait a while before sending another."), 429
    d, f = parse(_json())
    if f: return jsonify(error="Please fix the highlighted fields.", fields=f), 400
    near = SafetyReport.query.filter(SafetyReport.category == d["category"], SafetyReport.status.in_(("pending", "verified")),
                                     SafetyReport.created_at > now - timedelta(days=7),
                                     SafetyReport.lat.between(d["lat"] - .001, d["lat"] + .001), SafetyReport.lon.between(d["lon"] - .001, d["lon"] + .001)).all()
    for o in near:
        if R.dist_m(d["lat"], d["lon"], o.lat, o.lon) <= (100 if o.user_id == u.id else 50) and (o.user_id == u.id and o.created_at > now - timedelta(days=1) or o.user_id != u.id):
            msg = ("You already reported this here in the last day." if o.user_id == u.id
                   else "A similar report already exists nearby. If you saw the same thing, confirm that report instead of adding a duplicate.")
            return jsonify(error=msg, existing_id=o.id, duplicate=True), 409
    r = SafetyReport(user_id=u.id, **d)
    db.session.add(r)
    db.session.commit()
    return jsonify(public(r, u)), 201


@bp.get("/reports/mine")
@login_required
def mine(u):
    rows = SafetyReport.query.filter_by(user_id=u.id).order_by(SafetyReport.created_at.desc()).limit(200).all()
    return jsonify([public(r, u) for r in rows])


@bp.get("/reports/map")
def map_reports():
    try:
        s, w, n, e = (float(request.args[k]) for k in ("south", "west", "north", "east"))
    except (KeyError, ValueError):
        return jsonify(error="Provide south, west, north and east."), 400
    if not (-90 <= s < n <= 90 and -180 <= w < e <= 180) or n - s > .3 or e - w > .3:
        return jsonify(error="Zoom in to see reports."), 400
    viewer, now = current_user(), utcnow()
    base = SafetyReport.query.filter(SafetyReport.lat.between(s, n), SafetyReport.lon.between(w, e), SafetyReport.occurred_at > now - timedelta(days=R.MAX_AGE_DAYS))
    rows = base.filter(SafetyReport.status == "verified").order_by(SafetyReport.occurred_at.desc()).limit(300).all()
    if viewer:
        rows += base.filter(SafetyReport.user_id == viewer.id, SafetyReport.status == "pending").limit(50).all()
    return jsonify(reports=[public(r, viewer) for r in rows])


@bp.get("/reports/<int:rid>")
def one(rid):
    viewer, r = current_user(), db.session.get(SafetyReport, rid)
    return jsonify(public(r, viewer)) if r and visible_to(r, viewer) else _not_found()


@bp.put("/reports/<int:rid>")
@login_required
def edit(u, rid):
    r = db.session.get(SafetyReport, rid)
    if not r or r.user_id != u.id: return _not_found()
    if r.status != "pending": return jsonify(error="Only reports that are still awaiting review can be edited."), 409
    base = dict(category=r.category, title=r.title, description=r.description, severity=r.severity, lat=r.lat, lon=r.lon, address=r.address,
                occurred_at=iso(r.occurred_at), evidence_url=r.evidence_url)
    body = _json()
    d, f = parse(body, base)
    if "occurred_at" not in body:               # time unchanged: keep it even if it is now older than the 30-day entry window
        f.pop("occurred_at", None); d["occurred_at"] = r.occurred_at
    if f: return jsonify(error="Please fix the highlighted fields.", fields=f), 400
    for k, val in d.items(): setattr(r, k, val)
    for x in list(r.confirmations): db.session.delete(x)   # earlier votes were for the old content
    db.session.commit()
    return jsonify(public(r, u))


@bp.delete("/reports/<int:rid>")
@login_required
def withdraw(u, rid):
    """Withdraw (not erase): the report stops affecting scores and map markers; the record stays for moderation history."""
    r = db.session.get(SafetyReport, rid)
    if not r or r.user_id != u.id: return _not_found()
    r.status, r.verified_by = "withdrawn", None
    _remove_photo(r.photo); r.photo = None
    db.session.commit()
    return jsonify(public(r, u))


@bp.post("/reports/<int:rid>/vote")
@login_required
def vote(u, rid):
    if limited("report-vote", 30, 3600, key=str(u.id)): return jsonify(error="Too many votes. Try again later."), 429
    if VOTE_MIN_ACCOUNT_HOURS and u.created_at > utcnow() - timedelta(hours=VOTE_MIN_ACCOUNT_HOURS):
        return jsonify(error=f"New accounts can vote after {VOTE_MIN_ACCOUNT_HOURS:g} hours."), 403
    r = db.session.get(SafetyReport, rid)
    if not r or r.status not in ("pending", "verified"): return _not_found()
    if r.user_id == u.id: return jsonify(error="You can’t vote on your own report."), 400
    kind = _json().get("kind")
    if kind not in ("confirm", "dispute"): return jsonify(error="Vote must be confirm or dispute."), 400
    row = next((x for x in r.confirmations if x.user_id == u.id), None)
    if row: row.kind = kind
    else: db.session.add(ReportConfirmation(report_id=r.id, user_id=u.id, kind=kind))
    db.session.flush(); db.session.refresh(r)
    recompute(r)
    db.session.commit()
    return jsonify(public(r, u))


# ---- photo (JPEG only; metadata stripped server-side) ----
@bp.post("/reports/<int:rid>/photo")
@login_required
def photo_set(u, rid):
    r = db.session.get(SafetyReport, rid)
    if not r or r.user_id != u.id: return _not_found()
    if r.status != "pending": return jsonify(error="Photos can only be changed while the report is awaiting review."), 409
    f = request.files.get("photo")
    if not f: return jsonify(error="Choose a photo."), 400
    data = f.read(MAX_PHOTO_BYTES + 1)
    if len(data) > MAX_PHOTO_BYTES: return jsonify(error="Photo is larger than 5 MB."), 413
    clean = R.sanitize_jpeg(data)
    if not clean: return jsonify(error="Only JPEG photos are accepted."), 400
    name = uuid.uuid4().hex + ".jpg"
    with open(os.path.join(upload_dir(), name), "wb") as fh: fh.write(clean)
    _remove_photo(r.photo)
    r.photo = name
    db.session.commit()
    return jsonify(public(r, u))


@bp.delete("/reports/<int:rid>/photo")
@login_required
def photo_del(u, rid):
    r = db.session.get(SafetyReport, rid)
    if not r or r.user_id != u.id: return _not_found()
    _remove_photo(r.photo); r.photo = None
    db.session.commit()
    return jsonify(public(r, u))


@bp.get("/reports/<int:rid>/photo")
def photo_get(rid):
    viewer, r = current_user(), db.session.get(SafetyReport, rid)
    if not r or not r.photo or not visible_to(r, viewer): return _not_found()
    try:
        with open(os.path.join(upload_dir(), os.path.basename(r.photo)), "rb") as fh:
            data = fh.read()            # read fully (max 5 MB) and close at once: an open handle would block deleting the file on Windows
    except FileNotFoundError:
        return _not_found()
    return Response(data, mimetype="image/jpeg", headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


# ---- moderation ----
@bp.get("/moderation/reports")
@moderator_required
def mod_list(u):
    status = request.args.get("status", "pending")
    if status not in R.STATUS_LABELS: return jsonify(error="Unknown status."), 400
    rows = SafetyReport.query.filter_by(status=status).order_by(SafetyReport.created_at.desc()).limit(100).all()
    return jsonify([public(r, u) for r in rows])


@bp.post("/moderation/reports/<int:rid>")
@moderator_required
def mod_act(u, rid):
    r = db.session.get(SafetyReport, rid)
    if not r or r.status == "withdrawn": return _not_found()
    b = _json()
    action, note = b.get("action"), v.clean(b.get("note"), 300)
    if action == "verify": r.status, r.verified_by = "verified", "moderator"
    elif action == "reject":
        if not note: return jsonify(error="Add a short reason so the author understands.", fields=dict(note="Required.")), 400
        r.status, r.verified_by = "rejected", None
    elif action == "reopen": r.status, r.verified_by = "pending", None
    else: return jsonify(error="Action must be verify, reject or reopen."), 400
    r.reviewed_by_id, r.review_note = u.id, note
    db.session.commit()
    return jsonify(public(r, u))


# ---- scoring hook (called by app.py whenever a street area is loaded) ----
_INDEX = {}


def report_signature():
    n, m = db.session.query(func.count(SafetyReport.id), func.max(SafetyReport.updated_at)).filter(SafetyReport.status == "verified").one()
    return f"{n}:{m.isoformat() if m else ''}:{date.today().isoformat()}"  # the date makes old reports fade even if nothing else changes


def apply_to_area(aid, area):
    """Recompute how verified reports shift this area's street scores. Cheap when nothing changed (one small query)."""
    sig = report_signature()
    if area.get("_fx_sig") == sig: return
    pts = list(area["nodes"].values())
    s, n = min(p[0] for p in pts) - .001, max(p[0] for p in pts) + .001
    w, e = min(p[1] for p in pts) - .001, max(p[1] for p in pts) + .001
    rows = SafetyReport.query.filter(SafetyReport.status == "verified", SafetyReport.lat.between(s, n), SafetyReport.lon.between(w, e)).all()
    if aid not in _INDEX: _INDEX[aid] = R.EdgeIndex(area["nodes"], area["edges"])
    fx = R.edge_effects(_INDEX[aid], [dict(lat=r.lat, lon=r.lon, category=r.category, severity=r.severity, verified_by=r.verified_by, occurred=r.occurred_at) for r in rows], utcnow())
    for k in area.get("_fx_keys", []): R.GEO_FX.pop(k, None)
    R.GEO_FX.update(fx)
    area["_fx_keys"], area["_fx_sig"] = list(fx), sig
