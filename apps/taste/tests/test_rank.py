from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

def test_rank_returns_input_order_with_unit_scores():
    payload = {
        "candidates": [
            {"song_id": "1"},
            {"song_id": "2"},
            {"song_id": "3"},
        ],
        "context": {"mood": "test"},
    }
    r = client.post("/rank", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert body["ordered"] == ["1", "2", "3"]
    assert body["scores"] == [1.0, 1.0, 1.0]
    assert body["explanations"] == ["", "", ""]

def test_rank_accepts_empty_candidates():
    r = client.post("/rank", json={"candidates": [], "context": {}})
    assert r.status_code == 200
    assert r.json() == {"ordered": [], "scores": [], "explanations": []}
