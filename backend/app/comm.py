"""Real-time communication over the tenant WebSocket: 1:1 voice calls and voice meeting rooms.

Audio flows browser-to-browser (WebRTC, relayed by the TURN server when a direct path is impossible); the server only
relays the call setup ("signaling") between two members of the SAME organization and enforces permissions:
  comm.call          call a colleague / receive calls
  comm.meeting.join  join voice rooms (team rooms: only that department's people and their managers)
Rooms are a full mesh (every participant connects to every other), so they are capped at MAX_ROOM people.
State lives in this process (single worker, like the presence hub).
"""
import asyncio
import base64
import hashlib
import hmac
import time
import uuid

from sqlalchemy import select

from .config import settings
from .db import tenant_session
from .models import (Conversation, ConversationMember, EmployeeProfile, MeetingRoom, Message, Organization, PresenceState)
from .presence import apply_event, hub
from .security import now

MAX_ROOM = 8
RING_SECONDS = 40


def ice_servers(membership_id) -> list[dict]:
    """STUN always; TURN with short-lived credentials (coturn 'use-auth-secret') when configured."""
    out = [{"urls": ["stun:stun.l.google.com:19302"]}]
    if settings.turn_urls and settings.turn_secret:
        username = f"{int(time.time()) + 6 * 3600}:{membership_id}"
        cred = base64.b64encode(hmac.new(settings.turn_secret.encode(), username.encode(), hashlib.sha1).digest()).decode()
        urls = [u.strip() for u in settings.turn_urls.split(",") if u.strip()]
        out = [{"urls": [u for u in urls if u.startswith("stun:")] or out[0]["urls"]},
               {"urls": [u for u in urls if u.startswith("turn")], "username": username, "credential": cred}]
    return out


class Call:
    def __init__(self, cid, org, caller, callee):
        self.id, self.org, self.caller, self.callee = cid, org, caller, callee   # caller: Conn
        self.callee_conn = None
        self.state = "ringing"
        self.started = time.time()
        self.answered = None


