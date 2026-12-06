"""Platform (super admin) API. Separate login and token audience; uses the privileged DB role.
Every call writes platform_audit_logs. Member counts only — no employee activity is exposed here."""
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select

from ..db import platform_session
from ..models import (AuditLog, Device, EmployeeProfile, Membership, Organization, PlatformAuditLog, PlatformStaff,
                      Subscription, SubscriptionEvent, SubscriptionPlan, User, UserSession, PresenceState)
from ..presence import hub
from ..ratelimit import limit
from ..security import decode_access_token, now, verify_password
from ..tenant import err
from .auth import _issue

router = APIRouter(prefix="/platform/v1", tags=["platform"])


class Staff:
    def __init__(self, user_id, ip):
        self.user_id, self.ip = user_id, ip


def staff(request: Request) -> Staff:
    h = request.headers.get("authorization", "")
    try:
        p = decode_access_token(h[7:], "platform")
    except Exception:
        err(401, "UNAUTHENTICATED")
    with platform_session() as db:
        if not db.get(PlatformStaff, uuid.UUID(p["sub"])):
            err(403, "FORBIDDEN")
        s = db.get(UserSession, uuid.UUID(p["sid"]))
        if not s or s.revoked_at:
            err(401, "UNAUTHENTICATED")
    return Staff(uuid.UUID(p["sub"]), request.client.host if request.client else None)


def plog(db, st: Staff, action, org_id=None, data=None):
    db.add(PlatformAuditLog(staff_user_id=st.user_id, organization_id=org_id, action=action, data=data or {}, ip=st.ip))


class Login(BaseModel):
    model_config = {"extra": "forbid"}
    email: str = Field(max_length=320)
    password: str


@router.post("/auth/login")
def login(body: Login, request: Request, response: Response):
    limit(request, "platform-login", 10, 60)
    with platform_session() as db:
        u = db.execute(select(User).where(User.email == body.email.lower())).scalar_one_or_none()
        if not u or not db.get(PlatformStaff, u.id) or not verify_password(body.password, u.password_hash):
            err(401, "INVALID_CREDENTIALS")
        db.add(PlatformAuditLog(staff_user_id=u.id, action="platform.login", ip=request.client.host if request.client else None))
        return _issue(db, u, response, kind="platform")


@router.get("/metrics")
def metrics(st: Staff = Depends(staff)):
    with platform_session() as db:
        orgs = db.execute(select(Organization.status, func.count()).group_by(Organization.status)).all()
        plans = db.execute(select(SubscriptionPlan.key, func.count()).join(Subscription, Subscription.plan_id == SubscriptionPlan.id)
                           .group_by(SubscriptionPlan.key)).all()
        seats = db.scalar(select(func.count()).select_from(EmployeeProfile).join(Membership, Membership.id == EmployeeProfile.membership_id)
                          .where(Membership.status == "ACTIVE"))
        online = db.scalar(select(func.count()).select_from(PresenceState).where(PresenceState.state.notin_(["OFFLINE", "CLOCKED_OUT"])))
        devices = db.scalar(select(func.count()).select_from(Device).where(Device.last_seen_at > now() - timedelta(days=1)))
        dau = db.scalar(select(func.count()).select_from(User).where(User.last_login_at > now() - timedelta(days=1)))
        pending = db.scalar(select(func.count()).select_from(Subscription).where(Subscription.requested_plan_id.isnot(None)))
        plog(db, st, "platform.metrics.viewed")
        return {"organizations_by_status": dict(orgs), "subscriptions_by_plan": dict(plans), "total_employees": seats,
                "online_now": online, "active_devices_24h": devices, "daily_active_users": dau,
                "registered_organizations": sum(c for _, c in orgs), "active_organizations": dict(orgs).get("ACTIVE", 0),
                "pending_plan_requests": pending,
                "websocket_connections": sum(len(v) for v in hub.sockets.values())}


