"""Pure-logic tests for reporting.py (no database needed)."""
import struct
from datetime import datetime, timedelta
import reporting as R

NOW = datetime(2026, 11, 29, 12)
NODES = {"1": [22.5500, 88.3500], "2": [22.5500, 88.3520], "3": [22.5600, 88.3520]}   # 1-2 is ~205 m, 2-3 is ~1.1 km north
EDGES = [dict(key="1-2", a=1, b=2), dict(key="2-3", a=2, b=3)]
IDX = R.EdgeIndex(NODES, EDGES)


def rep(**k):
    return dict(dict(lat=22.5500, lon=88.3505, category="broken_streetlight", severity="medium", verified_by="moderator", occurred=NOW), **k)


def test_weights():
    assert R.weight("medium", "moderator", 0) == 1.0
    assert abs(R.weight("high", "community", 0) - 1.2) < 1e-9
    assert abs(R.weight("medium", "moderator", 45) - .5) < 1e-9
    assert R.weight("medium", "moderator", 181) == 0 and R.weight("medium", None, 0) == 0 and R.weight("bogus", "moderator", 0) == 0


def test_segment_distance():
    k = 111320 * 0.9238
    assert 9.5 < R.seg_dist_m(22.55 + 10 / 110540, 88.35 + 50 / k, 22.55, 88.35, 22.55, 88.35 + 100 / k) < 10.5
    assert R.seg_dist_m(22.55, 88.34, 22.55, 88.35, 22.55, 88.351) > 900


def test_effects_only_for_verified_recent_nearby():
    fx = R.edge_effects(IDX, [rep()], NOW)
    assert set(fx) == {"1-2"} and abs(fx["1-2"][0] + .35) < 1e-6 and fx["1-2"][1] == 0
    assert R.edge_effects(IDX, [rep(verified_by=None)], NOW) == {}                       # unverified reports never move scores
    assert R.edge_effects(IDX, [rep(occurred=NOW - timedelta(days=200))], NOW) == {}      # too old
    assert abs(R.edge_effects(IDX, [rep(occurred=NOW - timedelta(days=45))], NOW)["1-2"][0] + .175) < 1e-6
    assert R.edge_effects(IDX, [rep(severity="high")] * 5, NOW)["1-2"][0] == -R.MAX_PENALTY   # capped
    assert -.35 < R.edge_effects(IDX, [rep(lat=22.5500 + 30 / 110540)], NOW)["1-2"][0] < -.1  # fades with distance
    assert R.edge_effects(IDX, [rep(lat=22.5500 + 80 / 110540)], NOW) == {}                   # beyond 60 m


def test_foot_and_light_categories():
    fx = R.edge_effects(IDX, [rep(category="harassment")], NOW)["1-2"]
    assert fx[0] < 0 and fx[1] < 0
    assert R.edge_effects(IDX, [rep(category="accident_obstruction")], NOW)["1-2"][0] == 0


def test_time_parsing():
    n = datetime(2026, 11, 29, 12)
    assert R.parse_when("2026-11-29T11:00:00Z", n)[0] == datetime(2026, 11, 29, 11)
    assert R.parse_when("2026-11-29T17:30:00+05:30", n)[0] == datetime(2026, 11, 29, 12, 0)
    assert R.parse_when("2026-11-29T13:00:00Z", n)[1] and R.parse_when("2026-10-01T00:00:00Z", n)[1] and R.parse_when("junk", n)[1]


def test_spam_url_text():
    assert R.looks_like_spam("aaaaaaaaaaaaaaaaaa") and R.looks_like_spam("see http://a.com and http://b.com")
    assert not R.looks_like_spam("The street light near the temple gate has been out for a week.")
    assert R.valid_http_url("https://example.com/x") and not R.valid_http_url("javascript:alert(1)") and not R.valid_http_url("https://a b.com")
    assert R.clean_text("  a\r\n\n\n\n b  ", 50) == "a\n\nb"


def _seg(m, payload):
    return bytes([0xFF, m]) + struct.pack(">H", len(payload) + 2) + payload


def _jpeg():
    sof = _seg(0xC0, b"\x08" + struct.pack(">HH", 64, 64) + b"\x01\x01\x11\x00")
    return (b"\xff\xd8" + _seg(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00") + _seg(0xE1, b"Exif\x00\x00GPSLATLON") + _seg(0xFE, b"my phone")
            + sof + _seg(0xDA, b"\x01\x01\x00\x00\x3f\x00") + b"\x12\x34\x56\xff\xd9")


def test_jpeg_sanitiser_strips_metadata():
    clean = R.sanitize_jpeg(_jpeg())
    assert clean and b"Exif" not in clean and b"GPS" not in clean and b"my phone" not in clean
    assert b"JFIF" in clean and b"\x12\x34\x56" in clean and clean.endswith(b"\xff\xd9")


def test_jpeg_sanitiser_rejects_non_jpeg():
    assert R.sanitize_jpeg(b"\x89PNG\r\n\x1a\n") is None and R.sanitize_jpeg(b"") is None
    assert R.sanitize_jpeg(b"\xff\xd8\xff\xd9") is None and R.sanitize_jpeg(_jpeg()[:30]) is None
