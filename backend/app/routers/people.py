import csv
import io
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, update, func

from ..config import settings
from ..db import platform_session
from ..mailer import send_invitation
from ..models import (Department, Desk, EmployeeProfile, Invitation, Membership, MembershipDepartmentScope,
                      PresenceState, Role, User, Device, Avatar)
from ..security import now, random_token, sha256
from ..services import audit, check_departments, check_seats, system_role
from ..tenant import TenantContext, err, require, tenant_ctx

router = APIRouter(prefix="/api/v1", tags=["people"])


class Strict(BaseModel):
    model_config = {"extra": "forbid"}


# ------------------------------------------------------------------ helpers
def employee_rows(ctx: TenantContext, perm="employees.view", profile_id=None):
    q = (select(EmployeeProfile, Membership, User, Role, PresenceState, Desk)
         .join(Membership, Membership.id == EmployeeProfile.membership_id)
         .join(User, User.id == Membership.user_id).join(Role, Role.id == Membership.role_id)
         .outerjoin(PresenceState, PresenceState.employee_profile_id == EmployeeProfile.id)
         .outerjoin(Desk, Desk.employee_profile_id == EmployeeProfile.id)
         .where(Membership.status != "REMOVED"))
    if not ctx.org_wide(perm):
        q = q.where(EmployeeProfile.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    if profile_id:
        q = q.where(EmployeeProfile.id == profile_id)
    return ctx.db.execute(q.order_by(User.full_name)).all()


def emp_json(p, m, u, r, ps, d, depts, full=True):
    out = {"id": str(p.id), "membership_id": str(m.id), "full_name": u.full_name, "name_en": u.display_name_en,
           "job_title": p.job_title, "job_title_en": p.job_title_en, "gender": p.gender,
           "department_id": str(p.department_id) if p.department_id else None,
           "department": depts.get(p.department_id), "role": r.key, "role_name": r.name_ar, "status": m.status,
           "desk_ref": d.ref if d else None, "is_demo": p.is_demo,
           "presence": {"state": ps.state if ps else "OFFLINE", "since": ps.since.isoformat() if ps else None}}
    if full:
        out.update({"email": u.email, "employee_number": p.employee_number,
                    "presence": {**out["presence"], "app": ps.app if ps else None,
                                 "last_heartbeat_at": ps.last_heartbeat_at.isoformat() if ps and ps.last_heartbeat_at else None}})
    return out


def dept_map(ctx):
    return {d.id: {"id": str(d.id), "name": d.name, "name_en": d.name_en, "color": d.color}
            for d in ctx.db.execute(select(Department)).scalars()}


def load_profile(ctx: TenantContext, profile_id: uuid.UUID, perm: str) -> EmployeeProfile:
    p = ctx.db.get(EmployeeProfile, profile_id)          # RLS: another org's id simply isn't found
    if not p or not ctx.dept_allowed(perm, p.department_id):
        err(404, "NOT_FOUND")
    return p


# ------------------------------------------------------------------ employees
@router.get("/employees")
def list_employees(ctx: TenantContext = Depends(require("employees.view"))):
    dm = dept_map(ctx)
    return {"items": [emp_json(*row, dm) for row in employee_rows(ctx)]}


@router.get("/employees/{profile_id}")
def get_employee(profile_id: uuid.UUID, ctx: TenantContext = Depends(require("employees.view"))):
    load_profile(ctx, profile_id, "employees.view")
    rows = employee_rows(ctx, profile_id=profile_id)
    if not rows:
        err(404, "NOT_FOUND")
    return emp_json(*rows[0], dept_map(ctx))


class EmpPatch(Strict):
    job_title: str | None = Field(default=None, max_length=120)
    job_title_en: str | None = Field(default=None, max_length=120)
    department_id: uuid.UUID | None = None
    employee_number: str | None = Field(default=None, max_length=40)
    gender: str | None = Field(default=None, pattern="^(MALE|FEMALE)$")


@router.patch("/employees/{profile_id}")
def patch_employee(profile_id: uuid.UUID, body: EmpPatch, ctx: TenantContext = Depends(require("employees.manage"))):
    p = load_profile(ctx, profile_id, "employees.manage")
    data = body.model_dump(exclude_unset=True)
    if "department_id" in data and data["department_id"]:
        if not ctx.db.get(Department, data["department_id"]) or not ctx.dept_allowed("employees.manage", data["department_id"]):
            err(404, "NOT_FOUND")
    before = {k: str(getattr(p, k)) for k in data}
    for k, v in data.items():
        setattr(p, k, v)
    audit(ctx, "employee.updated", "employee", p.id, {"before": before, "after": {k: str(v) for k, v in data.items()}})
    return {"ok": True}


class RoleBody(Strict):
    role_key: str
    department_ids: list[uuid.UUID] = []


@router.put("/employees/{profile_id}/role")
def set_role(profile_id: uuid.UUID, body: RoleBody, ctx: TenantContext = Depends(require("roles.assign"))):
    p = load_profile(ctx, profile_id, "roles.assign")
    m = ctx.db.get(Membership, p.membership_id)
    new = system_role(ctx.db, body.role_key)
    cur = ctx.db.get(Role, m.role_id)
    if new.rank >= ctx.role_rank and ctx.role_key != "COMPANY_OWNER":
        err(403, "ROLE_ABOVE_OWN", "You cannot grant a role equal to or above your own")
    if ctx.role_key == "HR_MANAGER" and new.key not in ("EMPLOYEE", "DEPARTMENT_MANAGER"):
        err(403, "ROLE_ABOVE_OWN")
    if new.key == "COMPANY_OWNER":
        err(403, "USE_TRANSFER_OWNERSHIP")
    if cur.key == "COMPANY_OWNER":
        owners = ctx.db.scalar(select(func.count()).select_from(Membership).join(Role, Role.id == Membership.role_id)
                               .where(Role.key == "COMPANY_OWNER", Membership.status == "ACTIVE"))
        if owners <= 1:
            err(409, "LAST_OWNER", "Transfer ownership before changing the last owner's role")
    m.role_id = new.id
    ctx.db.execute(MembershipDepartmentScope.__table__.delete().where(MembershipDepartmentScope.membership_id == m.id))
    if new.key == "DEPARTMENT_MANAGER":
        for did in body.department_ids:
            if ctx.db.get(Department, did):
                ctx.db.add(MembershipDepartmentScope(organization_id=ctx.org_id, membership_id=m.id, department_id=did))
    audit(ctx, "role.changed", "membership", m.id, {"from": cur.key, "to": new.key, "departments": [str(d) for d in body.department_ids]})
    return {"ok": True}


@router.post("/employees/{profile_id}/{action}")
def member_action(profile_id: uuid.UUID, action: str, ctx: TenantContext = Depends(require("employees.manage"))):
    if action not in ("suspend", "reactivate", "remove"):
        err(404, "NOT_FOUND")
    p = load_profile(ctx, profile_id, "employees.manage")
    m = ctx.db.get(Membership, p.membership_id)
    if m.id == ctx.membership_id:
        err(409, "CANNOT_CHANGE_SELF")
    if ctx.db.get(Role, m.role_id).key == "COMPANY_OWNER":
        err(409, "LAST_OWNER")
    m.status = {"suspend": "SUSPENDED", "reactivate": "ACTIVE", "remove": "REMOVED"}[action]
    if action == "remove":
        m.removed_at, p.end_date = now(), now().date()
        ctx.db.execute(update(Desk).where(Desk.employee_profile_id == p.id).values(employee_profile_id=None))
    if action in ("suspend", "remove"):
        ctx.db.execute(update(Device).where(Device.membership_id == m.id).values(status="REVOKED"))
        ps = ctx.db.get(PresenceState, p.id)
        if ps:
            ps.state = "OFFLINE"
    audit(ctx, f"membership.{action}", "membership", m.id)
    from ..presence import queue_publish
    queue_publish(ctx.db, ctx.org_id, {"type": "membership.changed", "employee_id": str(p.id)})
    return {"ok": True}


class DeskBody(Strict):
    desk_ref: str | None


@router.put("/employees/{profile_id}/desk")
def assign_desk(profile_id: uuid.UUID, body: DeskBody, ctx: TenantContext = Depends(require("employees.manage"))):
    p = load_profile(ctx, profile_id, "employees.manage")
    ctx.db.execute(update(Desk).where(Desk.employee_profile_id == p.id).values(employee_profile_id=None))
    if body.desk_ref:
        d = ctx.db.execute(select(Desk).where(Desk.ref == body.desk_ref)).scalar_one_or_none()
        if not d:
            err(404, "NOT_FOUND")
        if d.employee_profile_id:
            err(409, "DESK_TAKEN", "This desk is assigned to someone else")
        d.employee_profile_id = p.id
    ctx.db.flush()
    audit(ctx, "desk.assigned", "employee", p.id, {"desk": body.desk_ref})
    from ..presence import queue_publish
    queue_publish(ctx.db, ctx.org_id, {"type": "office.desks_changed"})
    return {"ok": True}


# ------------------------------------------------------------------ departments
class DeptBody(Strict):
    name: str = Field(min_length=1, max_length=80)
    name_en: str | None = Field(default=None, max_length=80)
    color: str = Field(default="#2ec4a6", pattern=r"^#[0-9a-fA-F]{6}$")


@router.get("/departments")
def list_depts(ctx: TenantContext = Depends(require("organization.view"))):
    counts = dict(ctx.db.execute(select(EmployeeProfile.department_id, func.count()).join(Membership, Membership.id == EmployeeProfile.membership_id)
                                 .where(Membership.status == "ACTIVE").group_by(EmployeeProfile.department_id)).all())
    return {"items": [{**v, "employees": counts.get(k, 0)} for k, v in dept_map(ctx).items()]}


@router.post("/departments", status_code=201)
def create_dept(body: DeptBody, ctx: TenantContext = Depends(require("departments.manage"))):
    check_departments(ctx.db, ctx.org_id)
    d = Department(organization_id=ctx.org_id, **body.model_dump())
    ctx.db.add(d)
    ctx.db.flush()
    audit(ctx, "department.created", "department", d.id, body.model_dump())
    return {"id": str(d.id)}


@router.patch("/departments/{dept_id}")
def update_dept(dept_id: uuid.UUID, body: DeptBody, ctx: TenantContext = Depends(require("departments.manage"))):
    d = ctx.db.get(Department, dept_id) or err(404, "NOT_FOUND")
    for k, v in body.model_dump().items():
        setattr(d, k, v)
    audit(ctx, "department.updated", "department", d.id, body.model_dump())
    return {"ok": True}


@router.delete("/departments/{dept_id}")
def delete_dept(dept_id: uuid.UUID, ctx: TenantContext = Depends(require("departments.manage"))):
    d = ctx.db.get(Department, dept_id) or err(404, "NOT_FOUND")
    ctx.db.delete(d)
    audit(ctx, "department.deleted", "department", dept_id)
    return {"ok": True}


@router.get("/roles")
def roles(ctx: TenantContext = Depends(require("organization.view"))):
    rs = ctx.db.execute(select(Role).where(Role.organization_id.is_(None)).order_by(Role.rank.desc())).scalars()
    return {"items": [{"key": r.key, "name_ar": r.name_ar, "name_en": r.name_en, "rank": r.rank,
                       "assignable": r.key != "COMPANY_OWNER" and (r.rank < ctx.role_rank or ctx.role_key == "COMPANY_OWNER")
                       and (ctx.role_key != "HR_MANAGER" or r.key in ("EMPLOYEE", "DEPARTMENT_MANAGER"))} for r in rs]}


# ------------------------------------------------------------------ invitations
class InviteBody(Strict):
    email: EmailStr
    full_name: str | None = Field(default=None, max_length=120)
    role_key: str = "EMPLOYEE"
    department_id: uuid.UUID | None = None
    job_title: str | None = Field(default=None, max_length=120)
    gender: str = Field(default="MALE", pattern="^(MALE|FEMALE)$")


def _create_invite(ctx: TenantContext, body: InviteBody, batch_id=None) -> tuple[Invitation, str]:
    email = body.email.lower()
    role = system_role(ctx.db, body.role_key)
    if role.key == "COMPANY_OWNER" or (role.rank >= ctx.role_rank and ctx.role_key != "COMPANY_OWNER"):
        err(403, "ROLE_ABOVE_OWN")
    if not ctx.org_wide("employees.invite"):
        if role.key != "EMPLOYEE" or not body.department_id or body.department_id not in ctx.department_scope:
            err(403, "OUT_OF_SCOPE", "Department managers can only invite employees into their departments")
    if body.department_id and not ctx.db.get(Department, body.department_id):
        err(404, "NOT_FOUND")
    if ctx.db.execute(select(Invitation.id).where(Invitation.email == email, Invitation.status == "PENDING")).first():
        err(409, "ALREADY_INVITED", "A pending invitation already exists for this email")
    with platform_session() as p:
        uid = p.execute(select(User.id).where(User.email == email)).scalar_one_or_none()
    if uid and ctx.db.execute(select(Membership.id).where(Membership.user_id == uid, Membership.status == "ACTIVE")).first():
        err(409, "ALREADY_MEMBER")
    check_seats(ctx.db, ctx.org_id, 1)
    token = random_token()
    inv = Invitation(organization_id=ctx.org_id, email=email, full_name=body.full_name, role_id=role.id,
                     department_id=body.department_id, job_title=body.job_title, avatar_gender=body.gender,
                     token_hash=sha256(token), status="PENDING", expires_at=now() + timedelta(days=7),
                     invited_by_membership_id=ctx.membership_id, batch_id=batch_id)
    ctx.db.add(inv)
    ctx.db.flush()
    audit(ctx, "invitation.created", "invitation", inv.id, {"email": email, "role": role.key})
    return inv, token


def _link(token):
    return f"{settings.public_url}/invite/accept?t={token}"


@router.post("/invitations", status_code=201)
def invite(body: InviteBody, ctx: TenantContext = Depends(require("employees.invite"))):
    inv, token = _create_invite(ctx, body)
    sent = send_invitation(inv.email, ctx.org.name, _link(token))
    return {"id": str(inv.id), "accept_url": _link(token), "email_sent": sent}


class BulkBody(Strict):
    emails: list[EmailStr] = Field(max_length=500)
    role_key: str = "EMPLOYEE"
    department_id: uuid.UUID | None = None


@router.post("/invitations/bulk", status_code=201)
def bulk(body: BulkBody, ctx: TenantContext = Depends(require("employees.invite"))):
    batch, out = uuid.uuid4(), []
    check_seats(ctx.db, ctx.org_id, len(set(e.lower() for e in body.emails)))
    for e in dict.fromkeys(x.lower() for x in body.emails):
        try:
            with ctx.db.begin_nested():
                inv, tok = _create_invite(ctx, InviteBody(email=e, role_key=body.role_key, department_id=body.department_id), batch)
            out.append({"email": e, "result": "ok", "accept_url": _link(tok), "email_sent": send_invitation(e, ctx.org.name, _link(tok))})
        except Exception as ex:
            out.append({"email": e, "result": getattr(ex, "detail", {}).get("code", "error") if hasattr(ex, "detail") else "error"})
    return {"batch_id": str(batch), "results": out}


@router.post("/invitations/import")
async def import_csv(file: UploadFile = File(...), commit: bool = False, ctx: TenantContext = Depends(require("employees.invite"))):
    raw = (await file.read())[:2_000_000].decode("utf-8-sig", errors="replace")
    rows = list(csv.DictReader(io.StringIO(raw)))[:2000]
    depts = {d.name.strip().lower(): d.id for d in ctx.db.execute(select(Department)).scalars()}
    depts.update({(d.name_en or "").strip().lower(): d.id for d in ctx.db.execute(select(Department)).scalars() if d.name_en})
    seen, results, valid = set(), [], []
    for i, r in enumerate(rows, start=2):
        email = (r.get("email") or "").strip().lower()
        res = {"row": i, "email": email, "full_name": (r.get("full_name") or "").strip()}
        dep = (r.get("department") or "").strip().lower()
        role = (r.get("role") or "EMPLOYEE").strip().upper() or "EMPLOYEE"
        if "@" not in email or "." not in email.split("@")[-1]:
            res["result"] = "invalid_email"
        elif email in seen:
            res["result"] = "duplicate_in_file"
        elif dep and dep not in depts:
            res["result"] = "unknown_department"
        elif role not in ("EMPLOYEE", "DEPARTMENT_MANAGER", "HR_MANAGER", "COMPANY_ADMIN"):
            res["result"] = "invalid_role"
        else:
            res["result"] = "ok"
            valid.append((res, InviteBody(email=email, full_name=res["full_name"] or None, role_key=role,
                                          department_id=depts.get(dep), job_title=(r.get("job_title") or None),
                                          gender="FEMALE" if (r.get("gender") or "").strip().upper().startswith("F") else "MALE")))
        seen.add(email)
        results.append(res)
    if commit:
        batch = uuid.uuid4()
        for res, b in valid:
            try:
                with ctx.db.begin_nested():
                    inv, tok = _create_invite(ctx, b, batch)
                res["accept_url"] = _link(tok)
                res["email_sent"] = send_invitation(b.email, ctx.org.name, _link(tok))
            except Exception as ex:
                d = getattr(ex, "detail", None)
                res["result"] = d.get("code", "error").lower() if isinstance(d, dict) else "error"
    return {"committed": commit, "results": results, "ok": sum(1 for r in results if r["result"] == "ok")}


@router.get("/invitations")
def list_invites(ctx: TenantContext = Depends(require("employees.invite"))):
    q = select(Invitation, Role).join(Role, Role.id == Invitation.role_id).order_by(Invitation.created_at.desc()).limit(300)
    if not ctx.org_wide("employees.invite"):
        q = q.where(Invitation.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    return {"items": [{"id": str(i.id), "email": i.email, "full_name": i.full_name, "role": r.key, "role_name": r.name_ar,
                       "status": "EXPIRED" if i.status == "PENDING" and i.expires_at < now() else i.status,
                       "department_id": str(i.department_id) if i.department_id else None,
                       "expires_at": i.expires_at.isoformat(), "created_at": i.created_at.isoformat()}
                      for i, r in ctx.db.execute(q).all()]}


@router.post("/invitations/{inv_id}/{action}")
def invite_action(inv_id: uuid.UUID, action: str, ctx: TenantContext = Depends(require("employees.invite"))):
    inv = ctx.db.get(Invitation, inv_id)
    if not inv or not ctx.dept_allowed("employees.invite", inv.department_id):
        err(404, "NOT_FOUND")
    if inv.status != "PENDING":
        err(409, "NOT_PENDING")
    if action == "revoke":
        inv.status = "REVOKED"
        audit(ctx, "invitation.revoked", "invitation", inv.id)
        return {"ok": True}
    if action == "resend":
        token = random_token()   # new token invalidates the previous link
        inv.token_hash, inv.expires_at, inv.send_count = sha256(token), now() + timedelta(days=7), inv.send_count + 1
        audit(ctx, "invitation.resent", "invitation", inv.id)
        return {"ok": True, "accept_url": _link(token), "email_sent": send_invitation(inv.email, ctx.org.name, _link(token))}
    err(404, "NOT_FOUND")
