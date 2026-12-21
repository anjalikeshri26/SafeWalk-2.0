import os, sys, tempfile
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(_tmp, "test.db").replace("\\", "/")
os.environ["SECRET_KEY"] = "test-secret-key"
for k in ("TWILIO_SID", "TWILIO_TOKEN", "TWILIO_FROM", "SMTP_HOST"):
    os.environ.pop(k, None)

import app as app_module  # noqa: E402
import ratelimit  # noqa: E402
from extensions import db  # noqa: E402

H = {"X-SafeWalk": "1"}


@pytest.fixture()
def flask_app():
    app_module.app.config["TESTING"] = True
    with app_module.app.app_context():
        db.drop_all(); db.create_all()
    ratelimit.reset()
    app_module.HITS.clear()
    return app_module.app


@pytest.fixture()
def client(flask_app):
    with flask_app.test_client() as c:
        yield c


def payload(email="asha@example.com", phone="9876543210", contact_phone="9123456780"):
    return dict(name="Asha Roy", email=email, phone=phone, password="walkSafe123", confirm="walkSafe123",
                contacts=[dict(name="Mum", phone=contact_phone, relationship="parent")],
                codeword=dict(phrase="Bluebird", variants=["blue bird"], samples=3),
                home=dict(label="Home", name="Park Street", lat=22.5535, lon=88.3525), office=None, remember=True)


@pytest.fixture()
def make_client(flask_app):
    def make(email="asha@example.com", phone="9876543210", contact_phone="9123456780"):
        c = flask_app.test_client()
        r = c.post("/api/auth/register", json=payload(email, phone, contact_phone))
        assert r.status_code == 201, r.get_json()
        return c
    return make
