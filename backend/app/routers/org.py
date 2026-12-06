import base64
import io
import uuid

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..models import (Announcement, AuditLog, MonitoringPolicy, Organization, PolicyAcknowledgement, Subscription,
                      SubscriptionEvent, SubscriptionPlan, User, Membership)
from ..db import platform_session
from ..security import now
from ..attendance_security import validate_settings
from ..services import audit, entitlements, seats_used
from ..tenant import TenantContext, err, require, tenant_ctx, tenant_ctx_owner_locked

router = APIRouter(prefix="/api/v1", tags=["organization"])


class Strict(BaseModel):
    model_config = {"extra": "forbid"}


def org_json(o: Organization):
    return {"id": str(o.id), "slug": o.slug, "name": o.name, "name_en": o.name_en, "company_email": o.company_email,
            "country": o.country, "timezone": o.timezone, "industry": o.industry, "size_band": o.size_band,
            "logo": o.logo, "status": o.status, "settings": o.settings,
            "onboarding_completed": bool(o.onboarding_completed_at)}


@router.get("/me/context")
def my_context(ctx: TenantContext = Depends(tenant_ctx_owner_locked, scope="function")):
    pol = ctx.db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one_or_none()
    ack = pol and ctx.db.execute(select(PolicyAcknowledgement.id).where(PolicyAcknowledgement.membership_id == ctx.membership_id,
                                                                        PolicyAcknowledgement.policy_id == pol.id,
                                                                        PolicyAcknowledgement.version == pol.version)).first()
    with platform_session() as p:
        u = p.get(User, ctx.user_id)
    return {"organization": org_json(ctx.org), "role": ctx.role_key, "permissions": sorted(ctx.permissions),
            "department_scoped": sorted(ctx.dept_scoped), "department_scope": [str(d) for d in ctx.department_scope],
            "membership_id": str(ctx.membership_id), "employee_id": str(ctx.profile.id) if ctx.profile else None,
            "user": {"id": str(u.id), "full_name": u.full_name, "email": u.email},
            "entitlements": entitlements(ctx.db, ctx.org_id),
            "policy_ack_required": bool(pol and pol.requires_ack and not ack and ctx.profile is not None)}


class OrgPatch(Strict):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    name_en: str | None = Field(default=None, max_length=160)
    timezone: str | None = None
    country: str | None = Field(default=None, pattern=r"^[A-Z]{2}$")
    settings: dict | None = None
    onboarding_completed: bool | None = None


SECURITY_KEYS = {"device_mode", "require_device_approval", "max_devices", "network_mode", "country_mode", "allowed_countries",
                 "mobile_check_minutes"}
SETTINGS_KEYS = {"working_days", "work_start", "work_end", "grace_minutes", "allow_web_clock_in", "office_visibility",
                 "name_tag", "demo_simulation"} | SECURITY_KEYS


SCHEDULE_KEYS = {"working_days", "work_start", "work_end", "grace_minutes", "allow_web_clock_in", "office_visibility"}


@router.patch("/organization")
def patch_org(body: OrgPatch, ctx: TenantContext = Depends(tenant_ctx, scope="function")):
    o = ctx.org
    d = body.model_dump(exclude_unset=True)
    schedule_only = set(d) == {"settings"} and set(d["settings"]) <= SCHEDULE_KEYS
    if not (ctx.can("organization.manage") or (schedule_only and ctx.can("schedules.manage"))):
        err(403, "FORBIDDEN", "missing permission organization.manage")
    for k in ("name", "name_en", "timezone", "country"):
        if k in d:
            setattr(o, k, d[k])
    if "settings" in d:
        bad = set(d["settings"]) - SETTINGS_KEYS
        if bad:
            err(422, "UNKNOWN_SETTINGS", ",".join(bad))
        validate_settings(d["settings"])
        if "demo_simulation" in d["settings"] and not o.settings.get("demo"):
            err(409, "NOT_A_DEMO_ORG", "Simulation is only available for demo companies")
        o.settings = {**o.settings, **d["settings"]}
    if d.get("onboarding_completed"):
        o.onboarding_completed_at = now()
    audit(ctx, "organization.updated", "organization", o.id, {k: v for k, v in d.items() if k != "settings"} | {"settings": d.get("settings")})
    return org_json(o)


