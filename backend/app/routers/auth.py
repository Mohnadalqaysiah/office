import re
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select, update

from ..avatars import default_appearance, DEFAULT_POLICY
from ..config import settings
from ..db import platform_session, tenant_session
from ..models import (Avatar, AvatarPolicy, Department, Desk, EmployeeProfile, Invitation, Membership, Organization, Role, User,
                      UserSession, PresenceState)
from ..provisioning import TZ, run_provisioning, slugify
from ..security import hash_password, make_access_token, now, random_token, sha256, verify_password
from ..services import audit, check_seats
from ..tenant import Identity, err, identity
from ..ratelimit import limit

router = APIRouter(prefix="/api/v1", tags=["auth"])

INDUSTRIES = {"technology", "marketing", "retail", "finance", "healthcare", "education", "consulting", "other"}
SIZES = {"1-10", "11-50", "51-200", "201-1000", "1000+"}


class Strict(BaseModel):
    model_config = {"extra": "forbid"}  # organization_id etc. in bodies are rejected (422)


class RegisterOrg(Strict):
    company_name: str = Field(min_length=2, max_length=120)
    company_email: EmailStr
    country: str = Field(pattern=r"^[A-Z]{2}$")
    timezone: str | None = None
    industry: str
    company_size: str
    owner_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=10, max_length=200)
    locale: str = "ar"
    owner_gender: str = Field(default="MALE", pattern="^(MALE|FEMALE)$")
    accept_terms: bool

    @field_validator("industry")
    @classmethod
    def ind(cls, v):
        if v not in INDUSTRIES:
            raise ValueError("invalid industry")
        return v

    @field_validator("company_size")
    @classmethod
    def size(cls, v):
        if v not in SIZES:
            raise ValueError("invalid size")
        return v


class Login(Strict):
    email: str = Field(max_length=320)
    password: str


def _issue(db, user: User, response: Response, kind="tenant") -> dict:
    raw = random_token()
    s = UserSession(user_id=user.id, kind=kind, refresh_hash=sha256(raw), expires_at=now() + timedelta(days=settings.refresh_days))
    db.add(s)
    db.flush()
    response.set_cookie(f"vc_refresh_{kind}", raw, httponly=True, secure=settings.cookie_secure, samesite="lax",
                        max_age=settings.refresh_days * 86400, path="/")
    user.last_login_at = now()
    return {"access_token": make_access_token(user.id, s.id, kind), "token_type": "bearer", "expires_in": settings.access_minutes * 60,
            "user": {"id": str(user.id), "email": user.email, "full_name": user.full_name, "locale": user.locale}}


def _unique_slug(db, name: str) -> str:
    base = slugify(name)
    slug, i = base, 1
    while db.execute(select(Organization.id).where(Organization.slug == slug)).first():
        i += 1
        slug = f"{base}-{i}"
    return slug


def create_org_for_user(user: User, data: dict, demo=False) -> uuid.UUID:
    """Privileged step (no tenant yet): create the org row + owner membership, then run the saga under RLS."""
    with platform_session() as db:
        org = Organization(slug=_unique_slug(db, data["company_name"]), name=data["company_name"],
                           name_en=data.get("company_name_en"), company_email=data["company_email"].lower(),
                           country=data["country"], timezone=data.get("timezone") or TZ.get(data["country"], "UTC"),
                           industry=data["industry"], size_band=data["company_size"], status="PROVISIONING", settings={})
        db.add(org)
        db.flush()
        owner = db.execute(select(Role).where(Role.organization_id.is_(None), Role.key == "COMPANY_OWNER")).scalar_one()
        m = Membership(organization_id=org.id, user_id=user.id, role_id=owner.id, status="ACTIVE")
        db.add(m)
        db.flush()
        org_id, mid = org.id, m.id
    run_provisioning(org_id, mid)
    with tenant_session(org_id) as db:
        o = db.get(Organization, org_id)
        if demo:
            o.settings = {**o.settings, "demo": True, "demo_simulation": True}
        audit(db, "org.registered", "organization", org_id, org_id=org_id, actor=mid)
        gender = data.get("owner_gender", "MALE")
        prof = EmployeeProfile(organization_id=org_id, membership_id=mid, job_title=data.get("owner_title") or "مالك الشركة",
                               gender=gender, is_demo=demo)
        mgmt = db.execute(select(Department).where(Department.name_en == "Management")).scalar_one_or_none()
        prof.department_id = mgmt.id if mgmt else None
        db.add(prof)
        db.flush()
        db.add(PresenceState(employee_profile_id=prof.id, organization_id=org_id, state="OFFLINE", since=now()))
        free = select(Desk).where(Desk.employee_profile_id.is_(None), Desk.ref != "REC-1")
        desk = db.execute(free.where(Desk.ref.like("M-%")).order_by(Desk.ref)).scalars().first() or \
            db.execute(free.order_by(Desk.ref)).scalars().first()
        if desk:
            desk.employee_profile_id = prof.id
        db.add(Avatar(organization_id=org_id, membership_id=mid, appearance=default_appearance(gender, user.full_name)))
    return org_id


