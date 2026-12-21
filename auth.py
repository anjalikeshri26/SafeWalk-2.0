"""Registration, login, sessions, password reset. Session-cookie auth (HttpOnly, SameSite=Lax) with a custom-header +
Origin check on state-changing requests as CSRF defence. Passwords are hashed with PBKDF2-SHA256; never stored in clear."""
import functools
from urllib.parse import urlparse

from flask import Blueprint, current_app, g, jsonify, request, session
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy import func
from werkzeug.security import check_password_hash, generate_password_hash

import validators as v
from extensions import db
from mailer import send_mail
from models import EmergencyCodeword, EmergencyContact, SavedLocation, User, UserSettings, utcnow
from ratelimit import limited

bp = Blueprint("auth", __name__, url_prefix="/api/auth")
HASH_METHOD = "pbkdf2:sha256:600000"
_DUMMY = generate_password_hash("not-a-real-password", method="pbkdf2:sha256:600000")  # equalises login timing
CSRF_HEADER = "X-SafeWalk"
MAX_CONTACTS = 5


def current_user():
    uid = session.get("uid")
    if not uid:
        return None
    if "_user" not in g:
        g._user = db.session.get(User, uid)
    u = g._user
    if u is None or not u.is_active:
        session.clear()
        g._user = None
        return None
    return u