@router.get("/organizations")
def orgs(q: str = "", st: Staff = Depends(staff)):
    with platform_session() as db:
        members = dict(db.execute(select(Membership.organization_id, func.count()).where(Membership.status == "ACTIVE")
                                  .group_by(Membership.organization_id)).all())
        subs = {s.organization_id: (s, p) for s, p in db.execute(select(Subscription, SubscriptionPlan)
                                                                  .join(SubscriptionPlan, SubscriptionPlan.id == Subscription.plan_id)).all()}
        plan_keys = dict(db.execute(select(SubscriptionPlan.id, SubscriptionPlan.key)).all())
        qq = select(Organization).order_by(Organization.created_at.desc())
        if q:
            qq = qq.where(Organization.name.ilike(f"%{q}%") | Organization.slug.ilike(f"%{q}%"))
        out = []
        for o in db.execute(qq).scalars():
            s, p = subs.get(o.id, (None, None))
            out.append({"id": str(o.id), "name": o.name, "slug": o.slug, "country": o.country, "industry": o.industry,
                        "status": o.status, "created_at": o.created_at.isoformat(), "members": members.get(o.id, 0),
                        "plan": p.key if p else None, "subscription_status": s.status if s else None,
                        "trial_ends_at": s.trial_ends_at.isoformat() if s and s.trial_ends_at else None,
                        "requested_plan": plan_keys.get(s.requested_plan_id) if s and s.requested_plan_id else None,
                        "requested_at": s.requested_at.isoformat() if s and s.requested_at else None,
                        "request_note": s.request_note if s else None,
                        "demo": bool((o.settings or {}).get("demo"))})
        plog(db, st, "platform.organizations.listed")
        return {"items": out}


class StatusBody(BaseModel):
    model_config = {"extra": "forbid"}
    reason: str = Field(min_length=3, max_length=300)


TRANSITIONS = {"activate": ({"PENDING", "PROVISIONING", "SUSPENDED", "DEACTIVATED"}, "ACTIVE"),
               "suspend": ({"ACTIVE"}, "SUSPENDED"), "reactivate": ({"SUSPENDED", "DEACTIVATED"}, "ACTIVE"),
               "deactivate": ({"ACTIVE", "SUSPENDED"}, "DEACTIVATED")}


@router.post("/organizations/{org_id}/{action}")
def org_action(org_id: uuid.UUID, action: str, body: StatusBody, st: Staff = Depends(staff)):
    if action not in TRANSITIONS:
        err(404, "NOT_FOUND")
    frm, to = TRANSITIONS[action]
    with platform_session() as db:
        o = db.get(Organization, org_id) or err(404, "NOT_FOUND")
        if o.status not in frm:
            err(409, "INVALID_TRANSITION", f"{action} not allowed from {o.status}")
        old, o.status, o.status_changed_at = o.status, to, now()
        db.add(AuditLog(organization_id=o.id, actor_kind="PLATFORM", action="org.status_changed",
                        data={"from": old, "to": to, "reason": body.reason}))
        plog(db, st, f"org.{action}", o.id, {"from": old, "to": to, "reason": body.reason})
    if to != "ACTIVE":
        hub.close_org(str(org_id), 4423)
    return {"ok": True, "status": to}


class SubPatch(BaseModel):
    model_config = {"extra": "forbid"}
    plan_key: str | None = None
    extend_trial_days: int | None = Field(default=None, ge=1, le=90)
    status: str | None = Field(default=None, pattern="^(TRIALING|ACTIVE|PAST_DUE|GRACE|EXPIRED|CANCELED)$")
    overrides: dict | None = None


@router.patch("/organizations/{org_id}/subscription")
def patch_sub(org_id: uuid.UUID, body: SubPatch, st: Staff = Depends(staff)):
    with platform_session() as db:
        s = db.execute(select(Subscription).where(Subscription.organization_id == org_id)).scalar_one_or_none() or err(404, "NOT_FOUND")
        d = body.model_dump(exclude_unset=True)
        if body.plan_key:
            p = db.execute(select(SubscriptionPlan).where(SubscriptionPlan.key == body.plan_key)).scalar_one_or_none() or err(404, "NOT_FOUND")
            s.plan_id = p.id
        if body.extend_trial_days:
            s.trial_ends_at = max(s.trial_ends_at or now(), now()) + timedelta(days=body.extend_trial_days)
            if s.status == "EXPIRED":
                s.status = "TRIALING"
        if body.status:
            s.status = body.status
        if body.overrides is not None:
            s.overrides = body.overrides
        s.updated_at = now()
        db.add(AuditLog(organization_id=org_id, actor_kind="PLATFORM", action="subscription.changed", data=d))
        plog(db, st, "subscription.changed", org_id, d)
    return {"ok": True}


class DecisionBody(BaseModel):
    model_config = {"extra": "forbid"}
    note: str | None = Field(default=None, max_length=300)


