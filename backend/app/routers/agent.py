"""Desktop agent API. Requests are signed with the device's Ed25519 key; the server derives the
organization and employee from the device row, never from the request body."""
import base64
import hashlib
import secrets
import time
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Request
from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..db import platform_session, tenant_session
from ..attendance_security import (check_device_limit, check_heartbeat_network, client_ip, device_status_for_new,
                                   evaluate_clock_in, is_mobile, security)
from ..models import Device, EmployeeProfile, EnrollmentCode, KnownNetwork, Membership, MonitoringPolicy, Organization, Role, User
from .people import load_profile
from ..presence import apply_event, CLIENT_TYPES
from ..ratelimit import limit
from ..security import now, sha256
from ..services import audit
from ..tenant import TenantContext, err, require, LOCKED_STATES

router = APIRouter(tags=["agent"])
_nonces: dict[str, float] = {}


# ------------------------------------------------------------------ employee-facing device management
@router.post("/api/v1/me/devices/enrollment-code")
def enrollment_code(ctx: TenantContext = Depends(require("self.devices"))):
    check_device_limit(ctx.db, ctx.org, ctx.membership_id)
    code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8))
    st = device_status_for_new(ctx.org, ctx.can("devices.manage"))
    ctx.db.add(EnrollmentCode(organization_id=ctx.org_id, membership_id=ctx.membership_id, code_hash=sha256(code),
                              expires_at=now() + timedelta(minutes=10), device_status=st))
    return {"code": code, "expires_in": 600, "needs_approval": st == "PENDING"}


def _dev_json(d: Device):
    return {"id": str(d.id), "name": d.name, "os": d.os, "status": d.status, "kind": d.kind, "agent_version": d.agent_version,
            "enrolled_at": d.enrolled_at.isoformat(), "last_seen_at": d.last_seen_at and d.last_seen_at.isoformat(),
            "approved_at": d.approved_at and d.approved_at.isoformat()}


@router.get("/api/v1/me/devices")
def my_devices(ctx: TenantContext = Depends(require("self.devices"))):
    return {"items": [_dev_json(d) for d in ctx.db.execute(select(Device).where(Device.membership_id == ctx.membership_id)).scalars()]}


@router.post("/api/v1/me/devices/{dev_id}/revoke")
def revoke_mine(dev_id: uuid.UUID, ctx: TenantContext = Depends(require("self.devices"))):
    d = ctx.db.get(Device, dev_id)
    if not d or d.membership_id != ctx.membership_id:
        err(404, "NOT_FOUND")
    d.status = "REVOKED"
    audit(ctx, "device.revoked", "device", d.id)
    return {"ok": True}


class BrowserDevice(BaseModel):
    model_config = {"extra": "forbid"}
    public_key: str
    name: str = Field(max_length=120)
    os: str = Field(default="", max_length=60)


@router.post("/api/v1/me/devices/browser", status_code=201)
def register_browser(body: BrowserDevice, request: Request, ctx: TenantContext = Depends(require("self.devices"))):
    """A computer's browser becomes an attendance device: its private key never leaves the browser (non-extractable)."""
    limit(request, "browser-device", 10, 600)
    if is_mobile(request.headers.get("user-agent")):
        err(403, "MOBILE_NOT_ALLOWED", "Attendance devices must be computers")
    try:
        pk = base64.b64decode(body.public_key)
        VerifyKey(pk)
    except Exception:
        err(422, "INVALID_PUBLIC_KEY")
    check_device_limit(ctx.db, ctx.org, ctx.membership_id)
    st = device_status_for_new(ctx.org, ctx.can("devices.manage"))
    d = Device(organization_id=ctx.org_id, membership_id=ctx.membership_id, name=body.name, os=body.os, kind="BROWSER",
               public_key=pk, status=st, approved_at=now() if st == "ACTIVE" else None,
               approved_by=ctx.membership_id if st == "ACTIVE" else None)
    ctx.db.add(d)
    ctx.db.flush()
    audit(ctx, "device.enrolled", "device", d.id, {"name": d.name, "os": d.os, "kind": "BROWSER", "status": st})
    return _dev_json(d)


def _names_by_membership(ctx, mids):
    from ..models import Membership as M
    rows = ctx.db.execute(select(M.id, M.user_id).where(M.id.in_(mids or [uuid.uuid4()]))).all()
    with platform_session() as p:
        users = {u.id: u.full_name for u in p.execute(select(User).where(User.id.in_([r[1] for r in rows] or [uuid.uuid4()]))).scalars()}
    return {r[0]: users.get(r[1]) for r in rows}


