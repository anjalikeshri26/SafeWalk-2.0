from conftest import H
import models
from extensions import db


def test_contacts_crud_limits_and_persistence(make_client, flask_app):
    c = make_client()
    mum = c.get("/api/contacts").get_json()[0]
    assert c.put(f"/api/contacts/{mum['id']}", json=dict(name="Mother"), headers=H).get_json()["name"] == "Mother"
    assert c.post("/api/contacts", json=dict(name="Dup", phone="9123456780"), headers=H).status_code == 409   # same number as Mum
    for i in range(4):
        assert c.post("/api/contacts", json=dict(name=f"F{i}", phone=f"90000000{i}0"), headers=H).status_code == 201
    assert c.post("/api/contacts", json=dict(name="Six", phone="9555555555"), headers=H).status_code == 409   # max 5
    assert c.delete(f"/api/contacts/{mum['id']}", headers=H).status_code == 200
    with flask_app.app_context():
        assert models.EmergencyContact.query.count() == 4


def test_cannot_delete_last_contact(make_client):
    c = make_client()
    cid = c.get("/api/contacts").get_json()[0]["id"]
    assert c.delete(f"/api/contacts/{cid}", headers=H).status_code == 409


def test_user_data_is_isolated(make_client):
    a = make_client("a@example.com", "9000000001", "9100000001")
    b = make_client("b@example.com", "9000000002", "9100000002")
    a_contact = a.get("/api/contacts").get_json()[0]["id"]
    a_loc = a.get("/api/locations").get_json()[0]["id"]
    assert [x["phone"] for x in b.get("/api/contacts").get_json()] == ["+919100000002"]
    assert b.put(f"/api/contacts/{a_contact}", json=dict(name="Hacked"), headers=H).status_code == 404
    assert b.delete(f"/api/contacts/{a_contact}", headers=H).status_code == 404
    assert b.put(f"/api/locations/{a_loc}", json=dict(label="Hacked"), headers=H).status_code == 404
    assert b.delete(f"/api/locations/{a_loc}", headers=H).status_code == 404
    assert a.get("/api/contacts").get_json()[0]["name"] == "Mum"


def test_locations_default_and_unique_home(make_client):
    c = make_client()
    assert c.post("/api/locations", json=dict(label="Home 2", kind="home", lat=22.6, lon=88.4), headers=H).status_code == 409
    o = c.post("/api/locations", json=dict(label="Office", kind="office", lat=22.56, lon=88.36, is_default=True), headers=H).get_json()
    g = c.post("/api/locations", json=dict(label="Gym", kind="custom", lat=22.57, lon=88.37), headers=H).get_json()
    c.put(f"/api/locations/{g['id']}", json=dict(is_default=True), headers=H)
    d = {l["label"]: l["is_default"] for l in c.get("/api/locations").get_json()}
    assert d == {"Home": False, "Office": False, "Gym": True}
    assert c.post("/api/locations", json=dict(label="X", kind="custom", lat=200, lon=0), headers=H).status_code == 400


def test_codeword_reenroll_and_validation(make_client):
    c = make_client()
    assert c.put("/api/codeword", json=dict(phrase="help"), headers=H).status_code == 400
    r = c.put("/api/codeword", json=dict(phrase="Golden Lantern", variants=["golden lantern", "gold lantern"], samples=3, trigger_mode="immediate"), headers=H)
    d = r.get_json()
    assert d["phrase"] == "golden lantern" and d["variants"] == ["gold lantern"] and d["trigger_mode"] == "immediate"
    assert c.put("/api/codeword", json=dict(enabled=False), headers=H).get_json()["phrase"] == "golden lantern"   # settings-only update keeps phrase


def test_settings_validation(make_client):
    c = make_client()
    assert c.put("/api/settings", json=dict(dev_threshold_m=5), headers=H).status_code == 400
    assert c.put("/api/settings", json=dict(nav_voice="yes"), headers=H).status_code == 400
    r = c.put("/api/settings", json=dict(dev_threshold_m=80, language="hi", is_admin=True), headers=H).get_json()
    assert r["dev_threshold_m"] == 80 and r["language"] == "hi" and "is_admin" not in r


def test_sos_uses_stored_contacts_not_client_numbers(make_client, monkeypatch):
    import app as appm
    sent = []
    monkeypatch.setattr(appm, "SMS_ON", True)
    monkeypatch.setattr(appm, "send_sms", lambda to, body: sent.append(to) or "sent")
    c = make_client()
    r = c.post("/api/sos", json=dict(phones=["+919999999999"], lat=22.5, lon=88.3))
    assert r.get_json()["mode"] == "sent" and sent == ["+919123456780"]


def test_anonymous_sos_still_works_as_before(client, monkeypatch):
    import app as appm
    sent = []
    monkeypatch.setattr(appm, "SMS_ON", True)
    monkeypatch.setattr(appm, "send_sms", lambda to, body: sent.append(to) or "sent")
    assert client.post("/api/sos", json=dict(phones=["+919999999999"])).get_json()["mode"] == "sent" and sent == ["+919999999999"]
    assert client.post("/api/sos", json=dict(phones=[])).status_code == 400


def test_delete_account_cascades(make_client, flask_app):
    c = make_client()
    assert c.delete("/api/account", json=dict(password="nope"), headers=H).status_code == 400
    assert c.delete("/api/account", json=dict(password="walkSafe123"), headers=H).status_code == 200
    with flask_app.app_context():
        assert all(m.query.count() == 0 for m in (models.User, models.EmergencyContact, models.SavedLocation, models.EmergencyCodeword, models.UserSettings))


def test_existing_routes_still_respond(client):
    assert client.get("/").status_code == 200
    assert client.get("/api/capabilities").get_json() == {"sms": False}
    assert client.get("/login").status_code == 200 and client.get("/register").status_code == 200
    assert client.get("/api/nope").status_code == 404
