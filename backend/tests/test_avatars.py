"""Realistic avatar catalog: policy filtering, modest wear always allowed, legacy documents mapped."""
from app.avatars import normalize_appearance, validate_appearance
from test_isolation import H


def test_policy_and_modest_wear(client, world):
    A = world["A"]
    own, emp = H(A["owner"], A["org"]), H(A["mkt_emp"], A["org"])
    pol = client.get("/api/v1/avatar-policy", headers=own).json()
    r = client.put("/api/v1/avatar-policy", json={**pol, "allowed_categories": ["BUSINESS"]}, headers=own)
    assert r.status_code == 200, r.text
    cat = client.get("/api/v1/avatar-catalog", headers=emp).json()
    assert "m_ghutra" not in cat["models"] and "f_abaya" in cat["models"] and "m_suit_navy" in cat["models"]
    cur = client.get("/api/v1/me/avatar", headers=emp).json()["appearance"]
    assert client.put("/api/v1/me/avatar", json={"appearance": {**cur, "gender": "MALE", "model": "m_ghutra"}}, headers=emp).status_code == 422
    assert client.put("/api/v1/me/avatar", json={"appearance": {**cur, "gender": "FEMALE", "model": "f_abaya"}}, headers=emp).status_code == 200
    assert client.put("/api/v1/avatar-policy", json={**pol, "default_male": "f_abaya"}, headers=own).status_code == 422
    assert client.put("/api/v1/avatar-policy", json=pol, headers=own).status_code == 200
    # office scene serves realistic documents
    scene = client.get("/api/v1/office/scene", headers=own).json()
    assert all(e["avatar"] is None or e["avatar"]["schema"] == "vc.avatar/2" for e in scene["employees"])


def test_legacy_documents_are_mapped():
    old = {"schema": "vc.avatar/1", "gender": "MALE", "skin": "#fff", "outfit": [{"item": "thobe_saudi"}, {"item": "shemagh"}]}
    assert normalize_appearance(old)["model"] == "m_shemagh"
    assert normalize_appearance({"schema": "vc.avatar/1", "gender": "FEMALE", "outfit": [{"item": "abaya_open"}]})["model"] == "f_abaya"
    assert validate_appearance(normalize_appearance(old), {}) == []
    assert validate_appearance({"schema": "vc.avatar/2", "gender": "MALE", "model": "m_ghutra", "skin": "x"}, {}) == ["unknown fields"]