@router.post("/auth/register-organization", status_code=201)
def register_org(body: RegisterOrg, response: Response, request: Request):
    limit(request, "register", 5, 3600)
    if not body.accept_terms:
        err(422, "TERMS_REQUIRED")
    email = body.email.lower()
    with platform_session() as db:
        u = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if u and not verify_password(body.password, u.password_hash):
            err(409, "EMAIL_EXISTS", "This email already has an account. Log in to add another company.")
        if not u:
            u = User(email=email, full_name=body.owner_name, password_hash=hash_password(body.password), locale=body.locale)
            db.add(u)
            db.flush()
        uid = u.id
    with platform_session() as db:
        user = db.get(User, uid)
        org_id = create_org_for_user(user, body.model_dump())
        tokens = _issue(db, user, response)
    return {**tokens, "organization_id": str(org_id)}


@router.post("/auth/login")
def login(body: Login, response: Response, request: Request):
    limit(request, "login", 20, 60)
    limit(request, "login:" + body.email.lower(), 8, 60, by_ip=False)
    with platform_session() as db:
        u = db.execute(select(User).where(User.email == body.email.lower())).scalar_one_or_none()
        if not u or u.status != "ACTIVE" or not verify_password(body.password, u.password_hash):
            err(401, "INVALID_CREDENTIALS", "Email or password is incorrect")
        return _issue(db, u, response)


@router.post("/auth/refresh")
def refresh(request: Request, response: Response):
    raw = request.cookies.get("vc_refresh_tenant")
    if not raw:
        err(401, "UNAUTHENTICATED")
    with platform_session() as db:
        s = db.execute(select(UserSession).where(UserSession.refresh_hash == sha256(raw), UserSession.kind == "tenant")).scalar_one_or_none()
        if not s or s.revoked_at or s.expires_at < now():
            if s and s.revoked_at:  # reuse of a rotated token -> revoke the whole family
                db.execute(update(UserSession).where(UserSession.user_id == s.user_id).values(revoked_at=now()))
            err(401, "UNAUTHENTICATED")
        s.revoked_at = now()
        u = db.get(User, s.user_id)
        if u.status != "ACTIVE":
            err(401, "UNAUTHENTICATED")
        return _issue(db, u, response)


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    raw = request.cookies.get("vc_refresh_tenant")
    if raw:
        with platform_session() as db:
            db.execute(update(UserSession).where(UserSession.refresh_hash == sha256(raw)).values(revoked_at=now()))
    response.delete_cookie("vc_refresh_tenant", path="/")
    return {"ok": True}


@router.get("/me/organizations")
def my_orgs(ident: Identity = Depends(identity)):
    """Identity-level lookup across the user's own memberships (privileged read, filtered by user)."""
    with platform_session() as db:
        u = db.get(User, ident.user_id)
        rows = db.execute(select(Membership, Organization, Role).join(Organization, Organization.id == Membership.organization_id)
                          .join(Role, Role.id == Membership.role_id)
                          .where(Membership.user_id == ident.user_id, Membership.status == "ACTIVE")).all()
        return {"user": {"id": str(u.id), "email": u.email, "full_name": u.full_name, "locale": u.locale},
                "organizations": [{"id": str(o.id), "name": o.name, "slug": o.slug, "logo": o.logo, "status": o.status,
                                   "role": r.key, "role_name": r.name_ar, "demo": bool((o.settings or {}).get("demo"))}
                                  for m, o, r in rows]}


class NewOrg(Strict):
    company_name: str = Field(min_length=2, max_length=120)
    company_email: EmailStr
    country: str = Field(pattern=r"^[A-Z]{2}$")
    timezone: str | None = None
    industry: str
    company_size: str


@router.post("/organizations", status_code=201)
def create_another_org(body: NewOrg, ident: Identity = Depends(identity)):
    with platform_session() as db:
        user = db.get(User, ident.user_id)
    if body.industry not in INDUSTRIES or body.company_size not in SIZES:
        err(422, "INVALID")
    org_id = create_org_for_user(user, body.model_dump())
    return {"organization_id": str(org_id)}


# ------------------------------------------------------------------ invitations (public side)
class Tok(Strict):
    token: str


class AcceptBody(Strict):
    token: str
    full_name: str | None = Field(default=None, max_length=120)
    password: str | None = Field(default=None, min_length=10, max_length=200)


