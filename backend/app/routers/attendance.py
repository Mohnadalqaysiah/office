import csv
import io
import uuid
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..models import (ActivityEvent, AttendanceSession, BreakSession, Department, EmployeeProfile, Membership,
                      MonitoringPolicy, PresenceState, User)
from ..attendance_security import (check_heartbeat_network, client_ip, evaluate_clock_in, require_device,
                                   security, web_device)
from ..db import platform_session
from ..presence import PRESENT, apply_event
from ..security import now
from ..services import audit
from ..tenant import TenantContext, err, require
from .people import load_profile

router = APIRouter(prefix="/api/v1", tags=["attendance"])


def day_bounds(ctx: TenantContext, d: date | None = None):
    tz = ZoneInfo(ctx.org.timezone)
    d = d or datetime.now(tz).date()
    start = datetime.combine(d, time(0), tz)
    return start, start + timedelta(days=1)


def _me(ctx: TenantContext) -> EmployeeProfile:
    if not ctx.profile:
        err(409, "NO_EMPLOYEE_PROFILE", "Your membership has no employee profile")
    return ctx.profile


ACTIONS = {"clock-in": "employee.clocked_in", "clock-out": "employee.clocked_out", "break-start": "employee.break_started",
           "break-end": "employee.break_ended", "heartbeat": "employee.heartbeat", "meeting-start": "employee.meeting_started",
           "meeting-end": "employee.meeting_ended", "active": "employee.activity_changed", "idle": "employee.idle_detected"}


class ActBody(BaseModel):
    model_config = {"extra": "forbid"}
    input_active: bool | None = None
    kind: str | None = Field(default=None, pattern="^(short|lunch)$")


PRESENCE_ACTIONS = {"clock-in", "heartbeat", "active", "idle"}   # these prove the employee is at an approved computer


@router.post("/me/attendance/{action}")
def me_action(action: str, request: Request, body: ActBody | None = None, device=Depends(web_device),
              ctx: TenantContext = Depends(require("self.attendance"))):
    if action not in ACTIONS:
        err(404, "NOT_FOUND")
    if action == "clock-in" and not ctx.org.settings.get("allow_web_clock_in", True) and device is None:
        err(403, "WEB_CLOCK_IN_DISABLED", "Your company requires the desktop agent to clock in")
    src = "WEB"
    if action in PRESENCE_ACTIONS:
        src = require_device(ctx.org, device, ctx.membership_id, request, can_mobile=ctx.can("presence.mobile"))
    me = _me(ctx)
    dev_id = device.id if device is not None else None
    meta = {"source": "web"}
    if body and body.kind:
        meta["kind"] = body.kind
    if action == "active":
        meta["activity"] = "active"
    if body and body.input_active is not None:
        meta["input_active"] = body.input_active
    ip = client_ip(request)
    if action == "heartbeat":
        check_heartbeat_network(ctx.db, ctx.org, me, ip)
        ps = ctx.db.get(PresenceState, me.id)
        if ps and ps.state == "AWAY":   # browser tab came back: reconnect
            return apply_event(ctx.db, ctx.org, me, "employee.device_reconnected", {"source": "web"}, source="WEB",
                               device_id=dev_id, actor_client=False)
    extra = None
    if action == "clock-in":
        ps = ctx.db.get(PresenceState, me.id)
        if ps and ps.state not in ("OFFLINE", "CLOCKED_OUT"):
            err(409, "INVALID_TRANSITION", f"employee.clocked_in not allowed from {ps.state}", state=ps.state)
        extra = evaluate_clock_in(ctx.db, ctx.org, me, ip, dev_id, mobile=src == "MOBILE")
    return apply_event(ctx.db, ctx.org, me, ACTIONS[action], meta, source="MOBILE" if src == "MOBILE" else "WEB",
                       device_id=dev_id, session_extra=extra)


def _sessions(ctx, prof_ids, start, end):
    q = select(AttendanceSession).where(AttendanceSession.clock_in < end,
                                        (AttendanceSession.clock_out.is_(None)) | (AttendanceSession.clock_out >= start))
    if prof_ids is not None:
        q = q.where(AttendanceSession.employee_profile_id.in_(prof_ids))
    return ctx.db.execute(q.order_by(AttendanceSession.clock_in)).scalars().all()