def csrf_ok():
    """State-changing requests must come from our own pages: same Origin (when sent) and our custom header."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return True
    origin = request.headers.get("Origin")
    if origin and urlparse(origin).netloc != request.host:
        return False
    return request.headers.get(CSRF_HEADER) == "1" or current_app.config.get("TESTING_SKIP_CSRF", False)


def login_required(fn):
    @functools.wraps(fn)
    def wrapper(*a, **kw):
        u = current_user()
        if not u:
            return jsonify(error="Please sign in."), 401
        if not csrf_ok():
            return jsonify(error="Request blocked (missing or invalid origin)."), 403
        return fn(u, *a, **kw)
    return wrapper


def moderator_required(fn):
    @functools.wraps(fn)
    def wrapper(u, *a, **kw):
        if not u.is_moderator:
            return jsonify(error="Moderator access required."), 403
        return fn(u, *a, **kw)
    return login_required(wrapper)


def account_payload(u):
    return dict(user=u.to_dict(), contacts=[c.to_dict() for c in u.contacts], locations=[l.to_dict() for l in u.locations],
                codeword=u.codeword.to_dict() if u.codeword else None, settings=u.settings.to_dict() if u.settings else {})


def parse_contact(c, own_phone=None):
    """Validate one contact dict -> (clean dict, error string)."""
    if not isinstance(c, dict):
        return None, "Invalid contact."
    name, phone = v.clean(c.get("name"), 60), v.norm_phone(c.get("phone"))
    rel = (c.get("relationship") or "other").lower()
    if len(name) < 1:
        return None, "Contact name is required."
    if not phone:
        return None, f"“{name}”: enter a valid phone number (with country code, or a 10-digit Indian number)."
    if own_phone and phone == own_phone:
        return None, "An emergency contact cannot be your own number."
    return dict(name=name, phone=phone, relationship_=rel if rel in v.RELATIONS else "other"), None


def parse_codeword(c):
    """Validate {phrase, variants, samples, ...} -> (clean dict, error)."""
    if not isinstance(c, dict):
        return None, "Choose an emergency codeword."
    phrase = v.norm_codeword(c.get("phrase"))
    if not phrase:
        return None, "Codeword must be 2–40 characters and at most 4 words."
    if phrase in v.COMMON_PHRASES:
        return None, "That word is too common and could trigger by accident. Choose something unusual, like “bluebird”."
    variants = []
    for x in (c.get("variants") or [])[:12]:
        n = v.norm_codeword(x)
        if n and n != phrase and n not in variants:
            variants.append(n)
    try:
        samples = max(0, min(20, int(c.get("samples") or 0)))
    except (TypeError, ValueError):
        samples = 0
    return dict(phrase=phrase, variants=variants[:8], samples=samples), None


def parse_place(p, label_default, kind):
    if not isinstance(p, dict):
        return None, None
    ll = v.latlon(p.get("lat"), p.get("lon"))
    if not ll:
        return None, "Choose a location on the map or search for one."
    return dict(label=v.clean(p.get("label") or p.get("name"), 60) or label_default, kind=kind, lat=ll[0], lon=ll[1], address=v.clean(p.get("address") or p.get("name"), 200)), None


def start_session(u, remember):
    session.clear()
    session["uid"] = u.id
    session.permanent = bool(remember)  # permanent cookie lifetime is configured in app.py (30 days)


@bp.post("/register")
def register():
    if limited("register", 10, 3600):
        return jsonify(error="Too many sign-ups from this network. Try again later."), 429
    b = request.get_json(silent=True) or {}
    f = {}
    name = v.clean(b.get("name"), 80)
    email = v.clean(b.get("email"), 254).lower()
    phone = v.norm_phone(b.get("phone"))
    pw = b.get("password") or ""
    if len(name) < 2: f["name"] = "Enter your full name."
    if not v.valid_email(email): f["email"] = "Enter a valid email address."
    elif User.query.filter(func.lower(User.email) == email).first(): f["email"] = "This email is already registered. Try signing in."
    if not phone: f["phone"] = "Enter a valid phone number."
    if v.password_problem(pw): f["password"] = v.password_problem(pw)
    elif pw != b.get("confirm"): f["confirm"] = "Passwords do not match."
    raw = b.get("contacts")
    contacts = []
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_CONTACTS:
        f["contacts"] = f"Add between 1 and {MAX_CONTACTS} emergency contacts."
    else:
        for c in raw:
            pc, err = parse_contact(c, phone)
            if err: f["contacts"] = err; break
            if any(x["phone"] == pc["phone"] for x in contacts): f["contacts"] = "Each contact needs a different phone number."; break
            contacts.append(pc)
    cw, err = parse_codeword(b.get("codeword"))
    if err: f["codeword"] = err
    home, err = parse_place(b.get("home"), "Home", "home")
    if not home: f["home"] = err or "Set your home location."
    office, err = parse_place(b.get("office"), "Office / college", "office") if b.get("office") else (None, None)
    if err: f["office"] = err
    if f:
        return jsonify(error="Please fix the highlighted fields.", fields=f), 400
    u = User(email=email, name=name, phone=phone, password_hash=generate_password_hash(pw, method=HASH_METHOD), last_login_at=utcnow())
    u.contacts = [EmergencyContact(position=i, **c) for i, c in enumerate(contacts)]
    u.codeword = EmergencyCodeword(**cw)
    u.settings = UserSettings(**({"language": b["language"]} if b.get("language") in ("en", "bn", "hi") else {}))
    u.locations = [SavedLocation(is_default=False, **home)] + ([SavedLocation(is_default=False, **office)] if office else [])
    db.session.add(u)
    db.session.commit()
    start_session(u, b.get("remember"))
    return jsonify(account_payload(u)), 201


@bp.post("/login")
def login():
    b = request.get_json(silent=True) or {}
    email = v.clean(b.get("email"), 254).lower()
    if limited("login-ip", 30, 900) or limited("login-email", 8, 900, key=email):
        return jsonify(error="Too many attempts. Please wait a few minutes and try again."), 429
    if not email or not b.get("password"):
        return jsonify(error="Enter your email and password.", fields=dict(email="" if email else "Enter your email.", password="" if b.get("password") else "Enter your password.")), 400
    u = User.query.filter(func.lower(User.email) == email).first()
    ok = check_password_hash(u.password_hash if u else _DUMMY, str(b.get("password")))
    if not (u and ok and u.is_active):
        return jsonify(error="Incorrect email or password."), 401
    u.last_login_at = utcnow()
    db.session.commit()
    start_session(u, b.get("remember"))
    return jsonify(account_payload(u))


@bp.post("/logout")
def logout():
    if not csrf_ok():
        return jsonify(error="Request blocked."), 403
    session.clear()
    return jsonify(ok=True)


@bp.get("/me")
def me():
    u = current_user()
    return jsonify(account_payload(u)) if u else (jsonify(user=None), 200)


def _serializer():
    return URLSafeTimedSerializer(current_app.secret_key, salt="safewalk-pw-reset")


@bp.post("/forgot")
def forgot():
    """Always answers the same way so it cannot be used to discover which emails are registered."""
    email = v.clean((request.get_json(silent=True) or {}).get("email"), 254).lower()
    if limited("forgot", 5, 3600) or (email and limited("forgot-email", 3, 3600, key=email)):
        return jsonify(error="Too many requests. Try again later."), 429
    u = User.query.filter(func.lower(User.email) == email).first() if v.valid_email(email) else None
    if u:
        token = _serializer().dumps({"u": u.id, "h": u.password_hash[-12:]})  # changes once the password changes => single use
        link = request.host_url.rstrip("/") + "/login?reset=" + token
        send_mail(u.email, "Reset your SafeWalk password", f"Hi {u.name},\n\nUse this link within 1 hour to choose a new password:\n{link}\n\nIf you did not ask for this, ignore this email.")
    return jsonify(ok=True, message="If that email is registered, a reset link has been sent.")


@bp.post("/reset")
def reset():
    b = request.get_json(silent=True) or {}
    try:
        data = _serializer().loads(b.get("token") or "", max_age=3600)
    except SignatureExpired:
        return jsonify(error="This reset link has expired. Request a new one."), 400
    except BadSignature:
        return jsonify(error="This reset link is not valid."), 400
    u = db.session.get(User, data.get("u"))
    if not u or u.password_hash[-12:] != data.get("h"):
        return jsonify(error="This reset link has already been used."), 400
    pw = b.get("password") or ""
    if v.password_problem(pw):
        return jsonify(error=v.password_problem(pw), fields=dict(password=v.password_problem(pw))), 400
    u.password_hash = generate_password_hash(pw, method=HASH_METHOD)
    db.session.commit()
    return jsonify(ok=True)


@bp.post("/password")
@login_required
def change_password(u):
    b = request.get_json(silent=True) or {}
    if not check_password_hash(u.password_hash, str(b.get("current") or "")):
        return jsonify(error="Current password is incorrect.", fields=dict(current="Incorrect password.")), 400
    if v.password_problem(b.get("new")):
        return jsonify(error=v.password_problem(b.get("new")), fields=dict(new=v.password_problem(b.get("new")))), 400
    u.password_hash = generate_password_hash(b["new"], method=HASH_METHOD)
    db.session.commit()
    return jsonify(ok=True)