@router.post("/organization/logo")
async def upload_logo(file: UploadFile = File(...), ctx: TenantContext = Depends(require("organization.manage"))):
    raw = await file.read(2_000_001)
    if len(raw) > 2_000_000:
        err(413, "TOO_LARGE")
    try:  # re-encode server-side (drops any embedded payloads)
        from PIL import Image
        im = Image.open(io.BytesIO(raw)).convert("RGBA")
        im.thumbnail((256, 256))
        out = io.BytesIO()
        im.save(out, "PNG", optimize=True)
    except Exception:
        err(422, "INVALID_IMAGE", "Upload a PNG or JPG image")
    ctx.org.logo = "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()
    audit(ctx, "organization.logo_changed", "organization", ctx.org_id)
    return {"logo": ctx.org.logo}


# ------------------------------------------------------------------ subscription
@router.get("/subscription")
def get_sub(ctx: TenantContext = Depends(tenant_ctx_owner_locked, scope="function")):
    if not ctx.can("subscription.view"):
        err(403, "FORBIDDEN")
    s = ctx.db.execute(select(Subscription)).scalar_one()
    plan = ctx.db.get(SubscriptionPlan, s.plan_id)
    plans = ctx.db.execute(select(SubscriptionPlan).where(SubscriptionPlan.is_active.is_(True)).order_by(SubscriptionPlan.sort)).scalars()
    req = ctx.db.get(SubscriptionPlan, s.requested_plan_id) if s.requested_plan_id else None
    return {"status": s.status, "plan": plan.key, "plan_name": plan.name_ar, "trial_ends_at": s.trial_ends_at and s.trial_ends_at.isoformat(),
            "payment_status": s.payment_status,
            "requested_plan": req.key if req else None, "requested_plan_name": req.name_ar if req else None,
            "requested_at": s.requested_at and s.requested_at.isoformat(), "request_note": s.request_note,
            "cancel_at_period_end": s.cancel_at_period_end, "entitlements": entitlements(ctx.db, ctx.org_id),
            "seats": seats_used(ctx.db, ctx.org_id),
            "plans": [{"key": p.key, "name_ar": p.name_ar, "name_en": p.name_en, "price_monthly": p.price_monthly,
                       "currency": p.currency, "unit": p.unit, "entitlements": p.entitlements} for p in plans if p.is_public]}


class PlanChange(Strict):
    plan_key: str
    note: str | None = Field(default=None, max_length=300)


@router.post("/subscription/change-plan")
def change_plan(body: PlanChange, ctx: TenantContext = Depends(tenant_ctx_owner_locked, scope="function")):
    """No payment gateway yet: the company REQUESTS a plan; the platform admin approves or rejects it."""
    if not ctx.can("billing.manage"):
        err(403, "FORBIDDEN")
    s = ctx.db.execute(select(Subscription).with_for_update()).scalar_one()
    plan = ctx.db.execute(select(SubscriptionPlan).where(SubscriptionPlan.key == body.plan_key, SubscriptionPlan.is_active.is_(True),
                                                         SubscriptionPlan.is_public.is_(True))).scalar_one_or_none()
    if not plan or plan.key == "FREE_TRIAL":
        err(404, "NOT_FOUND")
    if plan.id == s.plan_id and s.status == "ACTIVE":
        err(409, "ALREADY_ON_PLAN")
    lim = plan.entitlements.get("max_employees", 0)
    used = seats_used(ctx.db, ctx.org_id)
    if lim != -1 and used["active"] + used["pending"] > lim:
        err(409, "DOWNGRADE_BLOCKED", f"You use {used['active']} seats; {plan.name_en} allows {lim}", used=used, limit=lim)
    s.requested_plan_id, s.requested_at, s.request_note, s.updated_at = plan.id, now(), body.note, now()
    ctx.db.add(SubscriptionEvent(organization_id=ctx.org_id, type="plan_requested", data={"plan": plan.key}))
    audit(ctx, "subscription.plan_requested", "subscription", s.id, {"plan": plan.key})
    return {"ok": True, "requested_plan": plan.key}


