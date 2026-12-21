"""Per-user data APIs: profile, emergency contacts, saved locations, codeword, settings, account deletion.
Every query is scoped by user_id taken from the session, never from the request, so users cannot see each other's data."""
from flask import Blueprint, jsonify, request, session
from werkzeug.security import check_password_hash

import validators as v
from auth import MAX_CONTACTS, login_required, parse_codeword, parse_contact
from extensions import db
from models import EmergencyCodeword, EmergencyContact, SavedLocation, UserSettings, utcnow
from reports_api import delete_photos_for
from sounds_api import delete_sounds_for

bp = Blueprint("account", __name__, url_prefix="/api")
MAX_LOCATIONS = 25


def not_found():
    return jsonify(error="Not found."), 404


def _json():
    return request.get_json(silent=True) or {}


def owned(model, oid, u):
    return model.query.filter_by(id=oid, user_id=u.id).first()


# ---- profile ----
@bp.put("/profile")
@login_required
def profile(u):
    b, f = _json(), {}
    name = v.clean(b.get("name", u.name), 80)
    phone = v.norm_phone(b.get("phone", u.phone))
    if len(name) < 2: f["name"] = "Enter your full name."
    if not phone: f["phone"] = "Enter a valid phone number."
    if f: return jsonify(error="Please fix the highlighted fields.", fields=f), 400
    u.name, u.phone = name, phone
    db.session.commit()
    return jsonify(user=u.to_dict())


@bp.delete("/account")
@login_required
def delete_account(u):
    if not check_password_hash(u.password_hash, str(_json().get("password") or "")):
        return jsonify(error="Password is incorrect.", fields=dict(password="Incorrect password.")), 400
    delete_photos_for(u)  # uploaded report photos
    delete_sounds_for(u)  # custom warning sounds
    db.session.delete(u)  # cascades to every table that belongs to the user
    db.session.commit()
    session.clear()
    return jsonify(ok=True)


# ---- emergency contacts ----
@bp.get("/contacts")
@login_required
def contacts_list(u):
    return jsonify([c.to_dict() for c in u.contacts])


@bp.post("/contacts")
@login_required
def contacts_add(u):
    if len(u.contacts) >= MAX_CONTACTS:
        return jsonify(error=f"You can save up to {MAX_CONTACTS} emergency contacts."), 409
    c, err = parse_contact(_json(), u.phone)
    if err: return jsonify(error=err), 400
    if any(x.phone == c["phone"] for x in u.contacts):
        return jsonify(error="That number is already one of your contacts."), 409
    row = EmergencyContact(user_id=u.id, position=len(u.contacts), **c)
    db.session.add(row)
    db.session.commit()
    return jsonify(row.to_dict()), 201


@bp.put("/contacts/<int:cid>")
@login_required
def contacts_edit(u, cid):
    row = owned(EmergencyContact, cid, u)
    if not row: return not_found()
    c, err = parse_contact({**row.to_dict(), **_json()}, u.phone)
    if err: return jsonify(error=err), 400
    if any(x.phone == c["phone"] and x.id != row.id for x in u.contacts):
        return jsonify(error="That number is already one of your contacts."), 409
    row.name, row.phone, row.relationship_ = c["name"], c["phone"], c["relationship_"]
    db.session.commit()
    return jsonify(row.to_dict())


@bp.delete("/contacts/<int:cid>")
@login_required
def contacts_delete(u, cid):
    row = owned(EmergencyContact, cid, u)
    if not row: return not_found()
    if len(u.contacts) <= 1:
        return jsonify(error="Keep at least one emergency contact so SOS can reach someone."), 409
    db.session.delete(row)
    db.session.commit()
    return jsonify(ok=True)


# ---- saved locations ----
def _place_fields(b, base=None):
    base = base or {}
    kind = (b.get("kind") or base.get("kind") or "custom").lower()
    if kind not in v.LOCATION_KINDS: return None, "Unknown location type."
    ll = v.latlon(b.get("lat", base.get("lat")), b.get("lon", base.get("lon")))
    if not ll: return None, "Choose a location on the map or search for one."
    label = v.clean(b.get("label", base.get("label")), 60)
    if not label: return None, "Give this place a name."
    return dict(kind=kind, lat=ll[0], lon=ll[1], label=label, address=v.clean(b.get("address", base.get("address", "")), 200)), None


