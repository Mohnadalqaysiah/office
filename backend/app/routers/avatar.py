import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select

from ..avatars import CATALOG, MODELS, PRESETS, clean_policy, default_appearance, normalize_appearance, validate_appearance
from ..models import Avatar, AvatarPolicy, EmployeeProfile
from ..presence import queue_publish
from ..security import now
from ..services import audit
from ..tenant import TenantContext, err, require
from .people import load_profile

router = APIRouter(prefix="/api/v1", tags=["avatars"])


def policy(ctx: TenantContext) -> dict:
    p = ctx.db.get(AvatarPolicy, ctx.org_id)
    return clean_policy(p.config if p else {})


@router.get("/avatar-catalog")
def catalog(ctx: TenantContext = Depends(require("self.avatar"))):
    pol = policy(ctx)
    models = {k: v for k, v in MODELS.items() if v["cat"] in pol["allowed_categories"] or v["modest"]}
    return {"models": models, "categories": CATALOG["categories"], "presets": PRESETS, "policy": pol}


def _gender(ctx: TenantContext, a: Avatar) -> str:
    p = ctx.db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == a.membership_id)).scalar_one_or_none()
    return p.gender if p and p.gender in ("MALE", "FEMALE") else "MALE"


def _get_avatar(ctx: TenantContext, membership_id) -> Avatar:
    a = ctx.db.execute(select(Avatar).where(Avatar.membership_id == membership_id)).scalar_one_or_none()
    if not a:
        a = Avatar(organization_id=ctx.org_id, membership_id=membership_id, rev=1,
                   appearance=default_appearance(ctx.profile.gender if ctx.profile else "MALE", "", policy(ctx)))
        ctx.db.add(a)
        ctx.db.flush()
    return a


@router.get("/me/avatar")
def get_mine(ctx: TenantContext = Depends(require("self.avatar"))):
    a = _get_avatar(ctx, ctx.membership_id)
    return {"appearance": normalize_appearance(a.appearance, _gender(ctx, a)), "rev": a.rev}


class Save(BaseModel):
    model_config = {"extra": "forbid"}
    appearance: dict
    base_rev: int | None = None


def _save(ctx, a: Avatar, doc: dict, prof_id):
    errs = validate_appearance(doc, policy(ctx))
    if errs:
        err(422, "INVALID_APPEARANCE", "; ".join(errs[:6]), errors=errs)
    a.appearance, a.rev, a.updated_at = doc, a.rev + 1, now()
    if prof_id:
        queue_publish(ctx.db, ctx.org_id, {"type": "avatar.updated", "employee_id": str(prof_id), "rev": a.rev})
    return {"ok": True, "rev": a.rev, "appearance": normalize_appearance(a.appearance)}


@router.put("/me/avatar")
def put_mine(body: Save, ctx: TenantContext = Depends(require("self.avatar"))):
    a = _get_avatar(ctx, ctx.membership_id)
    if body.base_rev is not None and body.base_rev != a.rev:
        err(409, "VERSION_CONFLICT")
    if ctx.profile and body.appearance.get("gender") in ("MALE", "FEMALE"):
        ctx.profile.gender = body.appearance["gender"]
    return _save(ctx, a, body.appearance, ctx.profile.id if ctx.profile else None)


@router.get("/employees/{profile_id}/avatar")
def get_emp(profile_id: uuid.UUID, ctx: TenantContext = Depends(require("employees.view"))):
    p = load_profile(ctx, profile_id, "employees.view")
    a = _get_avatar(ctx, p.membership_id)
    return {"appearance": normalize_appearance(a.appearance, _gender(ctx, a)), "rev": a.rev}


@router.post("/employees/{profile_id}/avatar/reset")
def reset(profile_id: uuid.UUID, ctx: TenantContext = Depends(require("avatars.reset"))):
    p = load_profile(ctx, profile_id, "avatars.reset")
    a = _get_avatar(ctx, p.membership_id)
    name = a.appearance.get("display_name", "")
    out = _save(ctx, a, default_appearance(p.gender, name, policy(ctx)), p.id)
    audit(ctx, "avatar.reset", "employee", p.id)
    return out


class PolicyBody(BaseModel):
    model_config = {"extra": "forbid"}
    customization_enabled: bool
    allowed_categories: list[str]
    default_male: str
    default_female: str
    allow_custom_colors: bool = True


@router.get("/avatar-policy")
def get_policy(ctx: TenantContext = Depends(require("organization.view"))):
    return policy(ctx)


@router.put("/avatar-policy")
def put_policy(body: PolicyBody, ctx: TenantContext = Depends(require("avatars.policy.manage"))):
    if not body.allowed_categories or set(body.allowed_categories) - set(CATALOG["categories"]):
        err(422, "UNKNOWN_CATEGORY")
    for k, g in ((body.default_male, "MALE"), (body.default_female, "FEMALE")):
        if k not in PRESETS or PRESETS[k]["doc"]["gender"] != g:
            err(422, "INVALID_DEFAULT_PRESET")
    p = ctx.db.get(AvatarPolicy, ctx.org_id)
    before = dict(p.config)
    p.config, p.updated_at = body.model_dump(), now()
    audit(ctx, "avatar.policy_changed", "avatar_policy", ctx.org_id, {"before": before, "after": p.config})
    return p.config
