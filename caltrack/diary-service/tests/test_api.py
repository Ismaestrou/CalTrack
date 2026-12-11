"""API tests against a real PostgreSQL database (DATABASE_URL). Skipped when it is not set."""

import os
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="DATABASE_URL not set")

USER = str(uuid.uuid4())
OTHER = str(uuid.uuid4())


@pytest.fixture(scope="module")
def client():
    os.environ.pop("INTERNAL_TOKEN", None)
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        yield c
        c.delete(f"/users/{USER}/data")
        c.delete(f"/users/{OTHER}/data")


def h(user=USER):
    return {"X-User-Id": user}


def test_requires_user(client):
    r = client.get("/food-logs")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "UNAUTHORIZED"


def test_food_log_crud_and_dashboard(client):
    r = client.post("/goals", json={"target_calories": 2000, "target_protein_g": 100}, headers=h())
    assert r.status_code == 201

    body = {
        "product_id": 7,
        "food_name": "Greek yoghurt",
        "portion_grams": 150,
        "meal_type": "breakfast",
        "kcal_100g": 97,
        "protein_100g": 9,
        "carbs_100g": 4,
        "fat_100g": 5,
        "logged_at": "2026-12-09T08:30:00+01:00",
    }
    r = client.post("/food-logs", json=body, headers=h())
    assert r.status_code == 201, r.text
    entry = r.json()
    assert entry["calories_kcal"] == 145.5
    assert entry["protein_g"] == 13.5

    r = client.patch(f"/food-logs/{entry['id']}", json={"portion_grams": 300}, headers=h())
    assert r.status_code == 200
    assert r.json()["calories_kcal"] == 291.0

    # Ownership: another user cannot see, edit or delete it.
    assert client.get(f"/food-logs/{entry['id']}", headers=h(OTHER)).status_code == 404
    assert client.patch(f"/food-logs/{entry['id']}", json={"portion_grams": 1}, headers=h(OTHER)).status_code == 404
    assert client.delete(f"/food-logs/{entry['id']}", headers=h(OTHER)).status_code == 404

    r = client.get("/food-logs", params={"date": "2026-12-09", "tz": "Europe/Madrid"}, headers=h())
    assert [e["id"] for e in r.json()] == [entry["id"]]

    r = client.get("/dashboard/today", params={"date": "2026-12-09", "tz": "Europe/Madrid"}, headers=h())
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["totals"]["calories_kcal"] == 291.0
    assert d["remaining_kcal"] == 1709.0
    assert d["entries_count"] == 1
    assert d["by_meal"]["breakfast"]["calories_kcal"] == 291.0
    assert len(d["history"]) == 7

    r = client.post("/dashboard/today", json={"date": "2026-12-08", "tz": "Europe/Madrid"}, headers=h())
    assert r.json()["entries_count"] == 0

    assert client.delete(f"/food-logs/{entry['id']}", headers=h()).status_code == 204
    assert client.get(f"/food-logs/{entry['id']}", headers=h()).status_code == 404


def test_validation_errors(client):
    r = client.post(
        "/food-logs",
        json={"food_name": "x", "portion_grams": -5, "meal_type": "brunch", "kcal_100g": 50},
        headers=h(),
    )
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "VALIDATION_ERROR"
    fields = {d["field"] for d in err["details"]}
    assert {"portion_grams", "meal_type"} <= fields

    r = client.post(
        "/custom-foods",
        json={"food_name": "bad", "kcal_100g": 100, "protein_100g": 60, "carbs_100g": 60},
        headers=h(),
    )
    assert r.status_code == 422

    r = client.get("/dashboard/today", params={"tz": "Mars/Base"}, headers=h())
    assert r.status_code == 422


def test_custom_foods(client):
    r = client.post("/custom-foods", json={"food_name": "Homemade lentils", "kcal_100g": 116, "protein_100g": 9},
                    headers=h())
    assert r.status_code == 201
    food = r.json()
    r = client.get("/custom-foods", params={"q": "lent"}, headers=h())
    assert [f["id"] for f in r.json()] == [food["id"]]
    assert client.get("/custom-foods", headers=h(OTHER)).json() == []
    assert client.delete(f"/custom-foods/{food['id']}", headers=h()).status_code == 204
