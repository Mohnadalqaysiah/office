"""Clock-in only from approved computers; unusual network / country is flagged (or blocked by policy)."""
import base64

import pytest
from nacl.signing import SigningKey

from app import netinfo
from conftest import _register, invite_and_accept, sign
from test_isolation import H

DESKTOP = {"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36"}
PHONE = {"user-agent": "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36"}
NET = {"cur": None}


@pytest.fixture
def fake_net(monkeypatch):
    def lookup(ip):
        return dict(NET["cur"]) if NET["cur"] else None
    monkeypatch.setattr(netinfo, "lookup", lookup)
    NET["cur"] = {"ip": "203.0.113.7", "country": "JO", "asn": 48832, "name": "Home ISP", "key": "AS48832"}
    yield NET
    NET["cur"] = None


def act(client, tok, org, key, dev, action, body=b""):
    path = f"/api/v1/me/attendance/{action}"
    return client.post(path, content=body, headers={**H(tok, org), **sign(key, dev, "POST", path, body), **DESKTOP})


def register_browser(client, tok, org, ua=DESKTOP):
    key = SigningKey.generate()
    r = client.post("/api/v1/me/devices/browser", json={"public_key": base64.b64encode(bytes(key.verify_key)).decode(),
                                                         "name": "Chrome on Windows", "os": "Windows"}, headers={**H(tok, org), **ua})
    return key, r


def test_devices_approval_and_mobile(client, fake_net):
    reg = _register(client, "secco", "owner@secco.vctest.io")
    org, owner = reg["organization_id"], reg["access_token"]
    ho = H(owner, org)

    emp, _ = invite_and_accept(client, owner, org, "emp@secco.vctest.io")
    he = H(emp, org)
    # no device -> refused; from a phone -> refused with a clear reason
    r = client.post("/api/v1/me/attendance/clock-in", headers={**he, **DESKTOP})
    assert r.status_code == 403 and r.json()["error"]["code"] == "DEVICE_REQUIRED"
    r = client.post("/api/v1/me/attendance/clock-in", headers={**he, **PHONE})
    assert r.json()["error"]["code"] == "MOBILE_NOT_ALLOWED"
    _, r = register_browser(client, emp, org, PHONE)
    assert r.status_code == 403 and r.json()["error"]["code"] == "MOBILE_NOT_ALLOWED"
    # computer browser -> pending until a manager approves
    key, r = register_browser(client, emp, org)
    assert r.status_code == 201 and r.json()["status"] == "PENDING"
    dev = r.json()["id"]
    r = act(client, emp, org, key, dev, "clock-in")
    assert r.status_code == 403 and r.json()["error"]["code"] == "DEVICE_PENDING_APPROVAL"
    al = client.get("/api/v1/attendance/alerts", headers=ho).json()
    assert [d["id"] for d in al["pending_devices"]] == [dev]
    # another company's owner cannot approve it
    other = _register(client, "secco2", "owner@secco2.vctest.io")
    assert client.post(f"/api/v1/devices/{dev}/approve", headers=H(other["access_token"], other["organization_id"])).status_code == 404
    assert client.post(f"/api/v1/devices/{dev}/approve", headers=ho).status_code == 200
    r = act(client, emp, org, key, dev, "clock-in")
    assert r.status_code == 200, r.text
    # signature from a key that is not the device's -> rejected; someone else's device -> mismatch
    assert act(client, emp, org, SigningKey.generate(), dev, "heartbeat").status_code == 401
    okey, r = register_browser(client, owner, org)
    assert r.json()["status"] == "ACTIVE"          # managers' own devices are approved at once
    assert act(client, emp, org, okey, r.json()["id"], "heartbeat").json()["error"]["code"] == "DEVICE_EMPLOYEE_MISMATCH"
    assert act(client, emp, org, key, dev, "heartbeat").status_code == 200
    # break / clock-out do not need the device (they do not prove presence)
    assert client.post("/api/v1/me/attendance/clock-out", headers={**he, **PHONE}).status_code == 200
    # device limit (2 by default): third device refused
    register_browser(client, emp, org)
    _, r = register_browser(client, emp, org)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DEVICE_LIMIT"
    # revoked device stops working
    assert client.post(f"/api/v1/devices/{dev}/revoke", headers=ho).status_code == 200
    assert act(client, emp, org, key, dev, "clock-in").status_code == 401


