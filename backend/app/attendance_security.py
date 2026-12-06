"""Attendance security: clock-in only from approved devices, and network / country checks.

Company settings (organizations.settings), all visible to employees:
  device_mode            "registered" (only approved devices: desktop app or registered browser) | "any"
  require_device_approval  new devices wait for a manager unless the employee can manage devices
  max_devices            approved + pending devices per employee
  network_mode           "off" | "flag" (record and alert) | "block"
  country_mode           "off" | "flag" | "block";  allowed_countries: ["JO", ...]
Nothing here reads location from the device: only the IP address the request arrives from.
"""
import base64
import hashlib
import re
import time
import uuid

from fastapi import Request
from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey
from sqlalchemy import select

from . import netinfo
from .db import platform_session, tenant_session
from .models import AttendanceSession, Device, EmployeeProfile, KnownNetwork, Organization, PresenceState
from .security import now
from .services import audit
from .tenant import err

MODES = ("off", "flag", "block")
MOBILE = re.compile(r"Mobi|Android|iPhone|iPad|iPod|Windows Phone|Opera Mini|IEMobile", re.I)
_nonces: dict[str, float] = {}


def security(org: Organization) -> dict:
    s = org.settings or {}
    return {"device_mode": s.get("device_mode", "any"),
            "require_device_approval": s.get("require_device_approval", True),
            "max_devices": int(s.get("max_devices", 2)),
            "network_mode": s.get("network_mode", "flag"),
            "country_mode": s.get("country_mode", "flag"),
            "allowed_countries": s.get("allowed_countries") or [org.country],
            "mobile_check_minutes": int(s.get("mobile_check_minutes", 30))}


def validate_settings(d: dict):
    if "device_mode" in d and d["device_mode"] not in ("registered", "any"):
        err(422, "INVALID_SETTING", "device_mode")
    for k in ("network_mode", "country_mode"):
        if k in d and d[k] not in MODES:
            err(422, "INVALID_SETTING", k)
    if "max_devices" in d and not (isinstance(d["max_devices"], int) and 1 <= d["max_devices"] <= 5):
        err(422, "INVALID_SETTING", "max_devices")
    if "mobile_check_minutes" in d and not (isinstance(d["mobile_check_minutes"], int) and 10 <= d["mobile_check_minutes"] <= 240):
        err(422, "INVALID_SETTING", "mobile_check_minutes")
    if "require_device_approval" in d and not isinstance(d["require_device_approval"], bool):
        err(422, "INVALID_SETTING", "require_device_approval")
    if "allowed_countries" in d:
        v = d["allowed_countries"]
        if not isinstance(v, list) or not v or len(v) > 30 or any(not re.fullmatch(r"[A-Z]{2}", str(c)) for c in v):
            err(422, "INVALID_SETTING", "allowed_countries")


def is_mobile(ua: str | None) -> bool:
    return bool(MOBILE.search(ua or ""))


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def signed_message(method: str, path: str, ts: int, nonce: str, body: bytes) -> bytes:
    return f"{method}\n{path}\n{ts}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()


def check_signature(request: Request, body: bytes):
    """Verify X-Device-* headers (same scheme as the desktop app). Returns the Device row (detached) or None."""
    h = request.headers
    if "x-device-id" not in h:
        return None
    try:
        dev_id = uuid.UUID(h["x-device-id"])
        ts = int(h["x-timestamp"])
        nonce = h["x-nonce"][:64]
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
    with platform_session() as db:
        d = db.get(Device, dev_id)
        if not d:
            err(401, "DEVICE_REVOKED")
        try:
            VerifyKey(d.public_key).verify(signed_message(request.method, request.url.path, ts, nonce, body), sig)
        except BadSignatureError:
            err(401, "BAD_SIGNATURE")
        _nonces[nonce] = t
        if d.status == "ACTIVE":
            d.last_seen_at = now()
        db.expunge(d)
        return d


async def web_device(request: Request):
    """Dependency for browser attendance calls: the registered-browser signature, if sent."""
    return check_signature(request, await request.body())


def device_status_for_new(org: Organization, can_manage_devices: bool) -> str:
    return "ACTIVE" if (can_manage_devices or not security(org)["require_device_approval"]) else "PENDING"


def check_device_limit(db, org: Organization, membership_id):
    n = len(db.execute(select(Device.id).where(Device.membership_id == membership_id, Device.status.in_(["ACTIVE", "PENDING"]))).all())
    if n >= security(org)["max_devices"]:
        err(409, "DEVICE_LIMIT", "remove an old device first", limit=security(org)["max_devices"])


