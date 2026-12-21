import io, os, struct
from datetime import datetime, timedelta, timezone
import pytest
from conftest import H
import models, reporting as R
import reports_api
from extensions import db


def now_iso(minutes_ago=5):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat().replace("+00:00", "Z")


def body(**k):
    return dict(dict(category="broken_streetlight", title="Streetlight out at temple gate", description="The streetlight at the temple gate has been dark for a week.",
                     severity="medium", lat=22.5535, lon=88.3525, address="Temple Gate", occurred_at=now_iso()), **k)


def users(make_client, n):
    return [make_client(f"u{i}@example.com", f"90000000{i:02d}", f"91000000{i:02d}") for i in range(n)]


def set_moderator(flask_app, email):
    with flask_app.app_context():
        models.User.query.filter_by(email=email).one().is_moderator = True
        db.session.commit()


def jpeg_bytes():
    def seg(m, p): return bytes([0xFF, m]) + struct.pack(">H", len(p) + 2) + p
    sof = seg(0xC0, b"\x08" + struct.pack(">HH", 64, 64) + b"\x01\x01\x11\x00")
    return b"\xff\xd8" + seg(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00") + seg(0xE1, b"Exif\x00\x00GPSDATA") + sof + seg(0xDA, b"\x01\x01\x00\x00\x3f\x00") + b"\x01\x02\xff\xd9"


def test_create_requires_login_and_csrf_header(client, make_client):
    assert client.post("/api/reports", json=body()).status_code == 401
    c = make_client()
    assert c.post("/api/reports", json=body()).status_code == 403
    assert c.post("/api/reports", json=body(), headers=H).status_code == 201


def test_validation(make_client):
    c = make_client()
    r = c.post("/api/reports", json=dict(category="x", title="a", description="short", severity="extreme", lat=999, lon=0, occurred_at="nope", evidence_url="javascript:alert(1)"), headers=H)
    assert r.status_code == 400 and {"category", "title", "description", "severity", "location", "occurred_at", "evidence_url"} <= set(r.get_json()["fields"])
    assert c.post("/api/reports", json=body(occurred_at=now_iso(-60)), headers=H).status_code == 400          # future
    assert c.post("/api/reports", json=body(description="aaaaaaaaaaaaaaaaaaaa"), headers=H).status_code == 400  # spam


def test_new_report_is_pending_and_labelled_as_allegation(make_client):
    d = make_client().post("/api/reports", json=body(), headers=H).get_json()
    assert d["status"] == "pending" and d["mine"] and "not that a crime" in d["disclaimer"] and d["category_label"] == "Broken streetlight"


def test_pending_hidden_from_others_but_visible_to_author(make_client):
    a, b = users(make_client, 2)
    rid = a.post("/api/reports", json=body(), headers=H).get_json()["id"]
    q = "?south=22.5&west=88.3&north=22.6&east=88.4"
    assert [r["id"] for r in a.get(f"/api/reports/map{q}").get_json()["reports"]] == [rid]
    assert b.get(f"/api/reports/map{q}").get_json()["reports"] == []
    assert b.get(f"/api/reports/{rid}").status_code == 404 and a.get(f"/api/reports/{rid}").status_code == 200


def test_map_bbox_limits(client):
    assert client.get("/api/reports/map").status_code == 400
    assert client.get("/api/reports/map?south=0&west=0&north=50&east=50").status_code == 400


def test_duplicates_blocked_and_point_to_existing(make_client):
    a, b = users(make_client, 2)
    first = a.post("/api/reports", json=body(), headers=H).get_json()
    r = a.post("/api/reports", json=body(title="Same again please"), headers=H)
    assert r.status_code == 409 and r.get_json()["existing_id"] == first["id"]
    r2 = b.post("/api/reports", json=body(lat=22.55352, lon=88.35252), headers=H)
    assert r2.status_code == 409 and r2.get_json()["duplicate"]
    assert b.post("/api/reports", json=body(category="harassment"), headers=H).status_code == 201   # different category is fine


def test_hourly_rate_limit(make_client):
    c = make_client()
    for i in range(5):
        assert c.post("/api/reports", json=body(lat=22.5535 + i * .01), headers=H).status_code == 201
    assert c.post("/api/reports", json=body(lat=22.70), headers=H).status_code == 429


def test_edit_only_own_pending_and_clears_votes(make_client):
    a, b = users(make_client, 2)
    rid = a.post("/api/reports", json=body(), headers=H).get_json()["id"]
    b.post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H)
    assert b.put(f"/api/reports/{rid}", json=dict(title="Hacked"), headers=H).status_code == 404
    e = a.put(f"/api/reports/{rid}", json=dict(title="Updated title", severity="high"), headers=H).get_json()
    assert e["title"] == "Updated title" and e["severity"] == "high" and e["confirmations"] == 0


def test_withdraw_removes_from_map(make_client):
    a, = users(make_client, 1)
    rid = a.post("/api/reports", json=body(), headers=H).get_json()["id"]
    assert a.delete(f"/api/reports/{rid}", headers=H).get_json()["status"] == "withdrawn"
    assert a.get("/api/reports/map?south=22.5&west=88.3&north=22.6&east=88.4").get_json()["reports"] == []
    assert a.put(f"/api/reports/{rid}", json=dict(title="Edit after withdraw"), headers=H).status_code == 409


def test_community_verification_needs_three_other_people(make_client):
    cs = users(make_client, 5)
    rid = cs[0].post("/api/reports", json=body(), headers=H).get_json()["id"]
    assert cs[0].post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H).status_code == 400   # own report
    for c in cs[1:3]:
        assert c.post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H).get_json()["status"] == "pending"
    again = cs[1].post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H).get_json()
    assert again["confirmations"] == 2                                                                         # one vote per person
    assert cs[3].post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H).get_json()["status"] == "verified"
    assert cs[4].get(f"/api/reports/{rid}").get_json()["verified_by"] == "community"


