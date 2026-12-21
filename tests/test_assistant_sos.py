import json
import pytest
from conftest import H
import assistant_api as A, models
from extensions import db


@pytest.fixture(autouse=True)
def reset(monkeypatch):
    monkeypatch.setattr(A, "call_llm", None)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)


def say(c, text, **k):
    return c.post("/api/assistant", json=dict(text=text, **k), headers=H)


def test_status_and_login_required(client, make_client):
    assert client.get("/api/assistant/status").get_json()["ai"] is False
    assert client.post("/api/assistant", json=dict(text="hi")).status_code == 401
    c = make_client()
    r = say(c, "take me home")
    assert r.status_code == 503 and r.get_json()["configured"] is False                   # no key: clear error, client falls back to local rules


def test_actions_are_whitelisted_and_validated(make_client, monkeypatch):
    c = make_client()
    out = {"reply": "Let me check.", "action": {"type": "nearest", "args": {"kind": "Hospital", "x": "<script>"}}, "emergency": False}
    monkeypatch.setattr(A, "call_llm", lambda msgs: json.dumps(out))
    d = say(c, "where is the nearest hospital").get_json()
    assert d["action"] == {"type": "nearest", "args": {"kind": "hospital"}} and d["sid"]
    for bad in ({"type": "delete_account", "args": {}}, {"type": "nearest", "args": {"kind": "casino"}}, {"type": "go_saved", "args": {}}):
        monkeypatch.setattr(A, "call_llm", lambda msgs, b=bad: json.dumps({"reply": "ok", "action": b}))
        assert say(c, "x").get_json()["action"] is None
    monkeypatch.setattr(A, "call_llm", lambda msgs: "I am not JSON at all")
    assert "didn't catch" in say(c, "x").get_json()["reply"]


def test_emergency_flag_and_prompt_contains_rules_not_secrets(make_client, monkeypatch):
    c = make_client(); seen = {}
    monkeypatch.setattr(A, "call_llm", lambda msgs: seen.update(m=msgs) or json.dumps({"reply": "Stay calm. SOS is ready.", "action": None, "emergency": True}))
    d = say(c, "someone is following me", history=[{"role": "user", "content": "hi"}] * 20, context=dict(lang="en", places=["Home", "Office"], walking=True)).get_json()
    assert d["emergency"] is True
    msgs = seen["m"]
    assert len(msgs) == 8 and "NEVER invent" in msgs[0]["content"] and "Home, Office" in msgs[0]["content"]     # history trimmed to 6 + system + user
    assert "+91" not in json.dumps(msgs)                                                                           # no phone numbers or contacts are sent to the model


def test_assistant_failure_is_reported_not_faked(make_client, monkeypatch):
    c = make_client()
    def boom(m): raise RuntimeError("down")
    monkeypatch.setattr(A, "call_llm", boom)
    assert say(c, "hello").status_code == 503


def test_session_metadata_only(make_client, monkeypatch, flask_app):
    c = make_client()
    monkeypatch.setattr(A, "call_llm", lambda m: json.dumps({"reply": "ok", "action": None}))
    sid = say(c, "a").get_json()["sid"]; assert say(c, "b", sid=sid).get_json()["sid"] == sid
    with flask_app.app_context():
        s = db.session.get(models.VoiceAssistantSession, sid)
        assert s.turns == 2 and not hasattr(s, "text")


def test_safest_time_is_computed_not_generated(client, monkeypatch):
    nodes = {"1": [22.5535, 88.3500], "2": [22.5535, 88.3550], "3": [22.5535, 88.3600]}
    area = dict(nodes=nodes, edges=[dict(key="1-2", a=1, b=2, light=.2, foot=.9, shops=.8, len=500), dict(key="2-3", a=2, b=3, light=.2, foot=.9, shops=.8, len=500)])
    monkeypatch.setattr(A, "area_containing", lambda la, lo: ("x", area) if la > 22 else (None, None))
    monkeypatch.setattr(A, "safety", lambda e, h: 80 if 8 <= h <= 18 else 30)
    d = client.get("/api/assistant/safest-time?lat=22.5535&lon=88.3550&name=Ruby%20Bus%20Stand").get_json()
    assert d["ok"] and len(d["hours"]) == 24 and d["hours"][12] == 80 and d["hours"][2] == 30
    assert "estimates" in d["summary"] and "Ruby Bus Stand" in d["summary"] and "no verified community reports" in d["summary"]
    assert d["best"]["score"] > d["worst"]["score"]
    far = client.get("/api/assistant/safest-time?lat=10&lon=10").get_json()
    assert far["ok"] is False and "don't have street data" in far["summary"]
    assert client.get("/api/assistant/safest-time?lat=999&lon=1").status_code == 400


def test_sos_messages_and_logging(make_client, monkeypatch, flask_app):
    import app as appm
    sent = []
    monkeypatch.setattr(appm, "SMS_ON", True); monkeypatch.setattr(appm, "send_sms", lambda to, body: sent.append((to, body)) or "sent")
    c = make_client()
    r = c.post("/api/sos", json=dict(kind="codeword", lat=22.5535, lon=88.3525, at="2026-12-02T10:00:00Z", tz=-330, phones=["+919999999999"]))
    d = r.get_json()
    assert d["status"] == "sent" and d["sent"] == 1 and d["alert_id"] and sent[0][0] == "+919123456780"          # stored contact, not the client's number
    for need in ("EMERGENCY! I need help.", "emergency codeword has been activated", "https://maps.google.com/?q=22.55350,88.35250", "15:30", "Please contact me immediately."):
        assert need in sent[0][1]
    d2 = c.post("/api/sos", json=dict(kind="button", lat=22.5, lon=88.3, at="2026-12-02T10:00:00Z", tz=0)).get_json()
    assert "SafeWalk SOS: I need immediate help." in d2["message"] and "My emergency was triggered at" in d2["message"]
    hist = c.get("/api/sos/history").get_json()
    assert [h["source"] for h in hist] == ["button", "codeword"] and hist[0]["status"] == "sent"


def test_sos_without_provider_is_honest_demo(make_client, monkeypatch):
    import app as appm
    monkeypatch.setattr(appm, "SMS_ON", False)
    c = make_client()
    d = c.post("/api/sos", json=dict(kind="location", lat=22.5, lon=88.3)).get_json()
    assert d["mode"] == "link" and d["status"] == "demo" and d["sent"] == 0 and "sharing my location" in d["message"]
    assert c.get("/api/sos/history").get_json()[0]["status"] == "demo"            # never recorded as sent


def test_sos_history_is_private(make_client, monkeypatch):
    import app as appm
    monkeypatch.setattr(appm, "SMS_ON", False)
    a = make_client("a@example.com", "9000000001", "9100000001"); b = make_client("b@example.com", "9000000002", "9100000002")
    a.post("/api/sos", json=dict(kind="button", lat=22.5, lon=88.3))
    assert b.get("/api/sos/history").get_json() == [] and len(a.get("/api/sos/history").get_json()) == 1
    assert a.get("/api/sos/history").status_code == 200
