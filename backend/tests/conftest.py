"""Test fixtures: a fresh schema in the TEST database (TEST_DB_* env, default vc_test), and two companies A and B,
each with owner, HR manager, Marketing department manager, Marketing employee, Engineering employee,
an enrolled device (real Ed25519 key), attendance, an avatar, an office layout and an invitation."""
import base64
import hashlib
import json
import os
import secrets
import time
import uuid

import pytest

TEST_DB = os.environ.get("TEST_DB_NAME", "vc_test")
HOST = os.environ.get("TEST_DB_HOST_PART", "@/" + TEST_DB + "?host=/tmp")
os.environ["DATABASE_URL_OWNER"] = os.environ.get("TEST_DATABASE_URL_OWNER", f"postgresql+psycopg://vc_owner:vc_owner{HOST}")
os.environ["DATABASE_URL_APP"] = os.environ.get("TEST_DATABASE_URL_APP", f"postgresql+psycopg://vc_app:vc_app{HOST}")
os.environ["DATABASE_URL_PLATFORM"] = os.environ.get("TEST_DATABASE_URL_PLATFORM", f"postgresql+psycopg://vc_platform:vc_platform{HOST}")
os.environ["RUN_BACKGROUND"] = "false"
os.environ["STATIC_DIR"] = "/nonexistent"

from sqlalchemy import create_engine, text  # noqa: E402


def _reset_schema():
    eng = create_engine(os.environ["DATABASE_URL_OWNER"])
    with eng.begin() as c:
        c.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO vc_app, vc_platform;"))
    from alembic import command
    from alembic.config import Config
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    command.upgrade(cfg, "head")


_reset_schema()

from fastapi.testclient import TestClient  # noqa: E402
from nacl.signing import SigningKey  # noqa: E402

from app import ratelimit  # noqa: E402
from app.main import app  # noqa: E402

ratelimit.ENABLED = False
PW = "Password-1234"


class Api:
    def __init__(self, client):
        self.c = client

    def h(self, tok, org=None):
        h = {"authorization": f"Bearer {tok}"}
        if org:
            h["X-Organization-Id"] = str(org)
        return h


def _register(c, name, email):
    r = c.post("/api/v1/auth/register-organization", json={
        "company_name": name, "company_email": f"info@{name}.vctest.io", "country": "JO", "industry": "technology",
        "company_size": "11-50", "owner_name": f"Owner {name}", "email": email, "password": PW, "accept_terms": True})
    assert r.status_code == 201, r.text
    return r.json()


