"""Identity + tenant context resolution and permission checks.

The organization comes from the X-Organization-Id header, but it is NEVER trusted alone:
the membership for (token user, header org) is loaded under RLS for that org. No ACTIVE
membership -> 404 (existence of the org is not revealed). Locked org -> 423.
"""
import uuid
from dataclasses import dataclass, field
from typing import Iterator

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import AppSession, set_tenant
from .models import (Membership, MembershipDepartmentScope, MembershipPermission, Organization, Role, RolePermission, User,
                     UserSession, EmployeeProfile)
from .security import decode_access_token, now

LOCKED_STATES = {"SUSPENDED", "DEACTIVATED", "DELETION_PENDING", "PENDING", "PROVISIONING"}


def err(http_status: int, code: str, message: str = "", **details):
    raise HTTPException(http_status, {"code": code, "message": message or code, "details": details})


@dataclass
class Identity:
    user_id: uuid.UUID
    session_id: uuid.UUID


@dataclass
class TenantContext:
    db: Session
    org_id: uuid.UUID
    org: Organization
    user_id: uuid.UUID
    membership_id: uuid.UUID
    role_key: str
    role_rank: int
    permissions: set[str]
    dept_scoped: set[str]          # permissions limited to department scope
    department_scope: set[uuid.UUID] = field(default_factory=set)
    profile: EmployeeProfile | None = None
    ip: str | None = None

    def can(self, perm: str) -> bool:
        return perm in self.permissions

    def org_wide(self, perm: str) -> bool:
        return perm in self.permissions and perm not in self.dept_scoped

    def dept_allowed(self, perm: str, department_id) -> bool:
        if not self.can(perm):
            return False
        if self.org_wide(perm):
            return True
        return department_id is not None and department_id in self.department_scope


def _bearer(request: Request) -> str:
    h = request.headers.get("authorization", "")
    if not h.lower().startswith("bearer "):
        err(401, "UNAUTHENTICATED")
    return h[7:]


def identity(request: Request) -> Identity:
    try:
        p = decode_access_token(_bearer(request), "tenant")
    except Exception:
        err(401, "UNAUTHENTICATED")
    return Identity(uuid.UUID(p["sub"]), uuid.UUID(p["sid"]))


def load_permissions(db: Session, role_id) -> tuple[set[str], set[str]]:
    rows = db.execute(select(RolePermission.permission_key, RolePermission.department_scoped)
                      .where(RolePermission.role_id == role_id)).all()
    return {r[0] for r in rows}, {r[0] for r in rows if r[1]}


def build_context(db: Session, user_id: uuid.UUID, org_id: uuid.UUID, allow_locked_owner_paths=False, ip=None) -> TenantContext:
    set_tenant(db, org_id)
    m = db.execute(select(Membership).where(Membership.user_id == user_id, Membership.organization_id == org_id,
                                            Membership.status == "ACTIVE")).scalar_one_or_none()
    if not m:
        err(404, "NOT_FOUND")
    org = db.get(Organization, org_id)
    role = db.get(Role, m.role_id)
    if org.status in LOCKED_STATES and not (allow_locked_owner_paths and role.key == "COMPANY_OWNER"):
        err(423, "ORG_LOCKED", f"organization is {org.status}", status=org.status)
    perms, scoped = load_permissions(db, role.id)
    for key, granted in db.execute(select(MembershipPermission.permission_key, MembershipPermission.granted)
                                   .where(MembershipPermission.membership_id == m.id)).all():
        (perms.add if granted else perms.discard)(key)      # per-person grants / revokes (GRANTABLE only)
    scope = set(db.execute(select(MembershipDepartmentScope.department_id)
                           .where(MembershipDepartmentScope.membership_id == m.id)).scalars())
    prof = db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == m.id)).scalar_one_or_none()
    return TenantContext(db, org_id, org, user_id, m.id, role.key, role.rank, perms, scoped, scope, prof, ip)


def _ctx_dep(allow_locked: bool):
    def dep(request: Request, ident: Identity = Depends(identity),
            x_organization_id: str | None = Header(default=None)) -> Iterator[TenantContext]:
        if not x_organization_id:
            err(400, "ORG_REQUIRED", "X-Organization-Id header is required")
        try:
            org_id = uuid.UUID(x_organization_id)
        except ValueError:
            err(404, "NOT_FOUND")
        db = AppSession()
        try:
            db.begin()
            ctx = build_context(db, ident.user_id, org_id, allow_locked, request.client.host if request.client else None)
            yield ctx
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()
    return dep


# Use with Depends(..., scope="function"): the transaction commits BEFORE the response is sent, so a client that
# gets 200 always sees its change (FastAPI's default "request" scope commits after the response).
tenant_ctx = _ctx_dep(False)
tenant_ctx_owner_locked = _ctx_dep(True)   # billing / export allowed for owner while suspended


def require(perm: str):
    def dep(ctx: TenantContext = Depends(tenant_ctx, scope="function")) -> TenantContext:
        if not ctx.can(perm):
            err(403, "FORBIDDEN", f"missing permission {perm}", permission=perm)
        return ctx
    return dep
