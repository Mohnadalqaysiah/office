"""Chat, voice calls / rooms signaling, per-person grants, phone presence."""
from conftest import _register, invite_and_accept
from test_isolation import H

PHONE = {"user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1"}


def company(client, slug):
    reg = _register(client, slug, f"owner@{slug}.vctest.io")
    org, owner = reg["organization_id"], reg["access_token"]
    a, _ = invite_and_accept(client, owner, org, f"a@{slug}.vctest.io", name="Amal")
    b, _ = invite_and_accept(client, owner, org, f"b@{slug}.vctest.io", name="Bassam")
    d = client.get("/api/v1/comm/directory", headers=H(owner, org)).json()["items"]
    mid = {x["name"]: x["member_id"] for x in d}
    return org, owner, a, b, mid


def recv(ws, kind, n=20):
    for _ in range(n):
        m = ws.receive_json()
        if m["type"] == kind:
            return m
    raise AssertionError(f"no {kind}")


def socket(client, tok, org):
    t = client.post("/api/v1/ws/ticket", headers=H(tok, org)).json()["ticket"]
    ws = client.websocket_connect(f"/ws?ticket={t}")
    return ws


def test_chat_privacy_and_grants(client):
    org, owner, a, b, mid = company(client, "chatco")
    ha, hb, ho = H(a, org), H(b, org), H(owner, org)
    cid = client.post("/api/v1/comm/conversations/direct", json={"member_id": mid["Bassam"]}, headers=ha).json()["id"]
    assert client.post("/api/v1/comm/conversations/direct", json={"member_id": mid["Bassam"]}, headers=ha).json()["id"] == cid
    assert client.post(f"/api/v1/comm/conversations/{cid}/messages", json={"body": "مرحبا بسام"}, headers=ha).status_code == 201
    convs = client.get("/api/v1/comm/conversations", headers=hb).json()["items"]
    dm = next(c for c in convs if c["id"] == cid)
    assert dm["unread"] == 1 and dm["title"] == "Amal" and dm["last_message"]["body"] == "مرحبا بسام"
    assert any(c["kind"] == "TEAM" and c["department_id"] is None for c in convs)       # company channel
    assert client.get(f"/api/v1/comm/conversations/{cid}/messages", headers=hb).json()["items"][0]["sender_name"] == "Amal"
    client.post(f"/api/v1/comm/conversations/{cid}/read", headers=hb)
    assert next(c for c in client.get("/api/v1/comm/conversations", headers=hb).json()["items"] if c["id"] == cid)["unread"] == 0
    # the owner (a manager) cannot read their direct messages; another company cannot either
    assert client.get(f"/api/v1/comm/conversations/{cid}/messages", headers=ho).status_code == 404
    o2 = _register(client, "chatco2", "owner@chatco2.vctest.io")
    assert client.get(f"/api/v1/comm/conversations/{cid}/messages", headers=H(o2["access_token"], o2["organization_id"])).status_code == 404
    # company channel: everybody reads it
    ch = next(c for c in convs if c["kind"] == "TEAM" and c["department_id"] is None)["id"]
    client.post(f"/api/v1/comm/conversations/{ch}/messages", json={"body": "صباح الخير للجميع"}, headers=ho)
    assert client.get(f"/api/v1/comm/conversations/{ch}/messages", headers=ha).json()["items"][-1]["body"] == "صباح الخير للجميع"
    # groups
    g = client.post("/api/v1/comm/conversations/group", json={"title": "فريق الإطلاق", "member_ids": [mid["Bassam"]]}, headers=ha).json()["id"]
    assert client.get(f"/api/v1/comm/conversations/{g}/messages", headers=hb).status_code == 200
    assert client.get(f"/api/v1/comm/conversations/{g}/messages", headers=ho).status_code == 404
    # own message delete only
    msg = client.post(f"/api/v1/comm/conversations/{cid}/messages", json={"body": "خطأ"}, headers=ha).json()
    assert client.delete(f"/api/v1/comm/messages/{msg['id']}", headers=hb).status_code == 404
    assert client.delete(f"/api/v1/comm/messages/{msg['id']}", headers=ha).status_code == 200
    # admin revokes chat for Bassam; grants room hosting to Amal (a team lead)
    assert client.put(f"/api/v1/comm/members/{mid['Bassam']}/permissions", json={"grants": {"comm.chat": False}}, headers=ho).status_code == 200
    assert client.get("/api/v1/comm/directory", headers=hb).status_code == 403
    assert client.post("/api/v1/comm/conversations/direct", json={"member_id": mid["Bassam"]}, headers=ha).json()["error"]["code"] == "TARGET_NO_CHAT"
    assert client.post("/api/v1/comm/rooms", json={"name": "غرفة الفريق"}, headers=ha).status_code == 403
    r = client.put(f"/api/v1/comm/members/{mid['Amal']}/permissions", json={"grants": {"comm.meeting.host": True}}, headers=ho).json()
    assert next(x for x in r["items"] if x["key"] == "comm.meeting.host")["effective"] is True
    assert client.post("/api/v1/comm/rooms", json={"name": "غرفة الفريق"}, headers=ha).status_code == 201
    assert client.put(f"/api/v1/comm/members/{mid['Amal']}/permissions", json={"grants": {"audit.view": True}}, headers=ho).status_code == 422
    # employees cannot grant
    assert client.put(f"/api/v1/comm/members/{mid['Amal']}/permissions", json={"grants": {"comm.meeting.host": True}}, headers=ha).status_code == 403
    client.put(f"/api/v1/comm/members/{mid['Bassam']}/permissions", json={"grants": {"comm.chat": None}}, headers=ho)
    assert client.get("/api/v1/comm/directory", headers=hb).status_code == 200


