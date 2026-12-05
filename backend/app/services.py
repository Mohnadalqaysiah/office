"""Shared services: audit, entitlements, seats, roles lookup."""
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import (AuditLog, EmployeeProfile, Invitation, Membership, Role, Subscription, SubscriptionPlan,
                     Department)
from .tenant import TenantContext, err


def audit(ctx_or_db, action: str, target_type=None, target_id=None, data=None, org_id=None, actor=None,
          actor_kind="MEMBER"):
    if isinstance(ctx_or_db, TenantContext):
        db, org_id, actor, ip = ctx_or_db.db, ctx_or_db.org_id, ctx_or_db.membership_id, ctx_or_db.ip
    else:
        db, ip = ctx_or_db, None
    db.add(AuditLog(organization_id=org_id, actor_membership_id=actor, actor_kind=actor_kind, action=action,
                    target_type=target_type, target_id=str(target_id) if target_id else None, data=data or {}, ip=ip))


def system_role(db: Session, key: str) -> Role:
    r = db.execute(select(Role).where(Role.organization_id.is_(None), Role.key == key)).scalar_one_or_none()
    if not r:
        err(422, "INVALID_ROLE")
    return r


def entitlements(db: Session, org_id) -> dict:
    sub = db.execute(select(Subscription).where(Subscription.organization_id == org_id)).scalar_one_or_none()
    if not sub:
        return {"max_employees": 0}
    plan = db.get(SubscriptionPlan, sub.plan_id)
    ent = dict(plan.entitlements or {})
    ent.update(sub.overrides or {})
    ent["_plan"] = plan.key
    ent["_status"] = sub.status
    return ent


def seats_used(db: Session, org_id) -> dict:
    active = db.scalar(select(func.count()).select_from(EmployeeProfile).join(Membership, Membership.id == EmployeeProfile.membership_id)
                       .where(EmployeeProfile.organization_id == org_id, EmployeeProfile.end_date.is_(None),
                              Membership.status.in_(["ACTIVE", "SUSPENDED"])))
    pending = db.scalar(select(func.count()).select_from(Invitation).where(Invitation.organization_id == org_id,
                                                                          Invitation.status == "PENDING",
                                                                          Invitation.expires_at > func.now()))
    return {"active": active or 0, "pending": pending or 0}


def check_seats(db: Session, org_id, adding: int, count_pending=True):
    # lock the subscription row so concurrent invites/accepts serialise (race-safe seat counting)
    db.execute(select(Subscription).where(Subscription.organization_id == org_id).with_for_update()).scalar_one_or_none()
    ent = entitlements(db, org_id)
    if ent.get("_status") in ("EXPIRED", "CANCELED"):
        err(402, "SUBSCRIPTION_INACTIVE")
    limit = ent.get("max_employees", 0)
    if limit == -1:
        return
    s = seats_used(db, org_id)
    used = s["active"] + (s["pending"] if count_pending else 0)
    if used + adding > limit:
        err(402, "SEAT_LIMIT_REACHED", f"plan allows {limit} employees", limit=limit, used=used)


def check_departments(db: Session, org_id):
    ent = entitlements(db, org_id)
    lim = ent.get("max_departments", 0)
    if lim != -1 and db.scalar(select(func.count()).select_from(Department).where(Department.organization_id == org_id)) >= lim:
        err(402, "DEPARTMENT_LIMIT_REACHED", f"plan allows {lim} departments", limit=lim)


def require_flag(db, org_id, key):
    if not entitlements(db, org_id).get(key):
        err(402, "FEATURE_NOT_IN_PLAN", key, feature=key)
