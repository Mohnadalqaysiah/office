import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select

from ..avatars import normalize_appearance
from ..layout import desk_refs, validate_layout, default_layout
from ..models import (Avatar, Department, Desk, EmployeeProfile, Floor, Membership, PresenceState, Role, User)
from ..db import platform_session
from ..security import now
from ..services import audit
from ..tenant import TenantContext, err, require

router = APIRouter(prefix="/api/v1", tags=["office"])


def visible_fields(ctx: TenantContext, profile: EmployeeProfile) -> str:
    """full = manager view of this person, coarse = colleague view."""
    if ctx.dept_allowed("employees.view", profile.department_id):
        return "full"
    return "coarse"


@router.get("/office/scene")
def scene(ctx: TenantContext = Depends(require("office.view"))):
    floor = ctx.db.execute(select(Floor).order_by(Floor.level)).scalars().first()
    if not floor:
        err(404, "NOT_FOUND")
    depts = {d.id: d for d in ctx.db.execute(select(Department)).scalars()}
    desks = ctx.db.execute(select(Desk).where(Desk.floor_id == floor.id)).scalars().all()
    rows = ctx.db.execute(select(EmployeeProfile, Membership, PresenceState, Avatar, Role)
                          .join(Membership, Membership.id == EmployeeProfile.membership_id)
                          .join(Role, Role.id == Membership.role_id)
                          .outerjoin(PresenceState, PresenceState.employee_profile_id == EmployeeProfile.id)
                          .outerjoin(Avatar, Avatar.membership_id == Membership.id)
                          .where(Membership.status == "ACTIVE")).all()
    uids = [m.user_id for _, m, _, _, _ in rows]
    with platform_session() as p:   # names only, for users who are members of THIS org (ids came from RLS-scoped rows)
        users = {u.id: u for u in p.execute(select(User).where(User.id.in_(uids))).scalars()} if uids else {}
    desk_by_prof = {d.employee_profile_id: d.ref for d in desks if d.employee_profile_id}
    vis = ctx.org.settings.get("office_visibility", "all")
    my_dept = ctx.profile.department_id if ctx.profile else None
    emps = []
    for p, m, ps, av, role in rows:
        u = users.get(m.user_id)
        lvl = visible_fields(ctx, p)
        state = ps.state if ps else "OFFLINE"
        if lvl == "coarse" and vis == "department" and p.department_id != my_dept:
            state = "HIDDEN"
        d = depts.get(p.department_id)
        e = {"id": str(p.id), "name": (av.appearance.get("display_name") if av else None) or u.full_name,
             "full_name": u.full_name, "job_title": p.job_title, "role": role.key,
             "department": {"id": str(d.id), "name": d.name, "color": d.color} if d else None,
             "desk_ref": desk_by_prof.get(p.id), "is_me": p.id == (ctx.profile.id if ctx.profile else None),
             "avatar": normalize_appearance(av.appearance, p.gender or "MALE") if av else None, "avatar_rev": av.rev if av else 0,
             "presence": {"state": state, "since": ps.since.isoformat() if ps else None}}
        if lvl == "full":
            e["presence"]["app"] = ps.app if ps else None
            e["presence"]["last_heartbeat_at"] = ps.last_heartbeat_at.isoformat() if ps and ps.last_heartbeat_at else None
            e["email"] = u.email
            e["detail"] = True
        emps.append(e)
    return {"floor": {"id": str(floor.id), "name": floor.name, "version": floor.version}, "layout": floor.layout,
            "desks": [{"ref": d.ref, "department_id": str(d.department_id) if d.department_id else None,
                       "employee_id": str(d.employee_profile_id) if d.employee_profile_id else None} for d in desks],
            "employees": emps, "visibility": vis, "org": {"name": ctx.org.name, "logo": ctx.org.logo,
                                                          "demo": bool(ctx.org.settings.get("demo"))},
            "server_time": now().isoformat()}


class LayoutBody(BaseModel):
    model_config = {"extra": "forbid"}
    layout: dict
    base_version: int
    force: bool = False


@router.put("/office/layout")
def save_layout(body: LayoutBody, ctx: TenantContext = Depends(require("office.manage"))):
    floor = ctx.db.execute(select(Floor).order_by(Floor.level).with_for_update()).scalars().first()
    if floor.version != body.base_version:
        err(409, "VERSION_CONFLICT", "The office was changed by someone else; reload", version=floor.version)
    errs = validate_layout(body.layout)
    if errs:
        err(422, "INVALID_LAYOUT", "; ".join(errs))
    new_refs = set(desk_refs(body.layout))
    existing = {d.ref: d for d in ctx.db.execute(select(Desk).where(Desk.floor_id == floor.id)).scalars()}
    removed_assigned = [r for r, d in existing.items() if r not in new_refs and d.employee_profile_id]
    if removed_assigned and not body.force:
        err(409, "DESKS_ASSIGNED", "Some removed desks are assigned to employees", desks=removed_assigned)
    for r, d in existing.items():
        if r not in new_refs:
            ctx.db.delete(d)
    for r in new_refs - set(existing):
        ctx.db.add(Desk(organization_id=ctx.org_id, floor_id=floor.id, ref=r))
    floor.layout, floor.version, floor.updated_at = body.layout, floor.version + 1, now()
    audit(ctx, "office.layout_published", "floor", floor.id, {"version": floor.version, "desks": len(new_refs)})
    from ..presence import queue_publish
    queue_publish(ctx.db, ctx.org_id, {"type": "office.layout_published", "version": floor.version})
    return {"ok": True, "version": floor.version}


@router.post("/office/layout/reset-template")
def reset_layout(ctx: TenantContext = Depends(require("office.manage"))):
    floor = ctx.db.execute(select(Floor).order_by(Floor.level)).scalars().first()
    return save_layout(LayoutBody(layout=default_layout(ctx.org.size_band), base_version=floor.version, force=True), ctx)


class DeskDept(BaseModel):
    model_config = {"extra": "forbid"}
    department_id: uuid.UUID | None


@router.put("/office/desks/{ref}/department")
def desk_dept(ref: str, body: DeskDept, ctx: TenantContext = Depends(require("office.manage"))):
    d = ctx.db.execute(select(Desk).where(Desk.ref == ref)).scalar_one_or_none() or err(404, "NOT_FOUND")
    if body.department_id and not ctx.db.get(Department, body.department_id):
        err(404, "NOT_FOUND")
    d.department_id = body.department_id
    audit(ctx, "desk.department_set", "desk", d.id, {"ref": ref, "department_id": str(body.department_id)})
    return {"ok": True}
