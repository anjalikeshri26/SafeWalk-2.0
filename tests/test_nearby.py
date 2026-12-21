import pytest
import nearby_api as N

ELS = [
    {"type": "node", "id": 1, "lat": 22.5560, "lon": 88.3520, "tags": {"amenity": "hospital", "name": "Ruby General", "phone": "+91 33 2222 3333", "emergency": "yes", "addr:street": "Park St", "addr:housenumber": "12"}},
    {"type": "way", "id": 2, "center": {"lat": 22.5600, "lon": 88.3600}, "tags": {"healthcare": "hospital", "name": "City Care", "phone": "call us <b>"}},
    {"type": "node", "id": 3, "lat": 22.5550, "lon": 88.3530, "tags": {"amenity": "police", "name": "Park Street PS"}},
    {"type": "node", "id": 5, "lat": 22.5700, "lon": 88.3700, "tags": {"amenity": "pharmacy", "name": "Medico"}},
    {"type": "relation", "id": 6, "tags": {"amenity": "hospital", "name": "No geometry"}},
]
Q = "/api/nearby?lat=22.5535&lon=88.3525"


@pytest.fixture(autouse=True)
def fake_overpass(monkeypatch):
    N._CACHE.clear()
    calls = []
    monkeypatch.setattr(N, "overpass", lambda q: calls.append(q) or ELS)
    return calls


def test_no_account_needed_and_sorted_by_distance(client):
    r = client.get(Q + "&type=hospital")
    assert r.status_code == 200
    d = r.get_json()
    assert [x["name"] for x in d["results"]] == ["Ruby General", "City Care"] and d["source"] == "osm"
    assert d["results"][0]["distance_m"] < d["results"][1]["distance_m"]


def test_only_real_data_is_returned_nothing_invented(client):
    d = {x["name"]: x for x in client.get(Q + "&type=hospital").get_json()["results"]}
    assert d["Ruby General"]["phone"] == "+91 33 2222 3333" and d["Ruby General"]["address"] == "12 Park St" and d["Ruby General"]["has_emergency"] is True
    assert d["City Care"]["phone"] is None and d["City Care"]["address"] is None          # junk phone text is dropped, no address guessed
    assert "opening_hours" not in d["Ruby General"] and "No geometry" not in d


def test_types_and_groups(client):
    assert [x["name"] for x in client.get(Q + "&type=police").get_json()["results"]] == ["Park Street PS"]
    assert [x["name"] for x in client.get(Q + "&type=pharmacy").get_json()["results"]] == ["Medico"]
    kinds = {x["kind"] for x in client.get(Q + "&type=emergency").get_json()["results"]}
    assert kinds == {"hospital", "police"}


def test_validation(client):
    assert client.get("/api/nearby").status_code == 400
    assert client.get("/api/nearby?lat=999&lon=0").status_code == 400
    assert client.get(Q + "&type=bar").status_code == 400
    assert client.get(Q + "&radius=abc").status_code == 400


def test_query_is_built_from_validated_numbers_only(client, fake_overpass):
    client.get(Q + "&type=hospital&radius=99999")
    q = fake_overpass[0]
    assert "around:5000" in q and '["amenity"="hospital"]' in q and "22.553500" in q


def test_results_are_cached_but_distance_is_remeasured(client, fake_overpass):
    a = client.get("/api/nearby?lat=22.5532&lon=88.3525&type=hospital").get_json()          # both positions round to the same ~110 m cache cell
    b = client.get("/api/nearby?lat=22.5534&lon=88.3525&type=hospital").get_json()
    assert len(fake_overpass) == 1 and b["cached"] is True
    assert a["results"][0]["distance_m"] != b["results"][0]["distance_m"]


def test_falls_back_to_loaded_area_then_to_a_clear_error(client, monkeypatch):
    def boom(q): raise RuntimeError("busy")
    monkeypatch.setattr(N, "overpass", boom)
    r = client.get(Q + "&type=hospital")
    assert r.status_code == 503 and "112" in r.get_json()["error"]                           # no fallback available: honest error, points to 112
    area = {"spots": [[22.5540, 88.3530, "hospital", "Cached Hospital", ""], [22.5541, 88.3531, "pharmacy", "", ""], [22.7, 88.5, "hospital", "Too far", ""]]}
    monkeypatch.setattr(N, "area_by_id", lambda aid: area if aid == "abc" else None)
    d = client.get(Q + "&type=hospital&aid=abc").get_json()
    assert d["source"] == "area_cache" and [x["name"] for x in d["results"]] == ["Cached Hospital"] and d["results"][0]["phone"] is None and "unavailable" in d["note"]


def test_rate_limited(client):
    for _ in range(200):
        assert client.get(Q + "&type=hospital").status_code == 200
    assert client.get(Q + "&type=hospital").status_code == 429
