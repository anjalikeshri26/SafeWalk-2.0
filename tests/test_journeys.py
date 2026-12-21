from conftest import H
import models
from extensions import db


def start(c, **k):
    body = dict(dict(mode="gps", origin=dict(lat=22.55, lon=88.35, label="Park St"), destination=dict(lat=22.56, lon=88.36, label="College"),
                     route=[[22.55, 88.35], [22.555, 88.355], [22.56, 88.36]], route_meters=1500, route_safety=62), **k)
    return c.post("/api/journeys", json=body, headers=H)


def test_requires_login_and_csrf(client, make_client):
    assert client.post("/api/journeys", json={}).status_code == 401
    c = make_client()
    assert c.post("/api/journeys", json={}).status_code == 403
    assert start(c).status_code == 201


def test_journey_lifecycle_and_history(make_client):
    c = make_client()
    j = start(c).get_json()
    assert j["status"] == "active" and j["origin"] == "Park St" and j["route_meters"] == 1500
    e = c.post(f"/api/journeys/{j['id']}/events", json=dict(kind="deviation", lat=22.551, lon=88.351, distance_m=82.4, message="Left route"), headers=H)
    assert e.status_code == 201 and e.get_json()["distance_m"] == 82.4
    assert c.post(f"/api/journeys/{j['id']}/events", json=dict(kind="bogus"), headers=H).status_code == 400
    r = c.post(f"/api/journeys/{j['id']}/events/{e.get_json()['id']}/response", json=dict(response="intentional"), headers=H)
    assert r.get_json()["response"] == "intentional" and r.get_json()["at"]
    assert c.post(f"/api/journeys/{j['id']}/events/{e.get_json()['id']}/response", json=dict(response="maybe"), headers=H).status_code == 400
    done = c.post(f"/api/journeys/{j['id']}/end", json=dict(status="completed"), headers=H).get_json()
    assert done["status"] == "completed" and done["ended_at"] and done["deviations"] == 1
    assert c.post(f"/api/journeys/{j['id']}/end", json=dict(status="sos"), headers=H).get_json()["status"] == "completed"   # already closed
    hist = c.get("/api/journeys").get_json()
    assert len(hist) == 1 and hist[0]["deviations"] == 1
    d = c.get(f"/api/journeys/{j['id']}").get_json()
    assert len(d["route"]) == 3 and d["event_list"][0]["kind"] == "deviation"


def test_starting_a_new_walk_closes_the_old_one(make_client):
    c = make_client()
    a = start(c).get_json()["id"]; b = start(c).get_json()["id"]
    hist = {j["id"]: j["status"] for j in c.get("/api/journeys").get_json()}
    assert hist[a] == "cancelled" and hist[b] == "active"


def test_bad_route_points_are_dropped(make_client, flask_app):
    c = make_client()
    jid = start(c, route=[[22.55, 88.35], [999, 0], "junk", [22.56]]).get_json()["id"]
    assert c.get(f"/api/journeys/{jid}").get_json()["route"] == [[22.55, 88.35]]


def test_journeys_are_private(make_client):
    a = make_client("a@example.com", "9000000001", "9100000001"); b = make_client("b@example.com", "9000000002", "9100000002")
    jid = start(a).get_json()["id"]
    assert b.get(f"/api/journeys/{jid}").status_code == 404
    assert b.post(f"/api/journeys/{jid}/events", json=dict(kind="deviation"), headers=H).status_code == 404
    assert b.post(f"/api/journeys/{jid}/end", json=dict(status="completed"), headers=H).status_code == 404
    assert b.get("/api/journeys").get_json() == []


def test_notifications_follow_user_settings(make_client):
    c = make_client()
    jid = start(c).get_json()["id"]
    c.post(f"/api/journeys/{jid}/events", json=dict(kind="deviation", message="Left route"), headers=H)
    c.post(f"/api/journeys/{jid}/events", json=dict(kind="gps_weak", message="weak"), headers=H)       # never creates a notification
    n = c.get("/api/notifications").get_json()
    assert [x["kind"] for x in n] == ["deviation"] and not n[0]["read"]
    c.put("/api/settings", json=dict(notify_unsafe_zone=False), headers=H)
    c.post(f"/api/journeys/{jid}/events", json=dict(kind="unsafe", message="x"), headers=H)
    assert len(c.get("/api/notifications").get_json()) == 1
    c.post("/api/notifications/read", headers=H)
    assert c.get("/api/notifications?unread=1").get_json() == []


def test_new_voice_setting_defaults_on_and_validates(make_client):
    c = make_client()
    assert c.get("/api/settings").get_json()["voice_alerts"] is True
    assert c.put("/api/settings", json=dict(voice_alerts=False, dev_threshold_m=60), headers=H).get_json()["voice_alerts"] is False
    assert c.put("/api/settings", json=dict(voice_alerts="no"), headers=H).status_code == 400


def test_deleting_account_removes_journeys(make_client, flask_app):
    c = make_client()
    jid = start(c).get_json()["id"]
    c.post(f"/api/journeys/{jid}/events", json=dict(kind="deviation"), headers=H)
    assert c.delete("/api/account", json=dict(password="walkSafe123"), headers=H).status_code == 200
    with flask_app.app_context():
        assert all(m.query.count() == 0 for m in (models.Journey, models.RouteDeviation, models.Notification))
