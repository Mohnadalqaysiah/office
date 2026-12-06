"""The 20 tenant-isolation tests from TENANT_ISOLATION.md §9. Multi-tenancy is not complete unless all pass."""
import base64
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from starlette.websockets import WebSocketDisconnect

from app.models import TENANT_TABLES
from conftest import PW, invite_and_accept, login, sign

APP_URL = os.environ["DATABASE_URL_APP"]


def H(tok, org):
    return {"authorization": f"Bearer {tok}", "X-Organization-Id": str(org)}


def platform_token(client):
    r = client.post("/platform/v1/auth/login", json={"email": "admin@vcompany.app", "password": "ChangeMe-Admin-2026"})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


# T1 ---------------------------------------------------------------------------------------------
def test_T1_every_get_route_rejects_other_tenant_ids(client, world):
    A, B = world["A"], world["B"]
    b_ids = [e["id"] for e in B["emps"].values()] + list(B["depts"].values()) + [B["pending_invite"], B["device_id"]]
    spec = client.get("/api/v1/openapi.json").json()
    routes = [p for p, ops in spec["paths"].items() if "get" in ops and "{" in p and p.startswith("/api/v1")]
    assert routes, "no parameterised routes found"
    checked = 0
    for p in routes:
        for bid in b_ids:
            url = re.sub(r"\{[^}]+\}", bid, p)
            r = client.get(url, headers=H(A["owner"], A["org"]))
            assert r.status_code in (403, 404, 405, 422), (url, r.status_code, r.text[:200])
            assert B["tag"] + ".vctest.io" not in r.text
            checked += 1
    assert checked > 20


# T2 ---------------------------------------------------------------------------------------------
def test_T2_header_with_other_org_is_404(client, world):
    A, B = world["A"], world["B"]
    for path in ("/api/v1/me/context", "/api/v1/employees", "/api/v1/office/scene", "/api/v1/attendance/summary"):
        r = client.get(path, headers=H(A["owner"], B["org"]))
        assert r.status_code == 404, (path, r.status_code)


# T3 ---------------------------------------------------------------------------------------------
def test_T3_organization_id_in_body_or_query_is_rejected_or_ignored(client, world):
    A, B = world["A"], world["B"]
    r = client.post("/api/v1/departments", json={"name": "X", "organization_id": B["org"]}, headers=H(A["owner"], A["org"]))
    assert r.status_code == 422
    r = client.post(f"/api/v1/departments?organization_id={B['org']}", json={"name": "QueryDept"}, headers=H(A["owner"], A["org"]))
    assert r.status_code == 201
    names_b = [d["name"] for d in client.get("/api/v1/departments", headers=H(B["owner"], B["org"])).json()["items"]]
    assert "QueryDept" not in names_b


def _count(conn, table, col, org):
    return conn.execute(text(f"SELECT count(*) FROM {table} WHERE {col} = :o"), {"o": org}).scalar()


# T4 ---------------------------------------------------------------------------------------------
def test_T4_rls_hides_other_tenant_rows_in_every_table(world):
    A, B = world["A"], world["B"]
    eng = create_engine(APP_URL)
    seen_b = 0
    with eng.begin() as c:
        c.execute(text("SELECT set_config('app.current_org', :o, true)"), {"o": A["org"]})
        for t in TENANT_TABLES:
            col = "id" if t == "organizations" else "organization_id"
            assert _count(c, t, col, B["org"]) == 0, t
    with eng.begin() as c:   # sanity: B's data does exist when B is the context
        c.execute(text("SELECT set_config('app.current_org', :o, true)"), {"o": B["org"]})
        for t in TENANT_TABLES:
            col = "id" if t == "organizations" else "organization_id"
            seen_b += _count(c, t, col, B["org"])
    assert seen_b > 20


# T5 ---------------------------------------------------------------------------------------------
def test_T5_no_tenant_context_means_zero_rows(world):
    eng = create_engine(APP_URL)
    with eng.begin() as c:
        for t in TENANT_TABLES:
            assert c.execute(text(f"SELECT count(*) FROM {t}")).scalar() == 0, t