def require_device(org: Organization, device, membership_id, request: Request | None = None, can_mobile: bool = False) -> str:
    """Presence-proving actions (clock-in, heartbeat, active/idle) need an approved device of this employee.
    Returns the source: "DEVICE", "MOBILE" (phone, for people granted presence.mobile) or "WEB" (company allows any browser)."""
    if device is None and can_mobile and request is not None and is_mobile(request.headers.get("user-agent")):
        return "MOBILE"
    if device is not None:
        if device.membership_id != membership_id or device.organization_id != org.id:
            err(403, "DEVICE_EMPLOYEE_MISMATCH")
        if device.status == "PENDING":
            err(403, "DEVICE_PENDING_APPROVAL")
        if device.status != "ACTIVE":
            err(401, "DEVICE_REVOKED")
        return "DEVICE"
    if security(org)["device_mode"] == "registered":
        if request is not None and is_mobile(request.headers.get("user-agent")):
            err(403, "MOBILE_NOT_ALLOWED")
        err(403, "DEVICE_REQUIRED")
    return "WEB"


def _known(db, profile: EmployeeProfile, key: str):
    return db.execute(select(KnownNetwork).where(KnownNetwork.employee_profile_id == profile.id, KnownNetwork.key == key)).scalar_one_or_none()


def evaluate_clock_in(db, org: Organization, profile: EmployeeProfile, ip: str | None, device_id=None, mobile=False) -> dict:
    """Decide on a clock-in from this IP. Returns the attendance-session fields; raises in block mode.
    Phones (presence.mobile) change networks all the time: only the country rule applies to them."""
    sec = dict(security(org))
    if mobile:
        sec["network_mode"] = "off"
    info = netinfo.lookup(ip)
    fields = {"ip": ip, "device_id": device_id, "flags": []}
    if not info:
        return fields
    fields.update(country=info["country"], network=info["key"], network_name=info["name"])
    flags = []
    if sec["country_mode"] != "off" and info["country"] and info["country"] not in sec["allowed_countries"]:
        if sec["country_mode"] == "block":
            with tenant_session(org.id) as w:   # the refused request rolls back; keep the record
                audit(w, "attendance.blocked_country", "employee", profile.id, {"country": info["country"], "ip": ip}, org_id=org.id, actor_kind="SYSTEM")
            err(403, "COUNTRY_NOT_ALLOWED", info["country"], country=info["country"])
        flags.append("foreign_country")
    if sec["network_mode"] != "off":
        approved = db.execute(select(KnownNetwork).where(KnownNetwork.employee_profile_id == profile.id,
                                                          KnownNetwork.status == "APPROVED")).scalars().all()
        k = _known(db, profile, info["key"])
        if not approved and not k:   # first network ever: becomes the employee's usual network
            db.add(KnownNetwork(organization_id=org.id, employee_profile_id=profile.id, key=info["key"], name=info["name"],
                                country=info["country"], status="APPROVED", auto=True, last_seen_at=now()))
        elif k and k.status == "APPROVED":
            k.last_seen_at = now()
        else:
            if sec["network_mode"] == "block":
                with tenant_session(org.id) as w:   # the refused request rolls back; keep the pending network + record
                    kw = _known(w, profile, info["key"])
                    if not kw:
                        w.add(KnownNetwork(organization_id=org.id, employee_profile_id=profile.id, key=info["key"], name=info["name"],
                                           country=info["country"], status="PENDING", last_seen_at=now()))
                    else:
                        kw.last_seen_at = now()
                    audit(w, "attendance.blocked_network", "employee", profile.id, {"network": info["key"], "name": info["name"], "ip": ip},
                          org_id=org.id, actor_kind="SYSTEM")
                err(403, "NETWORK_NOT_APPROVED", info["name"] or info["key"], network=info["key"])
            if not k:
                db.add(KnownNetwork(organization_id=org.id, employee_profile_id=profile.id, key=info["key"], name=info["name"],
                                    country=info["country"], status="PENDING", last_seen_at=now()))
            else:
                k.last_seen_at = now()
            flags.append("new_network")
    fields["flags"] = flags
    if flags:
        audit(db, "attendance.flagged", "employee", profile.id, {"flags": flags, "network": info["key"], "country": info["country"]},
              org_id=org.id, actor_kind="SYSTEM")
    return fields


def check_heartbeat_network(db, org: Organization, profile: EmployeeProfile, ip: str | None):
    """Mid-session move to another network (e.g. a phone hotspot on the road): flag the open session once."""
    if security(org)["network_mode"] == "off":
        return
    ps = db.get(PresenceState, profile.id)
    if ps is not None and ps.mobile:
        return
    info = netinfo.lookup(ip)
    if not info:
        return
    s = db.execute(select(AttendanceSession).where(AttendanceSession.employee_profile_id == profile.id,
                                                   AttendanceSession.clock_out.is_(None))).scalar_one_or_none()
    if not s or not s.network or s.network == info["key"] or "network_changed" in (s.flags or []):
        return
    k = _known(db, profile, info["key"])
    if k and k.status == "APPROVED":
        return
    s.flags = [*(s.flags or []), "network_changed"]
    if not k:
        db.add(KnownNetwork(organization_id=org.id, employee_profile_id=profile.id, key=info["key"], name=info["name"],
                            country=info["country"], status="PENDING", last_seen_at=now()))
    audit(db, "attendance.flagged", "employee", profile.id, {"flags": ["network_changed"], "network": info["key"]},
          org_id=org.id, actor_kind="SYSTEM")