def test_disputes_send_verified_report_back_to_review(make_client):
    cs = users(make_client, 8)
    rid = cs[0].post("/api/reports", json=body(), headers=H).get_json()["id"]
    for c in cs[1:4]: c.post(f"/api/reports/{rid}/vote", json=dict(kind="confirm"), headers=H)
    assert cs[7].get(f"/api/reports/{rid}").status_code == 200            # community-verified, visible to everyone
    for c in cs[4:6]: c.post(f"/api/reports/{rid}/vote", json=dict(kind="dispute"), headers=H)
    assert cs[7].get(f"/api/reports/{rid}").get_json()["status"] == "verified"   # 2 disputes < 3 confirmations: still verified
    cs[6].post(f"/api/reports/{rid}/vote", json=dict(kind="dispute"), headers=H)  # 3 disputes >= 3 confirmations: back under review
    r = cs[0].get(f"/api/reports/{rid}").get_json()
    assert r["status"] == "pending" and r["disputes"] == 3 and r["confirmations"] == 3
    assert cs[7].get(f"/api/reports/{rid}").status_code == 404            # pending reports are hidden from other users again


def test_moderation_permissions_and_actions(make_client, flask_app):
    a, m = users(make_client, 2)
    rid = a.post("/api/reports", json=body(), headers=H).get_json()["id"]
    assert a.get("/api/moderation/reports").status_code == 403
    assert a.post(f"/api/moderation/reports/{rid}", json=dict(action="verify"), headers=H).status_code == 403
    set_moderator(flask_app, "u1@example.com")
    assert [r["id"] for r in m.get("/api/moderation/reports").get_json()] == [rid]
    assert m.post(f"/api/moderation/reports/{rid}", json=dict(action="reject"), headers=H).status_code == 400   # reason required
    r = m.post(f"/api/moderation/reports/{rid}", json=dict(action="reject", note="Can't tell where this is"), headers=H).get_json()
    assert r["status"] == "rejected" and a.get(f"/api/reports/{rid}").get_json()["review_note"] == "Can't tell where this is"
    v = m.post(f"/api/moderation/reports/{rid}", json=dict(action="verify"), headers=H).get_json()
    assert v["status"] == "verified" and v["verified_by"] == "moderator"
    # votes can no longer change a moderator decision
    for i in range(3):
        make_client(f"x{i}@example.com", f"90100000{i:02d}", f"91100000{i:02d}").post(f"/api/reports/{rid}/vote", json=dict(kind="dispute"), headers=H)
    assert a.get(f"/api/reports/{rid}").get_json()["status"] == "verified"


def test_verified_report_changes_street_scores(make_client, flask_app):
    a, m = users(make_client, 2)
    rid = a.post("/api/reports", json=body(severity="high"), headers=H).get_json()["id"]
    nodes = {"1": [22.5535, 88.3500], "2": [22.5535, 88.3550]}
    edges = [dict(key="1-2", a=1, b=2, light=.6, foot=.6, shops=.3, len=500)]
    area = dict(nodes=nodes, edges=edges)
    with flask_app.app_context():
        R.GEO_FX.clear()
        reports_api.apply_to_area("t1", area)
        assert R.GEO_FX == {}                                         # pending: no effect on scores
    set_moderator(flask_app, "u1@example.com")
    m.post(f"/api/moderation/reports/{rid}", json=dict(action="verify"), headers=H)
    with flask_app.app_context():
        reports_api.apply_to_area("t1", area)
        assert R.GEO_FX["1-2"][0] < -.3                               # verified + high severity lighting report
        import app as appm
        assert appm.rep_effect("1-2")[0] < -.3
    m.post(f"/api/moderation/reports/{rid}", json=dict(action="reopen"), headers=H)
    with flask_app.app_context():
        reports_api.apply_to_area("t1", area)
        assert "1-2" not in R.GEO_FX                                  # back to pending: effect removed
    R.GEO_FX.clear()


def test_photo_upload_is_sanitised_and_access_controlled(make_client, flask_app):
    a, b = users(make_client, 2)
    rid = a.post("/api/reports", json=body(), headers=H).get_json()["id"]
    bad = a.post(f"/api/reports/{rid}/photo", data=dict(photo=(io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"0" * 50), "x.png")), headers=H, content_type="multipart/form-data")
    assert bad.status_code == 400
    ok = a.post(f"/api/reports/{rid}/photo", data=dict(photo=(io.BytesIO(jpeg_bytes()), "p.jpg")), headers=H, content_type="multipart/form-data")
    assert ok.status_code == 200 and ok.get_json()["has_photo"]
    got = a.get(f"/api/reports/{rid}/photo")
    assert got.status_code == 200 and got.mimetype == "image/jpeg" and b"Exif" not in got.data and b"GPSDATA" not in got.data
    assert b.get(f"/api/reports/{rid}/photo").status_code == 404          # pending: only the author (and moderators) can see it
    with flask_app.app_context():
        name = db.session.get(models.SafetyReport, rid).photo
        path = os.path.join(reports_api.upload_dir(), name)
        assert os.path.exists(path)
    assert a.delete("/api/account", json=dict(password="walkSafe123"), headers=H).status_code == 200
    assert not os.path.exists(path)                                        # photo removed with the account


def test_categories_endpoint_lists_all_ten(client):
    d = client.get("/api/reports/categories").get_json()
    assert len(d["categories"]) == 10 and d["confirms_needed"] == 3 and "crime" in d["disclaimer"]