# T6 ---------------------------------------------------------------------------------------------
def test_T6_insert_into_other_tenant_is_blocked_by_rls(world):
    A, B = world["A"], world["B"]
    eng = create_engine(APP_URL)
    with pytest.raises(Exception) as e:
        with eng.begin() as c:
            c.execute(text("SELECT set_config('app.current_org', :o, true)"), {"o": A["org"]})
            c.execute(text("INSERT INTO departments(id, organization_id, name, color, created_at) VALUES (:i, :o, 'evil', '#000000', now())"),
                      {"i": uuid.uuid4(), "o": B["org"]})
    assert "row-level security" in str(e.value).lower()


def test_rls_enabled_on_every_tenant_table():
    eng = create_engine(os.environ["DATABASE_URL_OWNER"])
    with eng.begin() as c:
        tables = c.execute(text("SELECT table_name FROM information_schema.columns WHERE column_name='organization_id' AND table_schema='public'")).scalars().all()
        rls = set(c.execute(text("SELECT relname FROM pg_class WHERE relrowsecurity AND relforcerowsecurity")).scalars())
    missing = [t for t in tables if t not in rls and t not in ("roles", "platform_audit_logs")]
    assert not missing, missing


# T7 ---------------------------------------------------------------------------------------------
def test_T7_employee_cannot_use_admin_routes(client, world):
    A = world["A"]
    h = H(A["mkt_emp"], A["org"])
    eid = A["emps"]["eng@a.vctest.io"]["id"]
    calls = [("get", "/api/v1/employees", None), ("get", "/api/v1/attendance/summary", None),
             ("post", "/api/v1/invitations", {"email": "x@x.vctest.io"}), ("post", "/api/v1/departments", {"name": "n"}),
             ("patch", "/api/v1/organization", {"name": "Hacked"}), ("get", "/api/v1/audit-logs", None),
             ("put", "/api/v1/monitoring-policy", {"name": "p", "config": {}}), ("post", "/api/v1/subscription/change-plan", {"plan_key": "STARTER"}),
             ("put", "/api/v1/office/layout", {"layout": {}, "base_version": 1}), ("put", f"/api/v1/employees/{eid}/role", {"role_key": "EMPLOYEE"}),
             ("get", "/api/v1/dashboard/metrics", None), ("get", "/api/v1/devices", None),
             ("get", "/api/v1/attendance/export.csv?day_from=2026-01-01&day_to=2026-01-02", None)]
    for m, url, body in calls:
        r = getattr(client, m)(url, headers=h, **({"json": body} if body is not None else {}))
        assert r.status_code == 403, (m, url, r.status_code)


# T8 ---------------------------------------------------------------------------------------------
def test_T8_department_manager_limited_to_own_department(client, world):
    A = world["A"]
    h = H(A["mkt_mgr"], A["org"])
    eng_id, mkt_id = A["emps"]["eng@a.vctest.io"]["id"], A["emps"]["mkt@a.vctest.io"]["id"]
    assert client.get(f"/api/v1/employees/{mkt_id}", headers=h).status_code == 200
    assert client.get(f"/api/v1/employees/{eng_id}", headers=h).status_code == 404
    assert client.get(f"/api/v1/employees/{eng_id}/timeline", headers=h).status_code == 404
    listed = {e["email"] for e in client.get("/api/v1/employees", headers=h).json()["items"]}
    assert "eng@a.vctest.io" not in listed and "mkt@a.vctest.io" in listed
    today = time.strftime("%Y-%m-%d")
    csvtxt = client.get(f"/api/v1/attendance/export.csv?day_from={today}&day_to={today}", headers=h).text
    assert "EngEmp" not in csvtxt and "MktEmp" in csvtxt
    r = client.post("/api/v1/invitations", json={"email": "mm@a.vctest.io", "role_key": "HR_MANAGER", "department_id": A["depts"]["Marketing"]}, headers=h)
    assert r.status_code == 403