@router.delete("/subscription/plan-request")
def cancel_plan_request(ctx: TenantContext = Depends(tenant_ctx_owner_locked, scope="function")):
    if not ctx.can("billing.manage"):
        err(403, "FORBIDDEN")
    s = ctx.db.execute(select(Subscription).with_for_update()).scalar_one()
    if not s.requested_plan_id:
        err(404, "NOT_FOUND")
    s.requested_plan_id, s.requested_at, s.request_note, s.updated_at = None, None, None, now()
    ctx.db.add(SubscriptionEvent(organization_id=ctx.org_id, type="plan_request_canceled", data={}))
    audit(ctx, "subscription.plan_request_canceled", "subscription", s.id, {})
    return {"ok": True}


# ------------------------------------------------------------------ monitoring policy
class PolicyBody(Strict):
    name: str = Field(max_length=80)
    config: dict


@router.get("/monitoring-policy")
def get_policy(ctx: TenantContext = Depends(require("organization.view"))):
    p = ctx.db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
    return {"id": str(p.id), "name": p.name, "config": p.config, "version": p.version, "requires_ack": p.requires_ack}


@router.put("/monitoring-policy")
def put_policy(body: PolicyBody, ctx: TenantContext = Depends(require("monitoring.configure"))):
    allowed = {"attendance", "heartbeat", "idle_detection", "idle_minutes", "app_metadata", "screenshots"}
    if set(body.config) - allowed:
        err(422, "UNKNOWN_POLICY_KEYS")
    if body.config.get("screenshots"):
        err(422, "NOT_AVAILABLE", "Screenshots are not available in this version")
    if body.config.get("app_metadata") and not entitlements(ctx.db, ctx.org_id).get("monitoring.app_metadata"):
        err(402, "FEATURE_NOT_IN_PLAN", "monitoring.app_metadata")
    p = ctx.db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
    before = dict(p.config)
    p.name, p.config, p.version, p.updated_at = body.name, {**p.config, **body.config}, p.version + 1, now()
    audit(ctx, "monitoring_policy.updated", "monitoring_policy", p.id, {"before": before, "after": p.config})
    return {"ok": True, "version": p.version}


@router.post("/me/monitoring-policy/acknowledge")
def ack(ctx: TenantContext = Depends(require("self.activity"))):
    p = ctx.db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
    ctx.db.add(PolicyAcknowledgement(organization_id=ctx.org_id, membership_id=ctx.membership_id, policy_id=p.id, version=p.version))
    audit(ctx, "policy.acknowledged", "monitoring_policy", p.id, {"version": p.version})
    return {"ok": True}


# ------------------------------------------------------------------ audit + announcements
@router.get("/audit-logs")
def audit_logs(limit: int = 200, ctx: TenantContext = Depends(require("audit.view"))):
    rows = ctx.db.execute(select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 500))).scalars()
    return {"items": [{"id": a.id, "action": a.action, "actor_kind": a.actor_kind,
                       "actor_membership_id": str(a.actor_membership_id) if a.actor_membership_id else None,
                       "target_type": a.target_type, "target_id": a.target_id, "data": a.data,
                       "created_at": a.created_at.isoformat()} for a in rows]}


class AnnBody(Strict):
    title: str = Field(max_length=160)
    body: str = Field(max_length=4000)


@router.get("/announcements")
def anns(ctx: TenantContext = Depends(require("organization.view"))):
    rows = ctx.db.execute(select(Announcement).order_by(Announcement.created_at.desc()).limit(20)).scalars()
    return {"items": [{"id": str(a.id), "title": a.title, "body": a.body, "created_at": a.created_at.isoformat()} for a in rows]}


@router.post("/announcements", status_code=201)
def post_ann(body: AnnBody, ctx: TenantContext = Depends(require("announcements.publish"))):
    a = Announcement(organization_id=ctx.org_id, author_membership_id=ctx.membership_id, **body.model_dump())
    ctx.db.add(a)
    ctx.db.flush()
    audit(ctx, "announcement.published", "announcement", a.id)
    from ..presence import queue_publish
    queue_publish(ctx.db, ctx.org_id, {"type": "announcement.created", "title": a.title})
    return {"id": str(a.id)}
