"""Presence engine behaviour: transitions, sessions, server-side heartbeat expiry."""
import os

from sqlalchemy import create_engine, text

from app.background import sweep_once


def H(tok, org):
    return {"authorization": f"Bearer {tok}", "X-Organization-Id": str(org)}


def test_state_machine_and_sessions(client, world):
    A = world["A"]
    h = H(A["hr"], A["org"])
    assert client.post("/api/v1/me/attendance/break-start", headers=h).status_code == 409   # not clocked in
    assert client.post("/api/v1/me/attendance/clock-in", headers=h).json()["state"] == "CLOCKED_IN"
    assert client.post("/api/v1/me/attendance/clock-in", headers=h).status_code == 409     # double clock-in
    assert client.post("/api/v1/me/attendance/active", headers=h).json()["state"] == "WORKING"
    assert client.post("/api/v1/me/attendance/idle", headers=h).json()["state"] == "IDLE"
    assert client.post("/api/v1/me/attendance/break-start", json={"kind": "lunch"}, headers=h).json()["state"] == "ON_BREAK"
    assert client.post("/api/v1/me/attendance/break-end", headers=h).json()["state"] == "WORKING"
    today = client.get("/api/v1/me/attendance/today", headers=h).json()
    assert len(today["sessions"]) == 1 and today["sessions"][0]["clock_out"] is None
    assert len(today["breaks"]) == 1 and today["breaks"][0]["ended_at"]
    assert client.post("/api/v1/me/attendance/clock-out", headers=h).json()["state"] == "CLOCKED_OUT"
    today = client.get("/api/v1/me/attendance/today", headers=h).json()
    assert today["sessions"][0]["clock_out"]
    act = client.get("/api/v1/me/activity", headers=h).json()
    assert act["policy"]["config"]["screenshots"] is False and len(act["events"]) >= 6


def test_heartbeat_expiry_marks_away_then_reconnect(client, world):
    A = world["A"]
    h = H(A["owner"], A["org"])
    client.post("/api/v1/me/attendance/clock-in", headers=h)
    eid = client.get("/api/v1/me/context", headers=h).json()["employee_id"]
    eng = create_engine(os.environ["DATABASE_URL_PLATFORM"])
    with eng.begin() as c:
        c.execute(text("UPDATE presence_states SET last_heartbeat_at = now() - interval '5 minutes' WHERE employee_profile_id = :e"), {"e": eid})
    sweep_once()
    assert client.get("/api/v1/me/attendance/today", headers=h).json()["state"] == "AWAY"
    assert client.post("/api/v1/me/attendance/heartbeat", headers=h).json()["state"] == "WORKING"


def test_client_cannot_send_server_only_events(client, world):
    A = world["A"]
    import json
    from conftest import sign
    body = json.dumps({"events": [{"client_event_id": "srv1", "type": "employee.device_disconnected", "meta": {}}]}).encode()
    r = client.post("/agent/v1/events", content=body, headers=sign(A["key"], A["device_id"], "POST", "/agent/v1/events", body))
    assert r.json()["results"][0]["code"] == "UNKNOWN_EVENT"


def test_layout_edit_and_desk_assignment(client, world):
    B = world["B"]
    h = H(B["owner"], B["org"])
    scene = client.get("/api/v1/office/scene", headers=h).json()
    lay = scene["layout"]
    lay["items"].append({"t": "desk", "ref": "NEW-1", "x": 5, "z": -6, "h": 0, "kind": "bench"})
    r = client.put("/api/v1/office/layout", json={"layout": lay, "base_version": scene["floor"]["version"]}, headers=h)
    assert r.status_code == 200
    assert client.put("/api/v1/office/layout", json={"layout": lay, "base_version": scene["floor"]["version"]}, headers=h).status_code == 409
    emp = B["emps"]["mkt@b.vctest.io"]["id"]
    assert client.put(f"/api/v1/employees/{emp}/desk", json={"desk_ref": "NEW-1"}, headers=h).status_code == 200
    scene = client.get("/api/v1/office/scene", headers=h).json()
    assert any(d["ref"] == "NEW-1" and d["employee_id"] == emp for d in scene["desks"])