def _make_default(u, row):
    for l in u.locations: l.is_default = (l.id == row.id)


@bp.get("/locations")
@login_required
def loc_list(u):
    return jsonify([l.to_dict() for l in u.locations])


@bp.post("/locations")
@login_required
def loc_add(u):
    b = _json()
    if len(u.locations) >= MAX_LOCATIONS: return jsonify(error=f"You can save up to {MAX_LOCATIONS} places."), 409
    d, err = _place_fields(b)
    if err: return jsonify(error=err), 400
    if d["kind"] in ("home", "office") and any(l.kind == d["kind"] for l in u.locations):
        return jsonify(error=f"You already saved a {d['kind']}. Edit it instead."), 409
    row = SavedLocation(user_id=u.id, **d)
    db.session.add(row)
    db.session.flush()
    if b.get("is_default"): _make_default(u, row)
    db.session.commit()
    return jsonify(row.to_dict()), 201


@bp.put("/locations/<int:lid>")
@login_required
def loc_edit(u, lid):
    row = owned(SavedLocation, lid, u)
    if not row: return not_found()
    b = _json()
    d, err = _place_fields(b, row.to_dict())
    if err: return jsonify(error=err), 400
    if d["kind"] in ("home", "office") and any(l.kind == d["kind"] and l.id != row.id for l in u.locations):
        return jsonify(error=f"You already saved a {d['kind']}."), 409
    for k, val in d.items(): setattr(row, k, val)
    if b.get("is_default") is True: _make_default(u, row)
    elif b.get("is_default") is False: row.is_default = False
    db.session.commit()
    return jsonify(row.to_dict())


@bp.delete("/locations/<int:lid>")
@login_required
def loc_delete(u, lid):
    row = owned(SavedLocation, lid, u)
    if not row: return not_found()
    db.session.delete(row)
    db.session.commit()
    return jsonify(ok=True)


# ---- emergency codeword ----
@bp.get("/codeword")
@login_required
def cw_get(u):
    return jsonify(u.codeword.to_dict() if u.codeword else None)


@bp.put("/codeword")
@login_required
def cw_put(u):
    """Re-enrol (phrase supplied) and/or change behaviour (mode, enabled, consent)."""
    b, cw = _json(), u.codeword
    if b.get("phrase") is not None or not cw:
        d, err = parse_codeword(b)
        if err: return jsonify(error=err), 400
        if not cw: cw = u.codeword = EmergencyCodeword(**d)
        else:
            for k, val in d.items(): setattr(cw, k, val)
    if b.get("trigger_mode") in ("confirm", "immediate"): cw.trigger_mode = b["trigger_mode"]
    if isinstance(b.get("enabled"), bool): cw.enabled = b["enabled"]
    if isinstance(b.get("listening_consent"), bool):
        if b["listening_consent"] and not cw.listening_consent: cw.consent_at = utcnow()
        cw.listening_consent = b["listening_consent"]
        if not b["listening_consent"]: cw.consent_at = None
    cw.updated_at = utcnow()
    db.session.commit()
    return jsonify(cw.to_dict())


# ---- settings ----
@bp.get("/settings")
@login_required
def settings_get(u):
    return jsonify(u.settings.to_dict() if u.settings else UserSettings().to_dict())


@bp.put("/settings")
@login_required
def settings_put(u):
    b, clean_vals = _json(), {}
    for k, val in b.items():
        rule = UserSettings.RULES.get(k)
        if not rule: continue  # unknown keys are ignored, never stored
        try:
            if rule[0] is bool:
                if not isinstance(val, bool): raise ValueError
            elif rule[0] == "enum":
                if val not in rule[1]: raise ValueError
            else:
                val = rule[0](val)
                if not rule[1] <= val <= rule[2]: raise ValueError
        except (TypeError, ValueError):
            return jsonify(error=f"Invalid value for {k}.", fields={k: "Invalid value."}), 400
        clean_vals[k] = val
    s = u.settings or UserSettings(user_id=u.id)
    for k, val in clean_vals.items(): setattr(s, k, val)
    if not u.settings: db.session.add(s)
    db.session.commit()
    return jsonify(s.to_dict())
