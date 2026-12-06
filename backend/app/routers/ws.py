"""Tenant-scoped WebSocket gateway.

1. POST /api/v1/ws/ticket (normal tenant auth) -> single-use ticket, 30 s, bound to (user, membership, org).
2. GET  /ws?ticket=...  -> socket subscribed ONLY to its org; each message is filtered per viewer.
3. Membership/org status re-validated every 30 s; suspension or removal closes the socket.
"""
import asyncio
import time
import uuid

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from ..comm import comm
from ..db import platform_session, tenant_session
from ..models import EmployeeProfile, Membership, Organization, User
from ..presence import hub
from ..security import random_token, sha256
from ..tenant import TenantContext, build_context, require, LOCKED_STATES

router = APIRouter(tags=["ws"])


def _name(user_id) -> str:
    with platform_session() as p:
        u = p.get(User, user_id)
        return u.full_name if u else ""
_tickets: dict[bytes, tuple] = {}


@router.post("/api/v1/ws/ticket")
def ticket(ctx: TenantContext = Depends(require("office.view"))):
    t = random_token()
    now_ = time.time()
    for k in [k for k, v in _tickets.items() if v[3] < now_]:
        _tickets.pop(k, None)
    _tickets[sha256(t)] = (ctx.user_id, ctx.membership_id, ctx.org_id, now_ + 30)
    return {"ticket": t, "expires_in": 30}


class Conn:
    def __init__(self, ws, user_id, membership_id, org_id):
        self.ws, self.user_id, self.membership_id, self.org_id = ws, user_id, membership_id, str(org_id)
        self.queue: asyncio.Queue = asyncio.Queue(maxsize=1000)
        self.full_all = False
        self.scope: set = set()
        self.dept_of: dict[str, str | None] = {}
        self.perms: set = set()
        self.name = ""

    def refresh(self) -> int | None:
        """Re-validates membership; returns a close code if access is gone."""
        try:
            with tenant_session(self.org_id) as db:
                ctx = build_context(db, self.user_id, uuid.UUID(self.org_id))
                self.full_all = ctx.org_wide("employees.view")
                self.perms = set(ctx.permissions)
                if not self.name:
                    self.name = _name(self.user_id)
                self.scope = {str(d) for d in ctx.department_scope} if ctx.can("employees.view") else set()
                self.dept_of = {str(p.id): (str(p.department_id) if p.department_id else None)
                                for p in db.execute(select(EmployeeProfile)).scalars()}
            return None
        except Exception as ex:
            d = getattr(ex, "detail", None)
            return 4423 if isinstance(d, dict) and d.get("code") == "ORG_LOCKED" else 4403

    def filter(self, msg: dict):
        to = msg.get("__to__")
        if to is not None:   # targeted (chat): only these members
            if str(self.membership_id) not in to:
                return None
            return {k: v for k, v in msg.items() if k != "__to__"}
        if msg.get("type") != "presence.changed":
            return msg
        if self.full_all or self.dept_of.get(msg["employee_id"]) in self.scope:
            return msg
        # colleague view: coarse state only, no app / activity metadata
        return {"type": msg["type"], "employee_id": msg["employee_id"], "state": msg["state"], "since": msg["since"],
                "event": msg["event"]}


@router.websocket("/ws")
async def ws_endpoint(ws: WebSocket, ticket: str = ""):
    rec = _tickets.pop(sha256(ticket), None) if ticket else None   # single use
    if not rec or rec[3] < time.time():
        await ws.close(code=4401)
        return
    user_id, mid, org_id, _ = rec
    conn = Conn(ws, user_id, mid, org_id)
    code = await asyncio.to_thread(conn.refresh)
    if code:
        await ws.close(code=code)
        return
    await ws.accept()
    first = not any(str(c.membership_id) == str(mid) for c in hub.sockets.get(str(org_id), ()))
    hub.add(conn)
    if first:   # colleagues see who can be called right now
        hub.publish(str(org_id), {"type": "member.online", "member_id": str(mid), "online": True})
    await ws.send_json({"type": "hello", "org_id": str(org_id)})

    async def sender():
        while True:
            m = await conn.queue.get()
            if "__close__" in m:
                await ws.close(code=m["__close__"])
                return
            await ws.send_json(m)

    async def receiver():
        while True:
            m = await ws.receive_json()
            if not isinstance(m, dict):
                continue
            if m.get("type") == "ping":
                await ws.send_json({"type": "pong"})
            else:
                await comm.handle(conn, m)

    async def revalidate():
        while True:
            await asyncio.sleep(30)
            c = await asyncio.to_thread(conn.refresh)
            if c:
                await conn.queue.put({"__close__": c})
                return

    tasks = [asyncio.create_task(x()) for x in (sender, receiver, revalidate)]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    except WebSocketDisconnect:
        pass
    finally:
        for t in tasks:
            t.cancel()
        hub.remove(conn)
        await comm.disconnected(conn)
        if not any(str(c.membership_id) == str(mid) for c in hub.sockets.get(str(org_id), ())):
            hub.publish(str(org_id), {"type": "member.online", "member_id": str(mid), "online": False})
