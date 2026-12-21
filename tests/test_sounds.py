import io, os
from conftest import H
import models, sounds_api
from extensions import db

WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 30
MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 40
HTML = b"<html><script>alert(1)</script></html>" + b"\x00" * 20


def put(c, event, data, name="warn.wav", label=None):
    form = dict(audio=(io.BytesIO(data), name))
    if label: form["label"] = label
    return c.put(f"/api/sounds/{event}", data=form, headers=H, content_type="multipart/form-data")


def test_default_slots_and_login_required(client, make_client):
    assert client.get("/api/sounds").status_code == 401
    c = make_client()
    s = c.get("/api/sounds").get_json()
    assert [x["event"] for x in s] == ["deviation", "unsafe_zone", "emergency"] and all(x["source"] == "default" for x in s)


def test_upload_play_back_and_reset(make_client, flask_app):
    c = make_client()
    r = put(c, "deviation", WAV, label="My alarm")
    assert r.status_code == 200 and r.get_json()["source"] == "custom" and r.get_json()["label"] == "My alarm" and r.get_json()["mime"] == "audio/wav"
    f = c.get("/api/sounds/deviation/file")
    assert f.status_code == 200 and f.mimetype == "audio/wav" and f.data == WAV and f.headers["X-Content-Type-Options"] == "nosniff"
    assert next(x for x in c.get("/api/sounds").get_json() if x["event"] == "deviation")["source"] == "custom"
    with flask_app.app_context():
        path = os.path.join(sounds_api.sound_dir(), models.UserSound.query.one().filename)
        assert os.path.exists(path)
    assert put(c, "deviation", MP3, "x.mp3").get_json()["mime"] == "audio/mpeg"          # replacing swaps the file
    assert not os.path.exists(path)
    assert c.delete("/api/sounds/deviation", headers=H).get_json()["source"] == "default"
    assert c.get("/api/sounds/deviation/file").status_code == 404


def test_rejects_non_audio_oversize_and_unknown_slot(make_client):
    c = make_client()
    assert put(c, "deviation", HTML, "evil.mp3").status_code == 400                        # the file name/extension is never trusted
    assert put(c, "deviation", b"\x00" * (2 * 1024 * 1024 + 10)).status_code in (400, 413)
    assert put(c, "deviation", WAV + b"\x00" * (2 * 1024 * 1024)).status_code == 413
    assert put(c, "siren", WAV).status_code == 404
    assert c.put("/api/sounds/deviation", headers=H).status_code == 400                     # no file


def test_sounds_are_private_and_removed_with_account(make_client, flask_app):
    a = make_client("a@example.com", "9000000001", "9100000001"); b = make_client("b@example.com", "9000000002", "9100000002")
    put(a, "emergency", WAV)
    assert b.get("/api/sounds/emergency/file").status_code == 404
    with flask_app.app_context():
        path = os.path.join(sounds_api.sound_dir(), models.UserSound.query.one().filename)
    assert a.delete("/api/account", json=dict(password="walkSafe123"), headers=H).status_code == 200
    assert not os.path.exists(path)