def _breaks(ctx, prof_ids, start, end):
    q = select(BreakSession).where(BreakSession.started_at < end, (BreakSession.ended_at.is_(None)) | (BreakSession.ended_at >= start))
    if prof_ids is not None:
        q = q.where(BreakSession.employee_profile_id.in_(prof_ids))
    return ctx.db.execute(q).scalars().all()


def _timeline(ctx, prof_id, start, end):
    ev = ctx.db.execute(select(ActivityEvent).where(ActivityEvent.employee_profile_id == prof_id, ActivityEvent.server_ts >= start - timedelta(hours=12),
                                                    ActivityEvent.server_ts < end).order_by(ActivityEvent.server_ts)).scalars().all()
    segs, cur = [], None
    for e in ev:
        if cur:
            cur["to"] = e.server_ts.isoformat()
            if e.server_ts > start:
                segs.append(cur)
        cur = {"state": e.state, "from": max(e.server_ts, start).isoformat(), "to": None}
    if cur and cur["state"] not in ("OFFLINE", "CLOCKED_OUT"):
        cur["to"] = min(now(), end).isoformat()
        segs.append(cur)
    return [s for s in segs if s["state"] not in ("OFFLINE", "CLOCKED_OUT")], ev


def _dur(a, b):
    return max(0, ((b or now()) - a).total_seconds())


def _sess_json(s):
    return {"id": str(s.id), "clock_in": s.clock_in.isoformat(), "clock_out": s.clock_out and s.clock_out.isoformat(),
            "source": s.source, "late": s.late, "seconds": int(_dur(s.clock_in, s.clock_out)), "ended_reason": s.ended_reason,
            "device_id": s.device_id and str(s.device_id), "ip": s.ip, "country": s.country, "network": s.network,
            "network_name": s.network_name, "flags": s.flags or []}


def _brk_json(b):
    return {"started_at": b.started_at.isoformat(), "ended_at": b.ended_at and b.ended_at.isoformat(), "kind": b.kind,
            "seconds": int(_dur(b.started_at, b.ended_at))}


@router.get("/me/attendance/today")
def today(ctx: TenantContext = Depends(require("self.attendance"))):
    me = _me(ctx)
    start, end = day_bounds(ctx)
    ps = ctx.db.get(PresenceState, me.id)
    segs, _ = _timeline(ctx, me.id, start, end)
    sess = _sessions(ctx, [me.id], start, end)
    return {"state": ps.state if ps else "OFFLINE", "since": ps.since.isoformat() if ps else None,
            "sessions": [_sess_json(s) for s in sess], "breaks": [_brk_json(b) for b in _breaks(ctx, [me.id], start, end)],
            "timeline": segs, "day_start": start.isoformat(), "allow_web_clock_in": ctx.org.settings.get("allow_web_clock_in", True),
            "security": security(ctx.org),
            "worked_seconds": int(sum(_dur(max(s.clock_in, start), min(s.clock_out or now(), end)) for s in sess))}


@router.get("/me/attendance")
def my_history(days: int = 30, ctx: TenantContext = Depends(require("self.attendance"))):
    me = _me(ctx)
    start, end = day_bounds(ctx)
    sess = _sessions(ctx, [me.id], start - timedelta(days=min(days, 180)), end)
    return {"items": [_sess_json(s) for s in reversed(sess)]}


@router.get("/me/activity")
def my_activity(ctx: TenantContext = Depends(require("self.activity"))):
    """Transparency panel: everything the system stores about my activity."""
    me = _me(ctx)
    pol = ctx.db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
    ev = ctx.db.execute(select(ActivityEvent).where(ActivityEvent.employee_profile_id == me.id)
                        .order_by(ActivityEvent.server_ts.desc()).limit(300)).scalars()
    ps = ctx.db.get(PresenceState, me.id)
    return {"policy": {"name": pol.name, "config": pol.config, "version": pol.version},
            "current": {"state": ps.state if ps else "OFFLINE", "app": ps.app if ps else None,
                        "last_heartbeat_at": ps.last_heartbeat_at.isoformat() if ps and ps.last_heartbeat_at else None},
            "events": [{"type": e.type, "state": e.state, "server_ts": e.server_ts.isoformat(), "source": e.source,
                        "meta": e.meta} for e in ev]}