# T9 ---------------------------------------------------------------------------------------------
def test_T9_invitation_tokens_single_use_expiring_revocable(client, world):
    A = world["A"]
    _, token = invite_and_accept(client, A["owner"], A["org"], "once@a.vctest.io", name="Once")
    r = client.post("/api/v1/invitations/accept", json={"token": token, "full_name": "x", "password": PW})
    assert r.status_code == 410
    h = H(A["owner"], A["org"])
    inv = client.post("/api/v1/invitations", json={"email": "revoked@a.vctest.io"}, headers=h).json()
    assert client.post(f"/api/v1/invitations/{inv['id']}/revoke", headers=h).status_code == 200
    r = client.post("/api/v1/invitations/accept", json={"token": inv["accept_url"].split("t=")[1], "full_name": "x", "password": PW})
    assert r.status_code == 410
    inv = client.post("/api/v1/invitations", json={"email": "expired@a.vctest.io"}, headers=h).json()
    eng = create_engine(os.environ["DATABASE_URL_PLATFORM"])
    with eng.begin() as c:
        c.execute(text("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = :i"), {"i": inv["id"]})
    r = client.post("/api/v1/invitations/accept", json={"token": inv["accept_url"].split("t=")[1], "full_name": "x", "password": PW})
    assert r.status_code == 410
    # resend invalidates the old link
    inv = client.post("/api/v1/invitations", json={"email": "resent@a.vctest.io"}, headers=h).json()
    client.post(f"/api/v1/invitations/{inv['id']}/resend", headers=h)
    r = client.post("/api/v1/invitations/accept", json={"token": inv["accept_url"].split("t=")[1], "full_name": "x", "password": PW})
    assert r.status_code == 410
    # parallel acceptance of the same token -> exactly one membership
    inv = client.post("/api/v1/invitations", json={"email": "race@a.vctest.io"}, headers=h).json()
    tok = inv["accept_url"].split("t=")[1]
    codes = []
    th = [threading.Thread(target=lambda: codes.append(client.post("/api/v1/invitations/accept", json={"token": tok, "full_name": "R", "password": PW}).status_code)) for _ in range(4)]
    [t.start() for t in th]
    [t.join() for t in th]
    assert codes.count(200) == 1, codes


# T10 --------------------------------------------------------------------------------------------
def test_T10_suspended_org_is_locked_everywhere(client, world):
    from conftest import build_company
    C = build_company(client, "c")
    ticket = client.post("/api/v1/ws/ticket", headers=H(C["mkt_emp"], C["org"])).json()["ticket"]
    pt = platform_token(client)
    r = client.post(f"/platform/v1/organizations/{C['org']}/suspend", json={"reason": "test suspension"}, headers={"authorization": f"Bearer {pt}"})
    assert r.status_code == 200
    assert client.get("/api/v1/office/scene", headers=H(C["mkt_emp"], C["org"])).status_code == 423
    assert client.post("/api/v1/me/attendance/heartbeat", headers=H(C["mkt_emp"], C["org"])).status_code == 423
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(f"/ws?ticket={ticket}") as ws:
            ws.receive_json()
    assert e.value.code == 4423
    body = json.dumps({"events": [{"client_event_id": "s1", "type": "employee.heartbeat", "meta": {}}]}).encode()
    r = client.post("/agent/v1/events", content=body, headers=sign(C["key"], C["device_id"], "POST", "/agent/v1/events", body))
    assert r.status_code == 423
    # owner can still reach billing while suspended
    assert client.get("/api/v1/subscription", headers=H(C["owner"], C["org"])).status_code == 200
    client.post(f"/platform/v1/organizations/{C['org']}/reactivate", json={"reason": "done"}, headers={"authorization": f"Bearer {pt}"})
    assert client.get("/api/v1/office/scene", headers=H(C["mkt_emp"], C["org"])).status_code == 200


