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
from ..models import Device, EmployeeProfile, EnrollmentCode, Membership, MonitoringPolicy, Organization, Role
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
    code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(10))
    ctx.db.add(EnrollmentCode(organization_id=ctx.org_id, membership_id=ctx.membership_id, code_hash=sha256(code),
                              expires_at=now() + timedelta(minutes=10)))
    return {"code": code, "expires_in": 600}


def _dev_json(d: Device):
    return {"id": str(d.id), "name": d.name, "os": d.os, "status": d.status, "agent_version": d.agent_version,
            "enrolled_at": d.enrolled_at.isoformat(), "last_seen_at": d.last_seen_at and d.last_seen_at.isoformat()}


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


@router.get("/api/v1/devices")
def org_devices(ctx: TenantContext = Depends(require("devices.manage"))):
    q = select(Device, EmployeeProfile).join(EmployeeProfile, EmployeeProfile.membership_id == Device.membership_id)
    if not ctx.org_wide("devices.manage"):
        q = q.where(EmployeeProfile.department_id.in_(ctx.department_scope or [uuid.uuid4()]))
    return {"items": [{**_dev_json(d), "employee_id": str(p.id)} for d, p in ctx.db.execute(q).all()]}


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
        org_id, mid = c.organization_id, c.membership_id
    with tenant_session(org_id) as db:
        d = Device(organization_id=org_id, membership_id=mid, name=body.device_name, os=body.os,
                   agent_version=body.agent_version, public_key=pk, status="ACTIVE")
        db.add(d)
        db.flush()
        audit(db, "device.enrolled", "device", d.id, {"name": d.name, "os": d.os}, org_id=org_id, actor=mid)
        pol = db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
        org = db.get(Organization, org_id)
        return {"device_id": str(d.id), "organization": org.name, "policy": pol.config}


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
        if not d or d.status != "ACTIVE":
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
        d.last_seen_at = now()
        _nonces[nonce] = t
        return d.organization_id, d.id, d.membership_id


@router.get("/agent/v1/policy")
async def agent_policy(request: Request):
    org_id, dev_id, mid = await device_auth(request)
    with tenant_session(org_id) as db:
        pol = db.execute(select(MonitoringPolicy).where(MonitoringPolicy.is_default.is_(True))).scalar_one()
        org = db.get(Organization, org_id)
        return {"policy": pol.config, "version": pol.version, "organization": org.name,
                "settings": {k: org.settings.get(k) for k in ("work_start", "work_end", "working_days")}}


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
                    r = apply_event(db, org, prof, ev.type, meta, source="AGENT", device_id=dev_id, client_ts=ev.client_ts,
                                    client_event_id=ev.client_event_id)
                out.append({"client_event_id": ev.client_event_id, "result": "ok", "state": r["state"]})
            except Exception as ex:
                d = getattr(ex, "detail", None)
                code = d.get("code") if isinstance(d, dict) else "DUPLICATE"
                out.append({"client_event_id": ev.client_event_id, "result": "rejected", "code": code})
    return {"results": out}