# ------------------------------------------------------------------ manager views
def _scoped_profiles(ctx: TenantContext, perm: str, department_id=None):
    q = (select(EmployeeProfile, Membership).join(Membership, Membership.id == EmployeeProfile.membership_id)
         .where(Membership.status != "REMOVED"))
    if not ctx.org_wide(perm):
        q = q.where(EmployeeProfile.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    if department_id:
        q = q.where(EmployeeProfile.department_id == department_id)
    return ctx.db.execute(q).all()


def _names(user_ids):
    if not user_ids:
        return {}
    with platform_session() as p:
        return {u.id: u.full_name for u in p.execute(select(User).where(User.id.in_(user_ids))).scalars()}


@router.get("/attendance/summary")
def summary(day: date | None = None, department_id: uuid.UUID | None = None,
            ctx: TenantContext = Depends(require("attendance.view"))):
    start, end = day_bounds(ctx, day)
    profs = _scoped_profiles(ctx, "attendance.view", department_id)
    ids = [p.id for p, _ in profs]
    names = _names([m.user_id for _, m in profs])
    sess, brks = _sessions(ctx, ids, start, end), _breaks(ctx, ids, start, end)
    depts = {d.id: d.name for d in ctx.db.execute(select(Department)).scalars()}
    states = {s.employee_profile_id: s for s in ctx.db.execute(select(PresenceState).where(PresenceState.employee_profile_id.in_(ids or [uuid.uuid4()]))).scalars()}
    items = []
    for p, m in profs:
        ss = [s for s in sess if s.employee_profile_id == p.id]
        bb = [b for b in brks if b.employee_profile_id == p.id]
        ps = states.get(p.id)
        items.append({"employee_id": str(p.id), "name": names.get(m.user_id), "department": depts.get(p.department_id),
                      "first_in": ss[0].clock_in.isoformat() if ss else None,
                      "last_out": ss[-1].clock_out.isoformat() if ss and ss[-1].clock_out else None,
                      "late": bool(ss and ss[0].late), "sessions": len(ss),
                      "worked_seconds": int(sum(_dur(max(s.clock_in, start), min(s.clock_out or now(), end)) for s in ss)),
                      "break_seconds": int(sum(_dur(b.started_at, b.ended_at) for b in bb)),
                      "flags": sorted({f for x in ss for f in (x.flags or [])}),
                      "state": ps.state if ps else "OFFLINE", "is_demo": p.is_demo})
    items.sort(key=lambda x: (x["name"] or ""))
    return {"day": start.date().isoformat(), "items": items}


@router.get("/attendance/export.csv")
def export_csv(day_from: date, day_to: date, department_id: uuid.UUID | None = None,
               ctx: TenantContext = Depends(require("attendance.export"))):
    if (day_to - day_from).days > 92:
        err(422, "RANGE_TOO_LARGE")
    start, _ = day_bounds(ctx, day_from)
    _, end = day_bounds(ctx, day_to)
    profs = _scoped_profiles(ctx, "attendance.export", department_id)
    names = _names([m.user_id for _, m in profs])
    pname = {p.id: names.get(m.user_id) for p, m in profs}
    tz = ZoneInfo(ctx.org.timezone)
    buf = io.StringIO()
    buf.write("﻿")
    w = csv.writer(buf)
    w.writerow(["employee", "date", "clock_in", "clock_out", "hours", "late", "source", "country", "network", "flags"])
    for s in _sessions(ctx, list(pname), start, end):
        ci, co = s.clock_in.astimezone(tz), s.clock_out.astimezone(tz) if s.clock_out else None
        w.writerow([pname.get(s.employee_profile_id), ci.date().isoformat(), ci.strftime("%H:%M"), co.strftime("%H:%M") if co else "",
                    round(_dur(s.clock_in, s.clock_out) / 3600, 2), "yes" if s.late else "no", s.source,
                    s.country or "", s.network_name or s.network or "", " ".join(s.flags or [])])
    audit(ctx, "export.downloaded", "attendance", None, {"from": str(day_from), "to": str(day_to)})
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="attendance_{day_from}_{day_to}.csv"'})


@router.get("/employees/{profile_id}/timeline")
def emp_timeline(profile_id: uuid.UUID, day: date | None = None, ctx: TenantContext = Depends(require("attendance.view"))):
    p = load_profile(ctx, profile_id, "attendance.view")
    start, end = day_bounds(ctx, day)
    segs, ev = _timeline(ctx, p.id, start, end)
    show_apps = ctx.dept_allowed("activity.view", p.department_id)
    hist = _sessions(ctx, [p.id], start - timedelta(days=14), end)
    return {"timeline": segs, "breaks": [_brk_json(b) for b in _breaks(ctx, [p.id], start, end)],
            "sessions_today": [_sess_json(s) for s in _sessions(ctx, [p.id], start, end)],
            "history": [_sess_json(s) for s in reversed(hist)],
            "events": [{"type": e.type, "state": e.state, "server_ts": e.server_ts.isoformat(), "source": e.source,
                        "meta": e.meta if show_apps else {k: v for k, v in e.meta.items() if k not in ("app",)}}
                       for e in ev if e.server_ts >= start][-60:]}


class Correction(BaseModel):
    model_config = {"extra": "forbid"}
    clock_in: datetime | None = None
    clock_out: datetime | None = None
    reason: str = Field(min_length=3, max_length=300)


@router.patch("/attendance/sessions/{sid}")
def correct(sid: uuid.UUID, body: Correction, ctx: TenantContext = Depends(require("attendance.manage"))):
    s = ctx.db.get(AttendanceSession, sid) or err(404, "NOT_FOUND")
    load_profile(ctx, s.employee_profile_id, "attendance.manage")
    before = _sess_json(s)
    if body.clock_in:
        s.clock_in = body.clock_in
    if body.clock_out:
        s.clock_out = body.clock_out
    if s.clock_out and s.clock_out < s.clock_in:
        err(422, "INVALID_RANGE")
    audit(ctx, "attendance.corrected", "attendance_session", s.id, {"before": before, "after": _sess_json(s), "reason": body.reason})
    return _sess_json(s)


@router.get("/dashboard/metrics")
def metrics(department_id: uuid.UUID | None = None, ctx: TenantContext = Depends(require("reports.view"))):
    start, end = day_bounds(ctx)
    profs = _scoped_profiles(ctx, "reports.view", department_id)
    ids = [p.id for p, m in profs if m.status == "ACTIVE"]
    states = [s.state for s in ctx.db.execute(select(PresenceState).where(PresenceState.employee_profile_id.in_(ids or [uuid.uuid4()]))).scalars()]
    sess = _sessions(ctx, ids, start, end)
    attended = {s.employee_profile_id for s in sess}
    c = lambda st: sum(1 for s in states if s == st)
    tz = ZoneInfo(ctx.org.timezone)
    wd = (datetime.now(tz).weekday() + 1) % 7
    is_workday = wd in ctx.org.settings.get("working_days", [0, 1, 2, 3, 4])
    h, mi = map(int, ctx.org.settings.get("work_start", "09:00").split(":"))
    past_start = datetime.now(tz).time() > time(h, mi)
    return {"total": len(ids), "online": sum(1 for s in states if s in PRESENT), "working": c("WORKING"), "idle": c("IDLE"),
            "on_break": c("ON_BREAK"), "in_meeting": c("IN_MEETING"), "away": c("AWAY"), "clocked_in": c("CLOCKED_IN"),
            "absent": (len(ids) - len(attended)) if (is_workday and past_start) else 0,
            "late": len({s.employee_profile_id for s in sess if s.late}),
            "hours_today": round(sum(_dur(max(s.clock_in, start), min(s.clock_out or now(), end)) for s in sess) / 3600, 1),
            "active_sessions": sum(1 for s in sess if not s.clock_out)}