def test_network_and_country_rules(client, fake_net):
    reg = _register(client, "netco", "owner@netco.vctest.io")
    org, owner = reg["organization_id"], reg["access_token"]
    ho = H(owner, org)
    emp, _ = invite_and_accept(client, owner, org, "emp@netco.vctest.io")
    key, r = register_browser(client, emp, org)
    dev = r.json()["id"]
    client.post(f"/api/v1/devices/{dev}/approve", headers=ho)
    # first network becomes the usual one, no flag
    assert act(client, emp, org, key, dev, "clock-in").status_code == 200
    me = client.get("/api/v1/me/attendance/today", headers=H(emp, org)).json()
    assert me["sessions"][0]["flags"] == [] and me["sessions"][0]["network"] == "AS48832"
    # moves to a phone hotspot mid-session -> session flagged once
    fake_net["cur"] = {"ip": "198.51.100.9", "country": "JO", "asn": 9038, "name": "Mobile carrier", "key": "AS9038"}
    act(client, emp, org, key, dev, "heartbeat")
    me = client.get("/api/v1/me/attendance/today", headers=H(emp, org)).json()
    assert me["sessions"][0]["flags"] == ["network_changed"]
    client.post("/api/v1/me/attendance/clock-out", headers=H(emp, org))
    # clocks in from the hotspot -> allowed but flagged (default: flag)
    assert act(client, emp, org, key, dev, "clock-in").status_code == 200
    al = client.get("/api/v1/attendance/alerts", headers=ho).json()
    assert any(f["flags"] == ["new_network"] for f in al["flagged_sessions"])
    pend = [n for n in al["pending_networks"] if n["key"] == "AS9038"]
    assert pend and pend[0]["name"] == "Mobile carrier"
    client.post("/api/v1/me/attendance/clock-out", headers=H(emp, org))
    # company switches to block: a brand-new network is refused, and the attempt is kept for approval
    assert client.patch("/api/v1/organization", json={"settings": {"network_mode": "block"}}, headers=ho).status_code == 200
    fake_net["cur"] = {"ip": "192.0.2.50", "country": "JO", "asn": 8376, "name": "Cafe Wi-Fi", "key": "AS8376"}
    r = act(client, emp, org, key, dev, "clock-in")
    assert r.status_code == 403 and r.json()["error"]["code"] == "NETWORK_NOT_APPROVED"
    nets = client.get("/api/v1/networks?status=PENDING", headers=ho).json()["items"]
    cafe = next(n for n in nets if n["key"] == "AS8376")
    assert client.post(f"/api/v1/networks/{cafe['id']}/approve", headers=ho).status_code == 200
    assert act(client, emp, org, key, dev, "clock-in").status_code == 200
    client.post("/api/v1/me/attendance/clock-out", headers=H(emp, org))
    # country rules
    fake_net["cur"] = {"ip": "192.0.2.51", "country": "TR", "asn": 8376, "name": "Cafe Wi-Fi", "key": "AS8376"}
    assert act(client, emp, org, key, dev, "clock-in").status_code == 200
    me = client.get("/api/v1/me/attendance/today", headers=H(emp, org)).json()
    assert "foreign_country" in me["sessions"][-1]["flags"] or "foreign_country" in me["sessions"][0]["flags"]
    client.post("/api/v1/me/attendance/clock-out", headers=H(emp, org))
    assert client.patch("/api/v1/organization", json={"settings": {"country_mode": "block"}}, headers=ho).status_code == 200
    r = act(client, emp, org, key, dev, "clock-in")
    assert r.status_code == 403 and r.json()["error"]["code"] == "COUNTRY_NOT_ALLOWED"
    # bad settings rejected; employee sees their networks
    assert client.patch("/api/v1/organization", json={"settings": {"network_mode": "spy"}}, headers=ho).status_code == 422
    mine = client.get("/api/v1/me/networks", headers=H(emp, org)).json()
    assert {n["key"] for n in mine["items"]} >= {"AS48832", "AS9038", "AS8376"}
    # audit keeps the refused attempts
    acts = [x["action"] for x in client.get("/api/v1/audit-logs", headers=ho).json()["items"]]
    assert "attendance.blocked_network" in acts and "attendance.blocked_country" in acts and "device.approved" in acts


def test_netinfo_helpers():
    assert netinfo.lookup("10.0.0.1") is None and netinfo.lookup("testclient") is None
    assert netinfo.prefix("203.0.113.77") == "NET:203.0.113.0/24"
    r = netinfo.lookup("8.8.8.8")       # no database files in tests -> prefix only
    assert r["key"].startswith(("NET:", "AS")) and r["ip"] == "8.8.8.8"