# T11 --------------------------------------------------------------------------------------------
def test_T11_seat_limit_enforced_including_races(client, world):
    B = world["B"]
    h = H(B["owner"], B["org"])
    sub = client.get("/api/v1/subscription", headers=h).json()
    used = sub["seats"]["active"] + sub["seats"]["pending"]
    pt = platform_token(client)
    client.patch(f"/platform/v1/organizations/{B['org']}/subscription", json={"overrides": {"max_employees": used + 2}},
                 headers={"authorization": f"Bearer {pt}"})
    i1 = client.post("/api/v1/invitations", json={"email": "s1@b.vctest.io"}, headers=h)
    i2 = client.post("/api/v1/invitations", json={"email": "s2@b.vctest.io"}, headers=h)
    assert i1.status_code == 201 and i2.status_code == 201
    r = client.post("/api/v1/invitations", json={"email": "s3@b.vctest.io"}, headers=h)
    assert r.status_code == 402 and r.json()["error"]["code"] == "SEAT_LIMIT_REACHED"
    toks = [i1.json()["accept_url"].split("t=")[1], i2.json()["accept_url"].split("t=")[1]]
    codes = []
    th = [threading.Thread(target=lambda t=t: codes.append(client.post("/api/v1/invitations/accept", json={"token": t, "full_name": "S", "password": PW}).status_code)) for t in toks]
    [t.start() for t in th]
    [t.join() for t in th]
    assert sorted(codes) == [200, 200]
    s = client.get("/api/v1/subscription", headers=h).json()["seats"]
    assert s["active"] + s["pending"] == used + 2
    r = client.post("/api/v1/invitations", json={"email": "s4@b.vctest.io"}, headers=h)
    assert r.status_code == 402


# T12 --------------------------------------------------------------------------------------------
def test_T12_websocket_only_receives_own_tenant_events(client, world):
    A, B = world["A"], world["B"]
    ticket = client.post("/api/v1/ws/ticket", headers=H(A["owner"], A["org"])).json()["ticket"]
    with client.websocket_connect(f"/ws?ticket={ticket}") as ws:
        assert ws.receive_json()["type"] == "hello"
        hb, ha = H(B["mkt_emp"], B["org"]), H(A["eng_emp"], A["org"])
        a_ids, b_ids = {A["emps"]["eng@a.vctest.io"]["id"]}, {e["id"] for e in B["emps"].values()}
        for i in range(10):   # mixed B and A events
            client.post("/api/v1/me/attendance/break-start", headers=hb)
            client.post("/api/v1/me/attendance/break-end", headers=hb)
        client.post("/api/v1/me/attendance/clock-in", headers=ha)
        client.post("/api/v1/me/attendance/break-start", headers=ha)
        got = []
        while True:
            m = ws.receive_json()
            got.append(m)
            if m.get("type") == "presence.changed" and m.get("state") == "ON_BREAK" and m["employee_id"] in a_ids:
                break
    assert not [m for m in got if m.get("employee_id") in b_ids]


def test_T12b_colleague_view_is_coarse(client, world):
    A = world["A"]
    ticket = client.post("/api/v1/ws/ticket", headers=H(A["mkt_emp"], A["org"])).json()["ticket"]
    with client.websocket_connect(f"/ws?ticket={ticket}") as ws:
        ws.receive_json()
        client.post("/api/v1/me/attendance/break-end", headers=H(A["eng_emp"], A["org"]))
        m = ws.receive_json()
        while m.get("type") != "presence.changed":
            m = ws.receive_json()
        assert "app" not in m and "meta" not in m


# T13 --------------------------------------------------------------------------------------------
def test_T13_ws_ticket_single_use_and_expiring(client, world):
    A = world["A"]
    t = client.post("/api/v1/ws/ticket", headers=H(A["owner"], A["org"])).json()["ticket"]
    with client.websocket_connect(f"/ws?ticket={t}") as ws:
        ws.receive_json()
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(f"/ws?ticket={t}") as ws:
            ws.receive_json()
    assert e.value.code == 4401
    from app.routers import ws as wsmod
    t2 = client.post("/api/v1/ws/ticket", headers=H(A["owner"], A["org"])).json()["ticket"]
    from app.security import sha256
    u, m, o, _ = wsmod._tickets[sha256(t2)]
    wsmod._tickets[sha256(t2)] = (u, m, o, time.time() - 1)
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(f"/ws?ticket={t2}") as ws:
            ws.receive_json()
    assert e.value.code == 4401


