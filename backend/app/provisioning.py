"""Tenant provisioning saga. Each step is idempotent (checks before acting) and recorded in
provisioning_jobs, so a crash or a retry at any step is safe."""
import re
import uuid
from datetime import timedelta

from sqlalchemy import select

from .avatars import DEFAULT_POLICY
from .db import tenant_session
from .layout import default_layout, desk_refs
from .models import (AvatarPolicy, Department, Desk, Floor, Membership, MonitoringPolicy, Organization,
                     ProvisioningJob, Subscription, SubscriptionPlan)
from .security import now
from .services import audit, system_role

GULF_WEEK = {"SA", "AE", "KW", "QA", "BH", "OM", "JO", "EG", "IQ", "YE", "LY", "SY", "PS"}
TZ = {"JO": "Asia/Amman", "SA": "Asia/Riyadh", "AE": "Asia/Dubai", "KW": "Asia/Kuwait", "QA": "Asia/Qatar",
      "BH": "Asia/Bahrain", "OM": "Asia/Muscat", "EG": "Africa/Cairo", "PS": "Asia/Hebron", "US": "America/New_York",
      "GB": "Europe/London"}
INDUSTRY_DEPTS = {
    "technology": [("الهندسة", "Engineering", "#2ec4a6"), ("التصميم", "Design", "#ff8fb1"), ("الإدارة", "Management", "#7aa7ff")],
    "marketing": [("الحملات", "Campaigns", "#f0b23c"), ("المحتوى", "Content", "#ff8fb1"), ("الإدارة", "Management", "#7aa7ff")],
}
DEFAULT_DEPTS = [("العمليات", "Operations", "#2ec4a6"), ("المبيعات", "Sales", "#f0b23c"), ("الإدارة", "Management", "#7aa7ff")]


def default_settings(country: str) -> dict:
    return {"working_days": [0, 1, 2, 3, 4] if country in GULF_WEEK else [1, 2, 3, 4, 5],  # 0=Sunday
            "work_start": "09:00", "work_end": "17:00", "grace_minutes": 10, "allow_web_clock_in": True,
            "office_visibility": "all", "name_tag": {"lang": "ar", "show_title": True}, "demo": False,
            # attendance security: approved computers only; unusual network / country -> alert (company can switch to block)
            "device_mode": "registered", "require_device_approval": True, "max_devices": 2,
            "network_mode": "flag", "country_mode": "flag", "allowed_countries": [country]}


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s[:40] or "company"


STEPS = ["settings", "departments", "monitoring_policy", "office", "avatar_policy", "subscription", "activate"]


def run_provisioning(org_id: uuid.UUID, owner_membership_id: uuid.UUID | None = None):
    """Runs (or resumes) all steps. Returns final status."""
    with tenant_session(org_id) as db:
        org = db.get(Organization, org_id)
        if org.status == "ACTIVE":
            return "ACTIVE"
        org.status = "PROVISIONING"
    for step in STEPS:
        with tenant_session(org_id) as db:
            job = db.execute(select(ProvisioningJob).where(ProvisioningJob.step == step)).scalar_one_or_none()
            if job and job.status == "DONE":
                continue
            if not job:
                job = ProvisioningJob(organization_id=org_id, step=step, status="RUNNING", attempts=0)
                db.add(job)
            job.attempts += 1
            job.status = "RUNNING"
            db.flush()
            try:
                with db.begin_nested():
                    _step(db, db.get(Organization, org_id), step, owner_membership_id)
                job.status, job.last_error = "DONE", None
            except Exception as ex:  # recorded; owner sees Retry
                job.status, job.last_error = "FAILED", str(ex)[:500]
                return "FAILED"
            job.updated_at = now()
    return "ACTIVE"


def _step(db, org: Organization, step: str, owner_mid):
    oid = org.id
    if step == "settings":
        if not org.settings:
            org.settings = default_settings(org.country)
    elif step == "departments":
        if not db.execute(select(Department.id).limit(1)).first():
            for ar, en, c in INDUSTRY_DEPTS.get(org.industry, DEFAULT_DEPTS):
                db.add(Department(organization_id=oid, name=ar, name_en=en, color=c))
    elif step == "monitoring_policy":
        if not db.execute(select(MonitoringPolicy.id).limit(1)).first():
            db.add(MonitoringPolicy(organization_id=oid, name="الحضور فقط", is_default=True, requires_ack=True,
                                    config={"attendance": True, "heartbeat": True, "idle_detection": True, "idle_minutes": 5,
                                            "app_metadata": False, "screenshots": False}))
    elif step == "office":
        if not db.execute(select(Floor.id).limit(1)).first():
            lay = default_layout(org.size_band)
            f = Floor(organization_id=oid, name="الطابق الأول", level=1, layout=lay, version=1)
            db.add(f)
            db.flush()
            for ref in desk_refs(lay):
                db.add(Desk(organization_id=oid, floor_id=f.id, ref=ref))
    elif step == "avatar_policy":
        if not db.get(AvatarPolicy, oid):
            db.add(AvatarPolicy(organization_id=oid, config=dict(DEFAULT_POLICY)))
    elif step == "subscription":
        if not db.execute(select(Subscription.id)).first():
            plan = db.execute(select(SubscriptionPlan).where(SubscriptionPlan.key == "FREE_TRIAL")).scalar_one()
            db.add(Subscription(organization_id=oid, plan_id=plan.id, status="TRIALING",
                                trial_ends_at=now() + timedelta(days=plan.trial_days or 14)))
    elif step == "activate":
        org.status = "ACTIVE"
        org.status_changed_at = now()
        audit(db, "org.provisioned", "organization", oid, org_id=oid, actor=owner_mid, actor_kind="SYSTEM")