class CommState:
    def __init__(self):
        self.calls: dict[str, Call] = {}
        self.rooms: dict[str, dict[str, object]] = {}   # room_id -> {membership_id: Conn}
        self.muted: dict[tuple, bool] = {}
        self.room_org: dict[str, str] = {}

    # ------------------------------------------------------------ helpers
    @staticmethod
    def conns(org, mid):
        return [c for c in hub.sockets.get(str(org), ()) if str(c.membership_id) == str(mid)]

    @staticmethod
    async def send(conn, msg):
        try:
            conn.queue.put_nowait(msg)
        except Exception:
            pass

    def busy(self, mid):
        mid = str(mid)
        if any(mid in (str(c.caller.membership_id), str(c.callee)) for c in self.calls.values()):
            return True
        return any(mid in r for r in self.rooms.values())

    def room_of(self, conn):
        for rid, members in self.rooms.items():
            if members.get(str(conn.membership_id)) is conn:
                return rid
        return None

    def room_snapshot(self, org):
        return {rid: [{"member_id": mid, "name": c.name, "muted": self.muted.get((rid, mid), False)} for mid, c in m.items()]
                for rid, m in self.rooms.items() if self.room_org.get(rid) == str(org)}

    async def broadcast_rooms(self, org):
        snap = self.room_snapshot(org)
        for c in list(hub.sockets.get(str(org), ())):
            if "comm.meeting.join" in c.perms:
                await self.send(c, {"type": "meeting.rooms", "rooms": snap})

    # ------------------------------------------------------------ presence + call log (DB, in a worker thread)
    @staticmethod
    def _presence(org_id, membership_id, start: bool, kind: str):
        try:
            with tenant_session(org_id) as db:
                prof = db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == membership_id)).scalar_one_or_none()
                if not prof:
                    return
                ps = db.get(PresenceState, prof.id)
                st = ps.state if ps else "OFFLINE"
                org = db.get(Organization, org_id)
                if start and st in ("WORKING", "CLOCKED_IN", "IDLE"):
                    apply_event(db, org, prof, "employee.meeting_started", {"kind": kind, "source": "voice"}, source="SERVER", actor_client=False)
                elif not start and st == "IN_MEETING":
                    apply_event(db, org, prof, "employee.meeting_ended", {"kind": kind, "source": "voice"}, source="SERVER", actor_client=False)
        except Exception:
            pass

    @staticmethod
    def _log_call(org_id, a, b, seconds: int | None, missed: bool):
        """A line in the two people's direct conversation: call duration, or missed call."""
        try:
            with tenant_session(org_id) as db:
                key = ":".join(sorted([str(a), str(b)]))
                conv = db.execute(select(Conversation).where(Conversation.direct_key == key)).scalar_one_or_none()
                if not conv:
                    conv = Conversation(organization_id=org_id, kind="DIRECT", direct_key=key, created_by=a)
                    db.add(conv)
                    db.flush()
                    for m in (a, b):
                        db.add(ConversationMember(organization_id=org_id, conversation_id=conv.id, membership_id=m))
                body = "مكالمة فائتة" if missed else f"مكالمة صوتية · {seconds // 60}:{seconds % 60:02d}"
                msg = Message(organization_id=org_id, conversation_id=conv.id, sender_id=a, kind="CALL", body=body,
                              data={"seconds": seconds, "missed": missed})
                db.add(msg)
                conv.last_message_at = now()
                db.flush()
                from .routers.comm import message_json, publish_to_conversation
                publish_to_conversation(db, conv, {"type": "chat.message", "conversation_id": str(conv.id), "message": message_json(msg)})
        except Exception:
            pass

    # ------------------------------------------------------------ dispatcher
    async def handle(self, conn, m: dict):
        t = m.get("type", "")
        if t.startswith("call."):
            await self.on_call(conn, t, m)
        elif t.startswith("meeting."):
            await self.on_meeting(conn, t, m)
        elif t == "rtc.signal":
            await self.on_signal(conn, m)

    async def on_signal(self, conn, m):
        """Relay WebRTC offer/answer/ICE between two parties of the same call or room."""
        to, data = str(m.get("to", "")), m.get("data")
        if not isinstance(data, dict) or len(str(data)) > 20000:
            return
        me = str(conn.membership_id)
        cid = m.get("call_id")
        if cid:
            c = self.calls.get(cid)
            if not c or c.state != "active":
                return
            pair = {str(c.caller.membership_id): c.caller, str(c.callee): c.callee_conn}
            if me in pair and to in pair and to != me and pair[me] is conn:
                await self.send(pair[to], {"type": "rtc.signal", "from": me, "call_id": cid, "data": data})
            return
        rid = m.get("room_id")
        room = self.rooms.get(rid or "")
        if room and room.get(me) is conn and to in room:
            await self.send(room[to], {"type": "rtc.signal", "from": me, "room_id": rid, "data": data})

    async def on_call(self, conn, t, m):
        me = str(conn.membership_id)
        if t == "call.invite":
            to, cid = str(m.get("to", "")), str(m.get("call_id") or uuid.uuid4())
            if "comm.call" not in conn.perms:
                return await self.send(conn, {"type": "call.failed", "call_id": cid, "reason": "FORBIDDEN"})
            targets = [c for c in self.conns(conn.org_id, to) if "comm.call" in c.perms]
            if to == me or not targets:
                return await self.send(conn, {"type": "call.failed", "call_id": cid, "reason": "OFFLINE"})
            if self.busy(to) or self.busy(me):
                return await self.send(conn, {"type": "call.failed", "call_id": cid, "reason": "BUSY"})
            call = Call(cid, conn.org_id, conn, to)
            self.calls[cid] = call
            for c in targets:
                await self.send(c, {"type": "call.incoming", "call_id": cid, "from": me, "from_name": conn.name})
            await self.send(conn, {"type": "call.ringing", "call_id": cid, "to": to})
            asyncio.get_running_loop().call_later(RING_SECONDS, lambda: asyncio.ensure_future(self.timeout(cid)))
            return
        cid = str(m.get("call_id", ""))
        call = self.calls.get(cid)
        if not call:
            return
        caller_mid = str(call.caller.membership_id)
        if t == "call.accept" and me == call.callee and call.state == "ringing":
            call.state, call.callee_conn, call.answered = "active", conn, time.time()
            for c in self.conns(conn.org_id, me):
                if c is not conn:
                    await self.send(c, {"type": "call.taken", "call_id": cid})
            await self.send(call.caller, {"type": "call.accepted", "call_id": cid, "by": me, "ice": ice_servers(caller_mid)})
            await self.send(conn, {"type": "call.connected", "call_id": cid, "with": caller_mid, "ice": ice_servers(me)})
            for mid in (caller_mid, me):
                asyncio.get_running_loop().run_in_executor(None, self._presence, conn.org_id, uuid.UUID(mid), True, "call")
        elif t in ("call.reject", "call.end", "call.cancel") and me in (caller_mid, call.callee):
            await self.finish(call, "rejected" if t == "call.reject" else "ended", by=me)

    async def timeout(self, cid):
        call = self.calls.get(cid)
        if call and call.state == "ringing":
            await self.finish(call, "no_answer")

    async def finish(self, call, reason, by=None):
        if self.calls.pop(call.id, None) is None:
            return
        caller_mid = str(call.caller.membership_id)
        msg = {"type": "call.ended", "call_id": call.id, "reason": reason}
        await self.send(call.caller, msg)
        for c in ([call.callee_conn] if call.callee_conn else self.conns(call.org, call.callee)):
            await self.send(c, msg)
        loop = asyncio.get_running_loop()
        if call.answered:
            for mid in (caller_mid, call.callee):
                loop.run_in_executor(None, self._presence, call.org, uuid.UUID(mid), False, "call")
            loop.run_in_executor(None, self._log_call, call.org, uuid.UUID(caller_mid), uuid.UUID(call.callee),
                                 int(time.time() - call.answered), False)
        else:
            loop.run_in_executor(None, self._log_call, call.org, uuid.UUID(caller_mid), uuid.UUID(call.callee), None, True)

    async def on_meeting(self, conn, t, m):
        me, rid = str(conn.membership_id), str(m.get("room_id", ""))
        if t == "meeting.join":
            if "comm.meeting.join" not in conn.perms:
                return await self.send(conn, {"type": "meeting.failed", "room_id": rid, "reason": "FORBIDDEN"})
            ok = await asyncio.to_thread(self._room_allowed, conn, rid)
            if not ok:
                return await self.send(conn, {"type": "meeting.failed", "room_id": rid, "reason": "NOT_FOUND"})
            if any(me in (str(c.caller.membership_id), c.callee) for c in self.calls.values()):
                return await self.send(conn, {"type": "meeting.failed", "room_id": rid, "reason": "IN_CALL"})
            old = self.room_of(conn)
            if old == rid:
                return
            if old:
                await self.leave(conn, old)
            room = self.rooms.setdefault(rid, {})
            if me in room:   # same person from another tab/device: that one leaves
                await self.leave(room[me], rid, notify_self=True)
            if len(room) >= MAX_ROOM:
                return await self.send(conn, {"type": "meeting.failed", "room_id": rid, "reason": "ROOM_FULL", "max": MAX_ROOM})
            self.room_org[rid] = str(conn.org_id)
            peers = [{"member_id": mid, "name": c.name, "muted": self.muted.get((rid, mid), False)} for mid, c in room.items()]
            room[me] = conn
            self.muted[(rid, me)] = bool(m.get("muted"))
            await self.send(conn, {"type": "meeting.joined", "room_id": rid, "peers": peers, "ice": ice_servers(me)})
            for mid, c in room.items():
                if mid != me:
                    await self.send(c, {"type": "meeting.peer_joined", "room_id": rid, "member_id": me, "name": conn.name,
                                        "muted": self.muted[(rid, me)]})
            asyncio.get_running_loop().run_in_executor(None, self._presence, conn.org_id, uuid.UUID(me), True, "voice_room")
            await self.broadcast_rooms(conn.org_id)
        elif t == "meeting.leave":
            if self.rooms.get(rid, {}).get(me) is conn:
                await self.leave(conn, rid)
        elif t == "meeting.mute":
            room = self.rooms.get(rid, {})
            if room.get(me) is conn:
                self.muted[(rid, me)] = bool(m.get("muted"))
                for mid, c in room.items():
                    if mid != me:
                        await self.send(c, {"type": "meeting.peer_muted", "room_id": rid, "member_id": me, "muted": self.muted[(rid, me)]})
                await self.broadcast_rooms(conn.org_id)

    async def leave(self, conn, rid, notify_self=False):
        me = str(conn.membership_id)
        room = self.rooms.get(rid, {})
        if room.get(me) is not conn:
            return
        room.pop(me, None)
        self.muted.pop((rid, me), None)
        for c in room.values():
            await self.send(c, {"type": "meeting.peer_left", "room_id": rid, "member_id": me})
        if notify_self:
            await self.send(conn, {"type": "meeting.left", "room_id": rid, "reason": "joined_elsewhere"})
        if not room:
            self.rooms.pop(rid, None)
        asyncio.get_running_loop().run_in_executor(None, self._presence, conn.org_id, uuid.UUID(me), False, "voice_room")
        await self.broadcast_rooms(conn.org_id)

    @staticmethod
    def _room_allowed(conn, rid) -> bool:
        try:
            rid_u = uuid.UUID(rid)
        except ValueError:
            return False
        with tenant_session(conn.org_id) as db:
            r = db.get(MeetingRoom, rid_u)
            if not r or r.archived:
                return False
            if r.department_id is None:
                return True
            prof = db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == conn.membership_id)).scalar_one_or_none()
            return (prof is not None and prof.department_id == r.department_id) or str(r.department_id) in conn.scope or conn.full_all

    async def disconnected(self, conn):
        for call in [c for c in self.calls.values() if c.caller is conn or c.callee_conn is conn]:
            await self.finish(call, "disconnected")
        rid = self.room_of(conn)
        if rid:
            await self.leave(conn, rid)


comm = CommState()