# T14 --------------------------------------------------------------------------------------------
def test_T14_device_bound_to_its_employee_and_org(client, world):
    A, B = world["A"], world["B"]
    for other in (B["emps"]["mkt@b.vctest.io"]["id"], A["emps"]["mkt@a.vctest.io"]["id"]):
        body = json.dumps({"events": [{"client_event_id": f"x-{other}", "type": "employee.heartbeat", "meta": {}, "employee_id": other}]}).encode()
        r = client.post("/agent/v1/events", content=body, headers=sign(A["key"], A["device_id"], "POST", "/agent/v1/events", body))
        assert r.status_code == 403
    logs = client.get("/api/v1/audit-logs", headers=H(A["owner"], A["org"])).json()["items"]
    assert any(l["action"] == "device.mismatch" for l in logs)
    # forged signature / replayed nonce
    body = json.dumps({"events": []}).encode()
    hdr = sign(B["key"], A["device_id"], "POST", "/agent/v1/events", body)   # B's key, A's device id
    assert client.post("/agent/v1/events", content=body, headers=hdr).status_code == 401
    hdr = sign(A["key"], A["device_id"], "POST", "/agent/v1/events", body)
    assert client.post("/agent/v1/events", content=body, headers=hdr).status_code == 200
    assert client.post("/agent/v1/events", content=body, headers=hdr).status_code == 401   # nonce replay


# T15 --------------------------------------------------------------------------------------------
def test_T15_files_and_exports_not_reachable_cross_tenant(client, world):
    A, B = world["A"], world["B"]
    today = time.strftime("%Y-%m-%d")
    r = client.get(f"/api/v1/attendance/export.csv?day_from={today}&day_to={today}", headers=H(B["owner"], A["org"]))
    assert r.status_code == 404
    r = client.get(f"/api/v1/employees/{A['emps']['mkt@a.vctest.io']['id']}/avatar", headers=H(B["owner"], B["org"]))
    assert r.status_code == 404


# T16 --------------------------------------------------------------------------------------------
def test_T16_static_scan_privileged_paths_and_no_raw_shared_state():
    root = Path(__file__).parent.parent / "app"
    allowed_platform = {"db.py", "auth.py", "platform.py", "agent.py", "background.py", "main.py", "seed.py", "people.py",
                        "office.py", "attendance.py", "org.py",
                        # device signature check: device looked up by id before the tenant is known (as agent.py)
                        "attendance_security.py", "security.py",
                        # user names (users table is global) for chat / call display; realtime call log
                        "comm.py", "ws.py",
                        # public contact form: platform-only table, no tenant data
                        "public.py"}
    for f in root.rglob("*.py"):
        src = f.read_text()
        assert "import redis" not in src
        if "platform_session(" in src:
            assert f.name in allowed_platform, f"privileged DB session used in {f}"
    # privileged sessions inside tenant routers are only used for global user names / identity lookups
    for name in ("people.py", "office.py", "attendance.py", "org.py", "security.py", "comm.py"):
        src = (root / "routers" / name).read_text()
        for m in re.finditer(r"with platform_session\(\) as \w+:\n(.*\n){1,3}", src):
            assert "User" in m.group(0), f"{name}: privileged session must only read users"


# T17 --------------------------------------------------------------------------------------------
def test_T17_export_contains_only_own_rows(client, world):
    A = world["A"]
    today = time.strftime("%Y-%m-%d")
    txt = client.get(f"/api/v1/attendance/export.csv?day_from={today}&day_to={today}", headers=H(A["owner"], A["org"])).text
    assert "MktEmp" in txt and "Owner cob" not in txt and "b.vctest.io" not in txt