@router.get("/api/v1/devices")
def org_devices(ctx: TenantContext = Depends(require("devices.manage"))):
    q = select(Device, EmployeeProfile).join(EmployeeProfile, EmployeeProfile.membership_id == Device.membership_id)
    if not ctx.org_wide("devices.manage"):
        q = q.where(EmployeeProfile.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    rows = ctx.db.execute(q).all()
    names = _names_by_membership(ctx, [d.membership_id for d, _ in rows])
    items = [{**_dev_json(d), "employee_id": str(p.id), "employee_name": names.get(d.membership_id)} for d, p in rows]
    items.sort(key=lambda x: (x["status"] != "PENDING", x["status"] == "REVOKED", x["employee_name"] or ""))
    return {"items": items}


@router.post("/api/v1/devices/{dev_id}/{action}")
def decide_device(dev_id: uuid.UUID, action: str, ctx: TenantContext = Depends(require("devices.manage"))):
    if action not in ("approve", "revoke"):
        err(404, "NOT_FOUND")
    d = ctx.db.get(Device, dev_id) or err(404, "NOT_FOUND")
    p = ctx.db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == d.membership_id)).scalar_one_or_none()
    if p:
        load_profile(ctx, p.id, "devices.manage")   # department scope
    elif not ctx.org_wide("devices.manage"):
        err(404, "NOT_FOUND")
    if action == "approve":
        if d.status != "PENDING":
            err(409, "INVALID_TRANSITION")
        d.status, d.approved_at, d.approved_by = "ACTIVE", now(), ctx.membership_id
    else:
        d.status = "REVOKED"
    audit(ctx, f"device.{'approved' if action == 'approve' else 'revoked'}", "device", d.id, {"name": d.name, "kind": d.kind})
    return _dev_json(d)


# ------------------------------------------------------------------ agent protocol
class Enroll(BaseModel):
    model_config = {"extra": "forbid"}
    code: str = Field(min_length=6, max_length=20)
    public_key: str
    device_name: str = Field(max_length=120)
    os: str = Field(max_length=60)
    agent_version: str = Field(default="", max_length=20)


@router.post("/agent/v1/enroll")
def enroll(body: Enroll, request: Request):
    limit(request, "enroll", 10, 600)
    try:
        pk = base64.b64decode(body.public_key)
        VerifyKey(pk)
    except Exception:
        err(422, "INVALID_PUBLIC_KEY")
    with platform_session() as db:   # privileged: code lookup across tenants by hash
        c = db.execute(select(EnrollmentCode).where(EnrollmentCode.code_hash == sha256(body.code.strip().upper()))).scalar_one_or_none()
        if not c or c.used_at or c.expires_at < now():
            err(410, "CODE_INVALID")
        c.used_at = now()
        org_id, mid, st = c.organization_id, c.membership_id, c.device_status
    with tenant_session(org_id) as db:
        check_device_limit(db, db.get(Organization, org_id), mid)
        d = Device(organization_id=org_id, membership_id=mid, name=body.device_name, os=body.os, kind="AGENT",
                   agent_version=body.agent_version, public_key=pk, status=st, approved_at=now() if st == "ACTIVE" else None)
        db.add(d)
        db.flush()
        audit(db, "device.enrolled", "device", d.id, {"name": d.name, "os": d.os}, org_id=org_id, actor=mid)
        pol = db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
        org = db.get(Organization, org_id)
        return {"device_id": str(d.id), "organization": org.name, "policy": pol.config, "status": d.status}


async def device_auth(request: Request):
    """Verifies the signature and returns (org_id, device_id, membership_id)."""
    h = request.headers
    try:
        dev_id = uuid.UUID(h["x-device-id"])
        ts = int(h["x-timestamp"])
        nonce = h["x-nonce"]
        sig = base64.b64decode(h["x-signature"])
    except Exception:
        err(401, "BAD_SIGNATURE_HEADERS")
    if abs(time.time() - ts) > 120:
        err(401, "CLOCK_SKEW")
    t = time.time()
    for k in [k for k, v in _nonces.items() if t - v > 300]:
        _nonces.pop(k, None)
    if nonce in _nonces:
        err(401, "NONCE_REUSED")
    body = await request.body()
    msg = f"{request.method}\n{request.url.path}\n{ts}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()
    with platform_session() as db:   # privileged lookup by device id only
        d = db.get(Device, dev_id)
        if not d or d.status == "REVOKED":
            err(401, "DEVICE_REVOKED")
        try:
            VerifyKey(d.public_key).verify(msg, sig)
        except BadSignatureError:
            err(401, "BAD_SIGNATURE")
        m = db.get(Membership, d.membership_id)
        org = db.get(Organization, d.organization_id)
        if m.status != "ACTIVE":
            err(401, "DEVICE_REVOKED")
        if org.status in LOCKED_STATES:
            err(423, "ORG_SUSPENDED")
        _nonces[nonce] = t
        if d.status == "PENDING":
            err(403, "DEVICE_PENDING_APPROVAL")
        d.last_seen_at = now()
        return d.organization_id, d.id, d.membership_id