def test_phone_presence_needs_grant(client):
    org, owner, a, b, mid = company(client, "mobco")
    r = client.post("/api/v1/me/attendance/clock-in", headers={**H(a, org), **PHONE})
    assert r.json()["error"]["code"] == "MOBILE_NOT_ALLOWED"
    client.put(f"/api/v1/comm/members/{mid['Amal']}/permissions", json={"grants": {"presence.mobile": True}}, headers=H(owner, org))
    r = client.post("/api/v1/me/attendance/clock-in", headers={**H(a, org), **PHONE})
    assert r.status_code == 200, r.text
    assert client.post("/api/v1/me/attendance/heartbeat", headers={**H(a, org), **PHONE}).status_code == 200
    assert client.post("/api/v1/me/attendance/active", headers={**H(a, org), **PHONE}).status_code == 200
    today = client.get("/api/v1/me/attendance/today", headers=H(a, org)).json()
    assert today["sessions"][0]["source"] == "MOBILE"
    # unconfirmed for too long -> idle
    from datetime import timedelta
    from app.background import sweep_once
    from app.db import platform_session
    from app.models import PresenceState
    from app.security import now
    with platform_session() as db:
        ps = db.query(PresenceState).filter(PresenceState.mobile.is_(True)).one()
        ps.confirmed_at = now() - timedelta(minutes=40)
    sweep_once()
    assert client.get("/api/v1/me/attendance/today", headers=H(a, org)).json()["state"] == "IDLE"


def test_call_and_room_signaling(client):
    org, owner, a, b, mid = company(client, "callco")
    A, B = mid["Amal"], mid["Bassam"]
    with socket(client, a, org) as wa, socket(client, b, org) as wb:
        recv(wa, "hello"), recv(wb, "hello")
        wa.send_json({"type": "call.invite", "to": B, "call_id": "c1"})
        inc = recv(wb, "call.incoming")
        assert inc["from"] == A and inc["from_name"] == "Amal"
        wb.send_json({"type": "call.accept", "call_id": "c1"})
        acc = recv(wa, "call.accepted")
        assert acc["ice"][0]["urls"]
        wa.send_json({"type": "rtc.signal", "to": B, "call_id": "c1", "data": {"sdp": "offer"}})
        assert recv(wb, "rtc.signal")["data"] == {"sdp": "offer"}
        wa.send_json({"type": "call.end", "call_id": "c1"})
        assert recv(wb, "call.ended")["reason"] == "ended"
        # rooms
        rid = client.get("/api/v1/comm/rooms", headers=H(a, org)).json()["items"][0]["id"]
        wa.send_json({"type": "meeting.join", "room_id": rid})
        assert recv(wa, "meeting.joined")["peers"] == []
        wb.send_json({"type": "meeting.join", "room_id": rid})
        assert [p["member_id"] for p in recv(wb, "meeting.joined")["peers"]] == [A]
        assert recv(wa, "meeting.peer_joined")["member_id"] == B
        wb.send_json({"type": "rtc.signal", "to": A, "room_id": rid, "data": {"sdp": "x"}})
        assert recv(wa, "rtc.signal")["from"] == B
        rooms = client.get("/api/v1/comm/rooms", headers=H(owner, org)).json()["items"]
        assert len(rooms[0]["participants"]) == 2
        wb.send_json({"type": "meeting.leave", "room_id": rid})
        assert recv(wa, "meeting.peer_left")["member_id"] == B
    # the call left a line in their direct conversation
    convs = client.get("/api/v1/comm/conversations", headers=H(b, org)).json()["items"]
    dm = next(c for c in convs if c["kind"] == "DIRECT")
    assert dm["last_message"]["kind"] == "CALL"


def test_cannot_call_across_companies(client):
    org, owner, a, b, mid = company(client, "xco1")
    org2, owner2, a2, b2, mid2 = company(client, "xco2")
    with socket(client, a, org) as wa, socket(client, a2, org2) as wx:
        recv(wa, "hello"), recv(wx, "hello")
        wx.send_json({"type": "call.invite", "to": mid["Amal"], "call_id": "x1"})
        assert recv(wx, "call.failed")["reason"] == "OFFLINE"
        rid = client.get("/api/v1/comm/rooms", headers=H(a, org)).json()["items"][0]["id"]
        wx.send_json({"type": "meeting.join", "room_id": rid})
        assert recv(wx, "meeting.failed")["reason"] == "NOT_FOUND"


def test_public_contact_form(client):
    from test_isolation import platform_token
    ok = {"name": "سامر", "email": "samer@example.com", "topic": "SALES", "message": "نريد تجربة المنصة لفريق من 20 موظفاً", "consent": True}
    assert client.post("/api/v1/public/contact", json=ok).status_code == 201
    assert client.post("/api/v1/public/contact", json={**ok, "consent": False}).status_code == 422
    assert client.post("/api/v1/public/contact", json={**ok, "website": "spam.example"}).status_code == 201   # honeypot: ignored
    pa = {"authorization": f"Bearer {platform_token(client)}"}
    items = client.get("/platform/v1/contact-messages", headers=pa).json()["items"]
    mine = [m for m in items if m["email"] == "samer@example.com"]
    assert len(mine) == 1 and mine[0]["topic"] == "SALES"
    assert client.patch(f"/platform/v1/contact-messages/{mine[0]['id']}", json={"status": "READ"}, headers=pa).status_code == 200
    # a company user cannot read them
    assert client.get("/platform/v1/contact-messages").status_code == 401