@router.post("/organizations/{org_id}/plan-request/{decision}")
def decide_plan_request(org_id: uuid.UUID, decision: str, body: DecisionBody, st: Staff = Depends(staff)):
    """Manual approval while there is no payment gateway: approve activates the requested plan."""
    if decision not in ("approve", "reject"):
        err(404, "NOT_FOUND")
    with platform_session() as db:
        s = db.execute(select(Subscription).where(Subscription.organization_id == org_id).with_for_update()).scalar_one_or_none() \
            or err(404, "NOT_FOUND")
        if not s.requested_plan_id:
            err(409, "NO_PENDING_REQUEST")
        plan = db.get(SubscriptionPlan, s.requested_plan_id)
        d = {"plan": plan.key, "note": body.note}
        if decision == "approve":
            d["from"] = db.get(SubscriptionPlan, s.plan_id).key
            s.plan_id, s.status, s.payment_status = plan.id, "ACTIVE", "MANUAL"
        s.requested_plan_id, s.requested_at, s.request_note, s.updated_at = None, None, None, now()
        db.add(SubscriptionEvent(organization_id=org_id, type=f"plan_request_{decision}d", data=d))
        db.add(AuditLog(organization_id=org_id, actor_kind="PLATFORM", action=f"subscription.plan_request_{decision}d", data=d))
        plog(db, st, f"subscription.plan_request_{decision}d", org_id, d)
    return {"ok": True}


@router.get("/contact-messages")
def contact_messages(status: str | None = None, st: Staff = Depends(staff)):
    from ..models import ContactMessage
    with platform_session() as db:
        q = select(ContactMessage).order_by(ContactMessage.created_at.desc()).limit(300)
        if status:
            q = q.where(ContactMessage.status == status)
        items = [{"id": str(m.id), "name": m.name, "email": m.email, "phone": m.phone, "company": m.company, "topic": m.topic,
                  "message": m.message, "status": m.status, "created_at": m.created_at.isoformat()} for m in db.execute(q).scalars()]
        new = db.scalar(select(func.count()).select_from(ContactMessage).where(ContactMessage.status == "NEW"))
        plog(db, st, "platform.contact.viewed")
    return {"items": items, "new": new}


class ContactStatus(BaseModel):
    model_config = {"extra": "forbid"}
    status: str


@router.patch("/contact-messages/{mid}")
def contact_status(mid: uuid.UUID, body: ContactStatus, st: Staff = Depends(staff)):
    from ..models import ContactMessage
    if body.status not in ("NEW", "READ", "ARCHIVED"):
        err(422, "INVALID_STATUS")
    with platform_session() as db:
        m = db.get(ContactMessage, mid) or err(404, "NOT_FOUND")
        m.status = body.status
        plog(db, st, "platform.contact.status", None, {"id": str(mid), "status": body.status})
    return {"ok": True}


@router.get("/plans")
def plans(st: Staff = Depends(staff)):
    with platform_session() as db:
        return {"items": [{"id": str(p.id), "key": p.key, "name_ar": p.name_ar, "name_en": p.name_en, "price_monthly": p.price_monthly,
                           "currency": p.currency, "unit": p.unit, "trial_days": p.trial_days, "entitlements": p.entitlements,
                           "is_public": p.is_public, "is_active": p.is_active, "sort": p.sort}
                          for p in db.execute(select(SubscriptionPlan).order_by(SubscriptionPlan.sort)).scalars()]}


class PlanPatch(BaseModel):
    model_config = {"extra": "forbid"}
    name_ar: str | None = None
    name_en: str | None = None
    price_monthly: float | None = None
    currency: str | None = Field(default=None, pattern="^[A-Z]{3}$")
    entitlements: dict | None = None
    is_public: bool | None = None
    is_active: bool | None = None


@router.patch("/plans/{key}")
def patch_plan(key: str, body: PlanPatch, st: Staff = Depends(staff)):
    with platform_session() as db:
        p = db.execute(select(SubscriptionPlan).where(SubscriptionPlan.key == key)).scalar_one_or_none() or err(404, "NOT_FOUND")
        d = body.model_dump(exclude_unset=True)
        if "entitlements" in d:
            for k, v in d["entitlements"].items():
                if k.startswith("max_") and (not isinstance(v, int) or v < -1):
                    err(422, "INVALID_ENTITLEMENT", k)
        for k, v in d.items():
            setattr(p, k, v)
        plog(db, st, "plan.updated", None, {"plan": key, **d})
    return {"ok": True}


@router.get("/audit-logs")
def paudit(st: Staff = Depends(staff)):
    with platform_session() as db:
        rows = db.execute(select(PlatformAuditLog).order_by(PlatformAuditLog.id.desc()).limit(300)).scalars()
        return {"items": [{"id": r.id, "action": r.action, "organization_id": str(r.organization_id) if r.organization_id else None,
                           "data": r.data, "ip": r.ip, "created_at": r.created_at.isoformat()} for r in rows]}


@router.get("/health")
def health(st: Staff = Depends(staff)):
    with platform_session() as db:
        db.execute(select(1))
    return {"database": "ok", "websocket_connections": sum(len(v) for v in hub.sockets.values())}
