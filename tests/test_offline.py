from conftest import H


def test_service_worker_and_manifest_are_served_from_the_root(client):
    r = client.get("/sw.js")
    assert r.status_code == 200 and r.headers["Service-Worker-Allowed"] == "/" and "javascript" in r.mimetype and r.headers["Cache-Control"] == "no-cache"
    assert client.get("/static/manifest.webmanifest").status_code == 200 and client.get("/static/icons/icon-192.png").status_code == 200


def test_sos_report_requires_login_and_csrf(client, make_client):
    assert client.post("/api/sos/report", json=dict(status="dev_sent")).status_code == 401
    assert make_client().post("/api/sos/report", json=dict(status="dev_sent")).status_code == 403


def test_native_alert_status_is_recorded_exactly_as_reported(make_client):
    c = make_client()
    for st, sent in (("dev_sent", 2), ("delivered", 2), ("opened", 0), ("dev_fail", 0), ("queued", 0)):
        r = c.post("/api/sos/report", json=dict(kind="codeword", status=st, lat=22.5, lon=88.3, recipients=2, sent=sent, message="m"), headers=H)
        assert r.status_code == 201 and r.get_json()["status"] == st
    hist = c.get("/api/sos/history").get_json()
    assert [h["status"] for h in hist] == ["queued", "dev_fail", "opened", "delivered", "dev_sent"] and hist[0]["source"] == "codeword"


def test_sos_report_validation(make_client):
    c = make_client()
    assert c.post("/api/sos/report", json=dict(status="sent"), headers=H).status_code == 400          # a client can never claim 'sent'
    assert c.post("/api/sos/report", json=dict(status="bogus"), headers=H).status_code == 400
    c.post("/api/sos/report", json=dict(status="opened", kind="nonsense", lat=999, lon=1, recipients=500, sent=900), headers=H)
    h = c.get("/api/sos/history").get_json()[0]
    assert h["source"] == "button" and h["lat"] is None and h["recipients"] == 20 and h["sent"] == 20


def test_native_reports_are_private(make_client):
    a = make_client("a@example.com", "9000000001", "9100000001"); b = make_client("b@example.com", "9000000002", "9100000002")
    a.post("/api/sos/report", json=dict(status="dev_sent", recipients=1, sent=1), headers=H)
    assert b.get("/api/sos/history").get_json() == [] and len(a.get("/api/sos/history").get_json()) == 1
