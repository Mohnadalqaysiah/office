"""Presence engine: server-side state machine (ported from the simulator's serverReceive),
attendance/break sessions, activity log, and a tenant-scoped WebSocket hub.

Clients never set state directly: they send events; the server validates the transition,
stamps server time, persists, then broadcasts after commit to sockets of THAT org only.
"""
import asyncio
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from .db import AppSession, PlatformSession
from .models import (ActivityEvent, AttendanceSession, BreakSession, EmployeeProfile, Organization,
                     PresenceState)
from .security import now
from .tenant import err

PRESENT = {"CLOCKED_IN", "WORKING", "IDLE", "ON_BREAK", "IN_MEETING", "AWAY"}
RULES = {
    "employee.clocked_in": (["OFFLINE", "CLOCKED_OUT"], "CLOCKED_IN"),
    "employee.activity_changed": (["CLOCKED_IN", "WORKING", "IDLE"], None),  # active|idle in meta
    "employee.idle_detected": (["WORKING", "CLOCKED_IN"], "IDLE"),
    "employee.break_started": (["CLOCKED_IN", "WORKING", "IDLE"], "ON_BREAK"),
    "employee.break_ended": (["ON_BREAK"], "WORKING"),
    "employee.meeting_started": (["CLOCKED_IN", "WORKING", "IDLE"], "IN_MEETING"),
    "employee.meeting_ended": (["IN_MEETING"], "WORKING"),
    "employee.device_disconnected": (["CLOCKED_IN", "WORKING", "IDLE", "IN_MEETING"], "AWAY"),
    "employee.device_reconnected": (["AWAY"], "WORKING"),
    "employee.clocked_out": (sorted(PRESENT), "CLOCKED_OUT"),
    "employee.heartbeat": (sorted(PRESENT), None),
}
CLIENT_TYPES = set(RULES) - {"employee.device_disconnected"}  # disconnect is decided by the server only


# ------------------------------------------------------------------ WebSocket hub
class Hub:
    def __init__(self):
        self.sockets: dict[str, set] = {}   # org_id -> set[Conn]
        self.loop: asyncio.AbstractEventLoop | None = None

    def add(self, conn):
        self.sockets.setdefault(conn.org_id, set()).add(conn)

    def remove(self, conn):
        self.sockets.get(conn.org_id, set()).discard(conn)

    def publish(self, org_id: str, msg: dict):
        if not self.loop:
            return
        for c in list(self.sockets.get(str(org_id), ())):
            out = c.filter(msg)
            if out is not None:
                self.loop.call_soon_threadsafe(c.queue.put_nowait, out)

    def close_org(self, org_id: str, code: int):
        for c in list(self.sockets.get(str(org_id), ())):
            if self.loop:
                self.loop.call_soon_threadsafe(c.queue.put_nowait, {"__close__": code})


hub = Hub()


def queue_publish(db: Session, org_id, msg: dict):
    db.info.setdefault("ws", []).append((str(org_id), msg))


def _after_commit(session):
    for org_id, msg in session.info.pop("ws", []):
        hub.publish(org_id, msg)


def _after_rollback(session):
    session.info.pop("ws", None)


for _cls in (AppSession, PlatformSession):
    event.listen(_cls, "after_commit", _after_commit)
    event.listen(_cls, "after_soft_rollback", lambda s, t: _after_rollback(s))


# ------------------------------------------------------------------ engine
def get_state(db: Session, profile: EmployeeProfile) -> PresenceState:
    ps = db.get(PresenceState, profile.id)
    if not ps:
        ps = PresenceState(employee_profile_id=profile.id, organization_id=profile.organization_id, state="OFFLINE", since=now())
        db.add(ps)
        db.flush()
    return ps


