"""Attendance security for managers: networks to approve, devices waiting, flagged clock-ins."""
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select

from ..attendance_security import security
from ..db import platform_session
from ..models import AttendanceSession, Device, EmployeeProfile, KnownNetwork, Membership, User
from ..security import now
from ..services import audit
from ..tenant import TenantContext, err, require
from .people import load_profile

router = APIRouter(prefix="/api/v1", tags=["attendance-security"])


def _scope(ctx: TenantContext, perm: str):
    q = select(EmployeeProfile, Membership).join(Membership, Membership.id == EmployeeProfile.membership_id).where(Membership.status != "REMOVED")
    if not ctx.org_wide(perm):
        q = q.where(EmployeeProfile.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    rows = ctx.db.execute(q).all()
    with platform_session() as p:
        names = {u.id: u.full_name for u in p.execute(select(User).where(User.id.in_([m.user_id for _, m in rows] or [uuid.uuid4()]))).scalars()}
    return {p.id: (p, m, names.get(m.user_id)) for p, m in rows}


def _net_json(n: KnownNetwork, name=None):
    return {"id": str(n.id), "employee_id": str(n.employee_profile_id), "employee_name": name, "key": n.key, "name": n.name,
            "country": n.country, "status": n.status, "auto": n.auto, "first_seen_at": n.first_seen_at.isoformat(),
            "last_seen_at": n.last_seen_at and n.last_seen_at.isoformat()}


@router.get("/networks")
def networks(status: str | None = None, ctx: TenantContext = Depends(require("devices.manage"))):
    emps = _scope(ctx, "devices.manage")
    q = select(KnownNetwork).where(KnownNetwork.employee_profile_id.in_(list(emps) or [uuid.uuid4()]))
    if status:
        q = q.where(KnownNetwork.status == status)
    return {"items": [_net_json(n, emps[n.employee_profile_id][2]) for n in ctx.db.execute(q.order_by(KnownNetwork.first_seen_at.desc())).scalars()]}


@router.post("/networks/{nid}/{action}")
def decide_network(nid: uuid.UUID, action: str, ctx: TenantContext = Depends(require("devices.manage"))):
    if action not in ("approve", "reject"):
        err(404, "NOT_FOUND")
    n = ctx.db.get(KnownNetwork, nid) or err(404, "NOT_FOUND")
    load_profile(ctx, n.employee_profile_id, "devices.manage")
    n.status, n.decided_by = ("APPROVED" if action == "approve" else "REJECTED"), ctx.membership_id
    audit(ctx, f"network.{action}d", "employee", n.employee_profile_id, {"network": n.key, "name": n.name})
    return _net_json(n)


@router.get("/me/networks")
def my_networks(ctx: TenantContext = Depends(require("self.attendance"))):
    if not ctx.profile:
        return {"items": [], "security": security(ctx.org)}
    q = select(KnownNetwork).where(KnownNetwork.employee_profile_id == ctx.profile.id).order_by(KnownNetwork.first_seen_at)
    return {"items": [_net_json(n) for n in ctx.db.execute(q).scalars()], "security": security(ctx.org)}


@router.get("/attendance/alerts")
def alerts(days: int = 7, ctx: TenantContext = Depends(require("attendance.view"))):
    """What needs a manager's attention: devices waiting for approval, unusual networks, flagged clock-ins."""
    emps = _scope(ctx, "attendance.view")
    ids = list(emps) or [uuid.uuid4()]
    can_decide = ctx.can("devices.manage")
    mids = {m.id: pid for pid, (_, m, _) in emps.items()}
    pending_devices = [{"id": str(d.id), "name": d.name, "os": d.os, "kind": d.kind, "enrolled_at": d.enrolled_at.isoformat(),
                        "employee_id": str(mids[d.membership_id]), "employee_name": emps[mids[d.membership_id]][2]}
                       for d in ctx.db.execute(select(Device).where(Device.status == "PENDING", Device.membership_id.in_(list(mids) or [uuid.uuid4()]))).scalars()]
    pending_networks = [_net_json(n, emps[n.employee_profile_id][2]) for n in ctx.db.execute(
        select(KnownNetwork).where(KnownNetwork.status == "PENDING", KnownNetwork.employee_profile_id.in_(ids))).scalars()]
    since = now() - timedelta(days=min(max(days, 1), 31))
    flagged = []
    for s in ctx.db.execute(select(AttendanceSession).where(AttendanceSession.employee_profile_id.in_(ids), AttendanceSession.clock_in >= since)
                            .order_by(AttendanceSession.clock_in.desc())).scalars():
        if s.flags:
            flagged.append({"session_id": str(s.id), "employee_id": str(s.employee_profile_id), "employee_name": emps[s.employee_profile_id][2],
                            "clock_in": s.clock_in.isoformat(), "flags": s.flags, "country": s.country, "network": s.network,
                            "network_name": s.network_name, "ip": s.ip})
    return {"can_decide": can_decide, "security": security(ctx.org), "pending_devices": pending_devices,
            "pending_networks": pending_networks, "flagged_sessions": flagged[:200]}