@router.get("/agent/v1/policy")
async def agent_policy(request: Request):
    org_id, dev_id, mid = await device_auth(request)
    with tenant_session(org_id) as db:
        pol = db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
        org = db.get(Organization, org_id)
        from ..models import PresenceState
        prof = db.execute(select(EmployeeProfile).where(EmployeeProfile.membership_id == mid)).scalar_one_or_none()
        ps = db.get(PresenceState, prof.id) if prof else None
        return {"policy": pol.config, "version": pol.version, "organization": org.name,
                "settings": {k: org.settings.get(k) for k in ("work_start", "work_end", "working_days")},
                "state": ps.state if ps else "OFFLINE", "since": ps.since.isoformat() if ps else None}


class AgentEvent(BaseModel):
    model_config = {"extra": "forbid"}
    client_event_id: str = Field(max_length=64)
    type: str
    client_ts: datetime | None = None
    meta: dict = {}
    employee_id: uuid.UUID | None = None   # optional; if present it MUST match the device owner


class Batch(BaseModel):
    model_config = {"extra": "forbid"}
    events: list[AgentEvent] = Field(max_length=500)


@router.post("/agent/v1/events")
async def agent_events(request: Request):
    org_id, dev_id, mid = await device_auth(request)
    body = Batch.model_validate_json(await request.body())
    ip = client_ip(request)
    out = []
    with tenant_session(org_id) as db:
        prof_id = db.execute(select(EmployeeProfile.id).where(EmployeeProfile.membership_id == mid)).scalar_one_or_none()
        if not prof_id:
            err(409, "NO_EMPLOYEE_PROFILE")
        bad = [e for e in body.events if e.employee_id and e.employee_id != prof_id]
        if bad:   # committed audit row, then reject the whole batch
            audit(db, "device.mismatch", "device", dev_id, {"claimed_employee": str(bad[0].employee_id)}, org_id=org_id, actor_kind="DEVICE")
    if bad:
        err(403, "DEVICE_EMPLOYEE_MISMATCH")
    with tenant_session(org_id) as db:
        prof = db.get(EmployeeProfile, prof_id)
        org = db.get(Organization, org_id)
        pol = db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
        for ev in body.events:
            if ev.type not in CLIENT_TYPES:
                out.append({"client_event_id": ev.client_event_id, "result": "rejected", "code": "UNKNOWN_EVENT"})
                continue
            meta = {k: v for k, v in ev.meta.items() if k in ("activity", "kind", "input_active", "idle_seconds", "app", "buffered")}
            if not pol.config.get("app_metadata"):
                meta.pop("app", None)   # policy decides; the server enforces it even if the agent sends more
            try:
                with db.begin_nested():
                    extra = None
                    if ev.type == "employee.clocked_in":   # always checked against the network it arrives from
                        extra = evaluate_clock_in(db, org, prof, ip, dev_id)
                        if meta.get("buffered"):
                            extra["flags"] = [*extra["flags"], "offline_clock_in"]
                    elif ev.type == "employee.heartbeat":
                        check_heartbeat_network(db, org, prof, ip)
                    r = apply_event(db, org, prof, ev.type, meta, source="AGENT", device_id=dev_id, client_ts=ev.client_ts,
                                    client_event_id=ev.client_event_id, session_extra=extra)
                out.append({"client_event_id": ev.client_event_id, "result": "ok", "state": r["state"]})
            except Exception as ex:
                d = getattr(ex, "detail", None)
                code = d.get("code") if isinstance(d, dict) else "DUPLICATE"
                out.append({"client_event_id": ev.client_event_id, "result": "rejected", "code": code})
    return {"results": out}