def is_late(org: Organization, t: datetime, profile: EmployeeProfile) -> bool:
    s = (profile.schedule or {}).get("work_start") or org.settings.get("work_start", "09:00")
    g = org.settings.get("grace_minutes", 10)
    try:
        local = t.astimezone(ZoneInfo(org.timezone))
    except Exception:
        local = t
    h, m = map(int, s.split(":"))
    return local.hour * 60 + local.minute > h * 60 + m + g


def apply_event(db: Session, org: Organization, profile: EmployeeProfile, etype: str, meta: dict | None = None,
                source="WEB", device_id=None, client_ts=None, client_event_id=None, actor_client=True,
                session_extra: dict | None = None) -> dict:
    meta = dict(meta or {})
    if etype not in RULES or (actor_client and etype not in CLIENT_TYPES):
        err(422, "UNKNOWN_EVENT")
    if profile.organization_id != org.id:
        err(404, "NOT_FOUND")
    allowed, to = RULES[etype]
    ps = get_state(db, profile)
    if ps.state not in allowed:
        err(409, "INVALID_TRANSITION", f"{etype} not allowed from {ps.state}", state=ps.state)
    t = now()
    if etype == "employee.activity_changed":
        to = "IDLE" if meta.get("activity") == "idle" else "WORKING"
    open_sess = db.execute(select(AttendanceSession).where(AttendanceSession.employee_profile_id == profile.id,
                                                           AttendanceSession.clock_out.is_(None))).scalar_one_or_none()
    if etype == "employee.clocked_in":
        late = is_late(org, t, profile)
        meta["late"] = late
        db.add(AttendanceSession(organization_id=org.id, employee_profile_id=profile.id, clock_in=t, source=source, late=late,
                                 **(session_extra or {})))
        if session_extra and session_extra.get("flags"):
            meta["flags"] = session_extra["flags"]
    elif etype == "employee.clocked_out":
        if open_sess:
            open_sess.clock_out = t
            open_sess.ended_reason = meta.get("reason", "clock_out")
        for b in db.execute(select(BreakSession).where(BreakSession.employee_profile_id == profile.id, BreakSession.ended_at.is_(None))).scalars():
            b.ended_at = t
    elif etype == "employee.break_started":
        db.add(BreakSession(organization_id=org.id, employee_profile_id=profile.id, started_at=t,
                            attendance_session_id=open_sess.id if open_sess else None, kind=meta.get("kind", "short")))
    elif etype == "employee.break_ended":
        for b in db.execute(select(BreakSession).where(BreakSession.employee_profile_id == profile.id, BreakSession.ended_at.is_(None))).scalars():
            b.ended_at = t
    if etype == "employee.clocked_in":
        ps.mobile = source == "MOBILE"
        ps.confirmed_at = t
    elif etype == "employee.activity_changed" and meta.get("activity") == "active":
        ps.confirmed_at = t
    if etype in ("employee.heartbeat", "employee.clocked_in", "employee.device_reconnected", "employee.activity_changed"):
        ps.last_heartbeat_at = t
        if device_id:
            ps.device_id = device_id
    if "app" in meta:
        ps.app = (meta.get("app") or None) and str(meta["app"])[:160]
    if "input_active" in meta:
        ps.input_active = bool(meta["input_active"])
    if etype == "employee.heartbeat":
        # heartbeats are not stored one-by-one (only the latest timestamp) to keep the log meaningful
        return {"type": etype, "state": ps.state}
    if to:
        ps.state, ps.since = to, t
    ev = ActivityEvent(organization_id=org.id, employee_profile_id=profile.id, device_id=device_id, type=etype,
                       state=ps.state, server_ts=t, client_ts=client_ts, client_event_id=client_event_id,
                       source=source, meta=meta)
    db.add(ev)
    msg = {"type": "presence.changed", "employee_id": str(profile.id), "state": ps.state, "since": t.isoformat(),
           "event": etype, "app": ps.app, "meta": meta}
    queue_publish(db, org.id, msg)
    return {"type": etype, "state": ps.state, "server_ts": t.isoformat(), "meta": meta}