def _find_invite(db, token: str):
    inv = db.execute(select(Invitation).where(Invitation.token_hash == sha256(token))).scalar_one_or_none()
    if not inv or inv.status != "PENDING" or inv.expires_at < now():
        err(410, "INVITATION_INVALID", "This invitation link is no longer valid")
    return inv


def _mask(email: str) -> str:
    n, d = email.split("@")
    return n[0] + "***@" + d


@router.post("/invitations/preview")
def preview(body: Tok, request: Request):
    limit(request, "invite-preview", 30, 60)
    with platform_session() as db:
        inv = _find_invite(db, body.token)
        org = db.get(Organization, inv.organization_id)
        role = db.get(Role, inv.role_id)
        has_account = bool(db.execute(select(User.id).where(User.email == inv.email)).first())
        return {"organization": {"name": org.name, "logo": org.logo}, "role": role.name_ar, "role_key": role.key,
                "email_masked": _mask(inv.email), "email": inv.email, "full_name": inv.full_name, "has_account": has_account,
                "expires_at": inv.expires_at.isoformat()}


@router.post("/invitations/accept")
def accept(body: AcceptBody, request: Request, response: Response):
    """Single transaction (per org) – token consumed atomically, seats re-checked under lock."""
    limit(request, "invite-accept", 20, 60)
    auth = request.headers.get("authorization")
    with platform_session() as db:
        inv = _find_invite(db, body.token)
        org_id, email = inv.organization_id, inv.email
        user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if auth:
            ident = identity(request)
            if not user or ident.user_id != user.id:
                err(403, "INVITATION_EMAIL_MISMATCH", f"This invitation is for {_mask(email)}")
        elif user:
            if not body.password or not verify_password(body.password, user.password_hash):
                err(401, "LOGIN_REQUIRED", "Log in with the invited email to accept")
        else:
            if not body.password or not body.full_name:
                err(422, "SIGNUP_REQUIRED", "Name and password are required to create the account")
            user = User(email=email, full_name=body.full_name, password_hash=hash_password(body.password))
            db.add(user)
            db.flush()
        uid = user.id
    with tenant_session(org_id) as db:
        org = db.get(Organization, org_id)
        if org.status != "ACTIVE":
            err(423, "ORG_LOCKED")
        # atomic single-use consumption
        row = db.execute(update(Invitation).where(Invitation.token_hash == sha256(body.token), Invitation.status == "PENDING",
                                                  Invitation.expires_at > now())
                         .values(status="ACCEPTED", accepted_at=now(), accepted_by_user_id=uid).returning(Invitation.id)).first()
        if not row:
            err(410, "INVITATION_INVALID", "This invitation link is no longer valid")
        inv = db.get(Invitation, row[0])
        check_seats(db, org_id, 0, count_pending=True)   # the accepted invite already held its reserved seat
        m = db.execute(select(Membership).where(Membership.user_id == uid)).scalar_one_or_none()
        if m and m.status == "ACTIVE":
            err(409, "ALREADY_MEMBER")
        if m:
            m.status, m.role_id, m.removed_at = "ACTIVE", inv.role_id, None
        else:
            m = Membership(organization_id=org_id, user_id=uid, role_id=inv.role_id, status="ACTIVE")
            db.add(m)
        db.flush()
        prof = db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == m.id)).scalar_one_or_none()
        if not prof:
            prof = EmployeeProfile(organization_id=org_id, membership_id=m.id)
            db.add(prof)
        prof.department_id, prof.job_title, prof.end_date, prof.gender = inv.department_id, inv.job_title, None, inv.avatar_gender
        db.flush()
        db.add(PresenceState(employee_profile_id=prof.id, organization_id=org_id, state="OFFLINE", since=now()))
        free = db.execute(select(Desk).where(Desk.employee_profile_id.is_(None),
                                             (Desk.department_id == inv.department_id) | Desk.department_id.is_(None))
                          .order_by(Desk.department_id.is_(None), Desk.ref)).scalars().first()
        if free:
            free.employee_profile_id = prof.id
        pol = db.get(AvatarPolicy, org_id)
        if not db.execute(select(Avatar).where(Avatar.membership_id == m.id)).scalar_one_or_none():
            with platform_session() as p:
                full_name = p.get(User, uid).full_name
            db.add(Avatar(organization_id=org_id, membership_id=m.id,
                          appearance=default_appearance(inv.avatar_gender, full_name, pol.config if pol else DEFAULT_POLICY)))
        audit(db, "invitation.accepted", "invitation", inv.id, org_id=org_id, actor=m.id)
        audit(db, "membership.added", "membership", m.id, org_id=org_id, actor=m.id)
        from ..presence import queue_publish
        queue_publish(db, org_id, {"type": "membership.added", "employee_id": str(prof.id)})
    with platform_session() as db:
        out = _issue(db, db.get(User, uid), response)
    return {**out, "organization_id": str(org_id)}
