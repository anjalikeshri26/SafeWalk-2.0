import re
from conftest import H, payload
import auth, models
from extensions import db


def test_register_persists_everything_and_hashes_password(client, flask_app):
    r = client.post("/api/auth/register", json=payload())
    assert r.status_code == 201
    d = r.get_json()
    assert d["user"]["email"] == "asha@example.com"
    assert d["contacts"][0]["phone"] == "+919123456780"
    assert d["codeword"]["phrase"] == "bluebird" and d["codeword"]["variants"] == ["blue bird"]
    assert d["locations"][0]["kind"] == "home"
    with flask_app.app_context():
        u = models.User.query.one()
        assert "walkSafe123" not in u.password_hash and u.password_hash.startswith("pbkdf2:")
        assert models.EmergencyContact.query.count() == 1 and models.SavedLocation.query.count() == 1


def test_register_validation(client):
    bad = payload(); bad.update(name="A", email="nope", password="short", confirm="x", contacts=[], codeword=dict(phrase="help"), home=None)
    r = client.post("/api/auth/register", json=bad)
    assert r.status_code == 400
    f = r.get_json()["fields"]
    assert {"name", "email", "password", "contacts", "codeword", "home"} <= set(f)


def test_duplicate_email_case_insensitive(client):
    assert client.post("/api/auth/register", json=payload()).status_code == 201
    r = client.post("/api/auth/register", json=payload(email="ASHA@Example.com", phone="9000000001", contact_phone="9000000002"))
    assert r.status_code == 400 and "email" in r.get_json()["fields"]


def test_contact_cannot_be_own_number(client):
    r = client.post("/api/auth/register", json=payload(contact_phone="9876543210"))
    assert r.status_code == 400 and "contacts" in r.get_json()["fields"]


def test_login_logout_me(client):
    client.post("/api/auth/register", json=payload())
    client.post("/api/auth/logout", headers=H)
    assert client.get("/api/auth/me").get_json()["user"] is None
    assert client.post("/api/auth/login", json=dict(email="asha@example.com", password="wrong")).status_code == 401
    r = client.post("/api/auth/login", json=dict(email="ASHA@example.com", password="walkSafe123", remember=True))
    assert r.status_code == 200 and client.get("/api/auth/me").get_json()["user"]["name"] == "Asha Roy"
    assert client.post("/api/auth/logout", headers=H).status_code == 200
    assert client.get("/api/auth/me").get_json()["user"] is None


def test_login_rate_limited(client):
    for _ in range(8):
        client.post("/api/auth/login", json=dict(email="x@example.com", password="bad"))
    assert client.post("/api/auth/login", json=dict(email="x@example.com", password="bad")).status_code == 429


def test_protected_endpoints_need_login_and_csrf_header(client, make_client):
    assert client.get("/api/contacts").status_code == 401
    c = make_client()
    assert c.post("/api/contacts", json=dict(name="Dad", phone="9111111111")).status_code == 403          # no X-SafeWalk header
    assert c.post("/api/contacts", json=dict(name="Dad", phone="9111111111"), headers={**H, "Origin": "https://evil.example"}).status_code == 403
    assert c.post("/api/contacts", json=dict(name="Dad", phone="9111111111"), headers=H).status_code == 201


def test_password_reset_flow_is_single_use(client, monkeypatch):
    sent = {}
    monkeypatch.setattr(auth, "send_mail", lambda to, subj, body: sent.update(to=to, body=body) or "console")
    client.post("/api/auth/register", json=payload())
    assert client.post("/api/auth/forgot", json=dict(email="nobody@example.com")).status_code == 200   # same answer for unknown emails
    assert not sent
    client.post("/api/auth/forgot", json=dict(email="asha@example.com"))
    token = re.search(r"reset=(\S+)", sent["body"]).group(1)
    assert client.post("/api/auth/reset", json=dict(token=token, password="weak")).status_code == 400
    assert client.post("/api/auth/reset", json=dict(token=token, password="newPass456")).status_code == 200
    assert client.post("/api/auth/reset", json=dict(token=token, password="another789")).status_code == 400   # already used
    assert client.post("/api/auth/login", json=dict(email="asha@example.com", password="newPass456")).status_code == 200
    assert client.post("/api/auth/reset", json=dict(token="garbage", password="newPass456")).status_code == 400