def login(c, email, pw=PW):
    r = c.post("/api/v1/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def invite_and_accept(c, tok, org, email, role="EMPLOYEE", dept=None, name="Emp"):
    h = {"authorization": f"Bearer {tok}", "X-Organization-Id": str(org)}
    r = c.post("/api/v1/invitations", json={"email": email, "role_key": role, "department_id": dept, "full_name": name}, headers=h)
    assert r.status_code == 201, r.text
    token = r.json()["accept_url"].split("t=")[1]
    r = c.post("/api/v1/invitations/accept", json={"token": token, "full_name": name, "password": PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"], token


def sign(key: SigningKey, dev_id, method, path, body: bytes):
    ts, nonce = str(int(time.time())), secrets.token_hex(12)
    msg = f"{method}\n{path}\n{ts}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()
    return {"X-Device-Id": dev_id, "X-Timestamp": ts, "X-Nonce": nonce,
            "X-Signature": base64.b64encode(key.sign(msg).signature).decode(), "content-type": "application/json"}


def build_company(c, tag):
    reg = _register(c, f"co{tag}", f"owner@{tag}.vctest.io")
    org, owner = reg["organization_id"], reg["access_token"]
    h = {"authorization": f"Bearer {owner}", "X-Organization-Id": org}
    # isolation fixtures clock in from the browser without a registered device (device rules: test_attendance_security.py)
    assert c.patch("/api/v1/organization", json={"settings": {"device_mode": "any"}}, headers=h).status_code == 200
    # raise the seat limit for the fixture (platform override path is tested separately)
    depts = {d["name_en"]: d["id"] for d in c.get("/api/v1/departments", headers=h).json()["items"]}
    r = c.post("/api/v1/departments", json={"name": "التسويق", "name_en": "Marketing", "color": "#f0b23c"}, headers=h)
    assert r.status_code == 201, r.text
    depts["Marketing"] = r.json()["id"]
    hr, _ = invite_and_accept(c, owner, org, f"hr@{tag}.vctest.io", "HR_MANAGER", depts["Management"], "HR")
    mkt_mgr, _ = invite_and_accept(c, owner, org, f"mktmgr@{tag}.vctest.io", "EMPLOYEE", depts["Marketing"], "MktMgr")
    mkt_emp, _ = invite_and_accept(c, owner, org, f"mkt@{tag}.vctest.io", "EMPLOYEE", depts["Marketing"], "MktEmp")
    eng_emp, _ = invite_and_accept(c, owner, org, f"eng@{tag}.vctest.io", "EMPLOYEE", depts["Engineering"], "EngEmp")
    emps = {e["email"]: e for e in c.get("/api/v1/employees", headers=h).json()["items"]}
    r = c.put(f"/api/v1/employees/{emps[f'mktmgr@{tag}.vctest.io']['id']}/role",
              json={"role_key": "DEPARTMENT_MANAGER", "department_ids": [depts["Marketing"]]}, headers=h)
    assert r.status_code == 200, r.text
    # device for the engineering employee (real enrollment + key)
    he = {"authorization": f"Bearer {eng_emp}", "X-Organization-Id": org}
    code = c.post("/api/v1/me/devices/enrollment-code", headers=he).json()["code"]
    key = SigningKey.generate()
    r = c.post("/agent/v1/enroll", json={"code": code, "public_key": base64.b64encode(bytes(key.verify_key)).decode(),
                                         "device_name": f"PC-{tag}", "os": "Windows 11", "agent_version": "test"})
    assert r.status_code == 200, r.text
    dev_id = r.json()["device_id"]
    assert r.json()["status"] == "PENDING"    # employees' devices wait for a manager
    assert c.post(f"/api/v1/devices/{dev_id}/approve", headers=h).status_code == 200
    # attendance for marketing employee + engineering employee (via agent)
    hm = {"authorization": f"Bearer {mkt_emp}", "X-Organization-Id": org}
    assert c.post("/api/v1/me/attendance/clock-in", headers=hm).status_code == 200
    body = json.dumps({"events": [{"client_event_id": "e1", "type": "employee.clocked_in", "meta": {}}]}).encode()
    r = c.post("/agent/v1/events", content=body, headers=sign(key, dev_id, "POST", "/agent/v1/events", body))
    assert r.status_code == 200 and r.json()["results"][0]["result"] == "ok", r.text
    # pending invitation
    pend = c.post("/api/v1/invitations", json={"email": f"pending@{tag}.vctest.io"}, headers=h).json()
    # announcement
    c.post("/api/v1/announcements", json={"title": "hello", "body": f"secret-{tag}"}, headers=h)
    emps = {e["email"]: e for e in c.get("/api/v1/employees", headers=h).json()["items"]}
    return {"org": org, "owner": owner, "hr": hr, "mkt_mgr": login(c, f"mktmgr@{tag}.vctest.io"), "mkt_emp": mkt_emp,
            "eng_emp": eng_emp, "depts": depts, "emps": emps, "device_id": dev_id, "key": key, "tag": tag,
            "pending_invite": pend["id"], "pending_token": pend["accept_url"].split("t=")[1]}


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def world(client):
    from app.db import platform_session
    from app.models import Subscription
    A = build_company(client, "a")
    B = build_company(client, "b")
    return {"A": A, "B": B}
