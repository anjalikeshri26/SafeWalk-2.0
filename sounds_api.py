"""Custom warning sounds: upload or record your own sound for route deviation, unsafe-zone and emergency alerts.
Files are validated by their actual bytes (not the browser-supplied type), size-limited, stored outside /static under a random
name and only ever served back to their owner."""
import os
import uuid

from flask import Blueprint, Response, current_app, jsonify, request

import validators as v
from auth import login_required
from extensions import db
from models import UserSound, iso

bp = Blueprint("sounds", __name__, url_prefix="/api")
EVENTS = ("deviation", "unsafe_zone", "emergency")
MAX_BYTES = 2 * 1024 * 1024


def sniff_audio(b):
    """Return (mime, extension) from the file's leading bytes, or None if it is not a supported audio container."""
    if len(b) < 12: return None
    if b[:4] == b"RIFF" and b[8:12] == b"WAVE": return "audio/wav", "wav"
    if b[:4] == b"OggS": return "audio/ogg", "ogg"
    if b[:4] == b"\x1a\x45\xdf\xa3": return "audio/webm", "webm"
    if b[4:8] == b"ftyp": return "audio/mp4", "m4a"
    if b[:3] == b"ID3" or _mp3_frame(b): return "audio/mpeg", "mp3"
    return None


def _mp3_frame(b):
    """Valid MPEG audio frame header: 11-bit sync, real version/layer, legal bitrate and sample-rate indexes."""
    return (b[0] == 0xFF and (b[1] & 0xE0) == 0xE0 and ((b[1] >> 3) & 3) != 1 and ((b[1] >> 1) & 3) != 0
            and (b[2] >> 4) != 0xF and ((b[2] >> 2) & 3) != 3)


def sound_dir():
    d = os.path.join(current_app.root_path, "instance", "uploads", "sounds")
    os.makedirs(d, exist_ok=True)
    return d


def _remove(name):
    if name and os.path.basename(name) == name:
        try: os.remove(os.path.join(sound_dir(), name))
        except FileNotFoundError: pass
        except OSError: current_app.logger.warning("could not delete sound %s", name, exc_info=True)


def delete_sounds_for(user):
    for s in user.sounds: _remove(s.filename)


def _row(u, event):
    return UserSound.query.filter_by(user_id=u.id, event=event).first()


@bp.get("/sounds")
@login_required
def list_sounds(u):
    have = {s.event: s for s in u.sounds}
    return jsonify([dict(event=e, source="custom" if e in have else "default", label=have[e].label if e in have else "Built-in sound",
                         mime=have[e].mime if e in have else None, size=have[e].size if e in have else None, updated_at=iso(have[e].updated_at) if e in have else None) for e in EVENTS])


@bp.put("/sounds/<event>")
@login_required
def put_sound(u, event):
    if event not in EVENTS: return jsonify(error="Unknown sound slot."), 404
    f = request.files.get("audio")
    if not f: return jsonify(error="Choose an audio file or record one."), 400
    data = f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES: return jsonify(error="Sound is larger than 2 MB. Use a shorter clip (about 15 seconds or less)."), 413
    kind = sniff_audio(data)
    if not kind: return jsonify(error="Unsupported audio. Use WAV, MP3, OGG, WebM or M4A."), 400
    name = uuid.uuid4().hex + "." + kind[1]
    with open(os.path.join(sound_dir(), name), "wb") as fh: fh.write(data)
    row = _row(u, event)
    if row:
        _remove(row.filename)
        row.filename, row.mime, row.size = name, kind[0], len(data)
    else:
        row = UserSound(user_id=u.id, event=event, filename=name, mime=kind[0], size=len(data))
        db.session.add(row)
    row.label = v.clean(request.form.get("label"), 60) or (v.clean(os.path.splitext(f.filename or "")[0], 60) if f.filename else "") or "My sound"
    db.session.commit()
    return jsonify(event=event, source="custom", label=row.label, mime=row.mime, size=row.size)


@bp.get("/sounds/<event>/file")
@login_required
def get_sound(u, event):
    row = _row(u, event) if event in EVENTS else None
    if not row: return jsonify(error="No custom sound set."), 404
    try:
        with open(os.path.join(sound_dir(), os.path.basename(row.filename)), "rb") as fh: data = fh.read()
    except FileNotFoundError:
        return jsonify(error="Sound file missing."), 404
    return Response(data, mimetype=row.mime, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300", "Content-Length": str(len(data))})


@bp.delete("/sounds/<event>")
@login_required
def reset_sound(u, event):
    if event not in EVENTS: return jsonify(error="Unknown sound slot."), 404
    row = _row(u, event)
    if row:
        _remove(row.filename)
        db.session.delete(row)
        db.session.commit()
    return jsonify(event=event, source="default", label="Built-in sound")