# T18 --------------------------------------------------------------------------------------------
def test_T18_audit_logs_scoped_and_platform_actions_recorded(client, world):
    A, B = world["A"], world["B"]
    logs = client.get("/api/v1/audit-logs", headers=H(A["owner"], A["org"])).json()["items"]
    assert logs and not any("b.vctest.io" in json.dumps(l) for l in logs)
    pt = platform_token(client)
    client.patch(f"/platform/v1/organizations/{A['org']}/subscription", json={"extend_trial_days": 3}, headers={"authorization": f"Bearer {pt}"})
    logs = client.get("/api/v1/audit-logs", headers=H(A["owner"], A["org"])).json()["items"]
    assert any(l["actor_kind"] == "PLATFORM" for l in logs)
    plogs = client.get("/platform/v1/audit-logs", headers={"authorization": f"Bearer {pt}"}).json()["items"]
    assert any(l["action"] == "subscription.changed" for l in plogs)
    # tenant token cannot use the platform API
    assert client.get("/platform/v1/organizations", headers={"authorization": f"Bearer {A['owner']}"}).status_code == 401


# T19 --------------------------------------------------------------------------------------------
def test_T19_one_user_two_companies_switching(client, world):
    A, B = world["A"], world["B"]
    # A's marketing employee is invited into B too: same identity, second membership
    pt = platform_token(client)
    client.patch(f"/platform/v1/organizations/{B['org']}/subscription", json={"overrides": {"max_employees": 50}},
                 headers={"authorization": f"Bearer {pt}"})
    r = client.post("/api/v1/invitations", json={"email": "mkt@a.vctest.io"}, headers=H(B["owner"], B["org"]))
    tok = r.json()["accept_url"].split("t=")[1]
    r = client.post("/api/v1/invitations/accept", json={"token": tok, "password": PW})
    assert r.status_code == 200, r.text
    t = login(client, "mkt@a.vctest.io")
    orgs = {o["id"] for o in client.get("/api/v1/me/organizations", headers={"authorization": f"Bearer {t}"}).json()["organizations"]}
    assert {A["org"], B["org"]} <= orgs
    ca = client.get("/api/v1/me/context", headers=H(t, A["org"])).json()
    cb = client.get("/api/v1/me/context", headers=H(t, B["org"])).json()
    assert ca["organization"]["id"] == A["org"] and cb["organization"]["id"] == B["org"] and ca["employee_id"] != cb["employee_id"]
    ticket = client.post("/api/v1/ws/ticket", headers=H(t, B["org"])).json()["ticket"]
    with client.websocket_connect(f"/ws?ticket={ticket}") as ws:
        assert ws.receive_json()["org_id"] == B["org"]


# T20 --------------------------------------------------------------------------------------------
def test_T20_avatars_are_tenant_scoped_and_validated(client, world):
    A, B = world["A"], world["B"]
    b_emp = B["emps"]["mkt@b.vctest.io"]["id"]
    assert client.get(f"/api/v1/employees/{b_emp}/avatar", headers=H(A["owner"], A["org"])).status_code == 404
    assert client.post(f"/api/v1/employees/{b_emp}/avatar/reset", headers=H(A["owner"], A["org"])).status_code == 404
    h = H(A["eng_emp"], A["org"])
    cur = client.get("/api/v1/me/avatar", headers=h).json()
    assert cur["appearance"]["schema"] == "vc.avatar/2"
    bad = {**cur["appearance"], "model": "b-company-uniform"}
    assert client.put("/api/v1/me/avatar", json={"appearance": bad}, headers=h).status_code == 422
    wrong_gender = {**cur["appearance"], "gender": "MALE", "model": "f_abaya"}
    assert client.put("/api/v1/me/avatar", json={"appearance": wrong_gender}, headers=h).status_code == 422
    good = {**cur["appearance"], "gender": "MALE", "model": "m_shemagh"}
    r = client.put("/api/v1/me/avatar", json={"appearance": good}, headers=h)
    assert r.status_code == 200, r.text
    assert client.get("/api/v1/me/avatar", headers=h).json()["rev"] == cur["rev"] + 1
