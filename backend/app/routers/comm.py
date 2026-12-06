"""Chat (direct, groups, team channels), colleague directory, voice rooms, and per-person permission grants.

Privacy: a conversation is readable only by its members. Team channels: the department's people and the managers
whose scope covers it; the company channel: everyone. Managers cannot read other people's direct messages.
"""
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..catalog import GRANTABLE
from ..comm import comm, ice_servers
from ..db import platform_session
from ..models import (Conversation, ConversationMember, Department, EmployeeProfile, MeetingRoom, Membership,
                      MembershipDepartmentScope, MembershipPermission, Message, PresenceState, Role, RolePermission, User)
from ..presence import hub, queue_publish
from ..ratelimit import limit
from ..security import now
from ..services import audit
from ..tenant import TenantContext, err, require

router = APIRouter(prefix="/api/v1/comm", tags=["communication"])


class Strict(BaseModel):
    model_config = {"extra": "forbid"}


# ------------------------------------------------------------------ helpers
def _members(db):
    """membership_id -> (Membership, EmployeeProfile|None, full_name)"""
    rows = db.execute(select(Membership, EmployeeProfile).outerjoin(EmployeeProfile, EmployeeProfile.membership_id == Membership.id)
                      .where(Membership.status == "ACTIVE")).all()
    with platform_session() as p:
        names = {u.id: u.full_name for u in p.execute(select(User).where(User.id.in_([m.user_id for m, _ in rows] or [uuid.uuid4()]))).scalars()}
    return {m.id: (m, prof, names.get(m.user_id, "")) for m, prof in rows}


def effective_perms(db, mids) -> dict:
    """membership_id -> set(permission keys) after role + per-person grants/revokes."""
    ms = db.execute(select(Membership.id, Membership.role_id).where(Membership.id.in_(list(mids) or [uuid.uuid4()]))).all()
    by_role: dict = {}
    for rid, key in db.execute(select(RolePermission.role_id, RolePermission.permission_key)
                               .where(RolePermission.role_id.in_({r for _, r in ms} or {uuid.uuid4()}))).all():
        by_role.setdefault(rid, set()).add(key)
    out = {mid: set(by_role.get(rid, set())) for mid, rid in ms}
    for mid, key, granted in db.execute(select(MembershipPermission.membership_id, MembershipPermission.permission_key, MembershipPermission.granted)
                                        .where(MembershipPermission.membership_id.in_(list(out) or [uuid.uuid4()]))).all():
        (out[mid].add if granted else out[mid].discard)(key)
    return out


def _team_audience(db, conv: Conversation) -> set:
    if conv.department_id is None:
        return set(db.execute(select(Membership.id).where(Membership.status == "ACTIVE")).scalars())
    a = set(db.execute(select(EmployeeProfile.membership_id).join(Membership, Membership.id == EmployeeProfile.membership_id)
                       .where(EmployeeProfile.department_id == conv.department_id, Membership.status == "ACTIVE")).scalars())
    a |= set(db.execute(select(MembershipDepartmentScope.membership_id).where(MembershipDepartmentScope.department_id == conv.department_id)).scalars())
    return a


def audience(db, conv: Conversation) -> set:
    if conv.kind == "TEAM":
        return _team_audience(db, conv)
    return set(db.execute(select(ConversationMember.membership_id).where(ConversationMember.conversation_id == conv.id)).scalars())


def publish_to_conversation(db, conv: Conversation, msg: dict):
    queue_publish(db, conv.organization_id, {**msg, "__to__": [str(m) for m in audience(db, conv)]})


def message_json(m: Message, names: dict | None = None):
    return {"id": str(m.id), "conversation_id": str(m.conversation_id), "sender_id": m.sender_id and str(m.sender_id),
            "sender_name": (names or {}).get(m.sender_id), "kind": m.kind, "body": "" if m.deleted_at else m.body,
            "deleted": m.deleted_at is not None, "data": m.data or {}, "created_at": m.created_at.isoformat()}


def _can_read(ctx: TenantContext, conv: Conversation) -> bool:
    if conv.kind == "TEAM":
        if conv.department_id is None:
            return True
        return (ctx.profile is not None and ctx.profile.department_id == conv.department_id) or conv.department_id in ctx.department_scope
    return ctx.db.get(ConversationMember, (conv.id, ctx.membership_id)) is not None


def _conv(ctx: TenantContext, cid: uuid.UUID) -> Conversation:
    c = ctx.db.get(Conversation, cid)
    if not c or not _can_read(ctx, c):
        err(404, "NOT_FOUND")
    return c


def _ensure_channels(ctx: TenantContext):
    """The company channel and the caller's department channels exist (created on first use)."""
    wanted = [None]
    if ctx.profile and ctx.profile.department_id:
        wanted.append(ctx.profile.department_id)
    wanted += [d for d in ctx.department_scope if d not in wanted]
    for d in wanted:
        q = select(Conversation).where(Conversation.kind == "TEAM", Conversation.department_id.is_(None) if d is None else Conversation.department_id == d)
        if not ctx.db.execute(q).scalar_one_or_none():
            title = "الشركة كلها" if d is None else (ctx.db.get(Department, d).name if ctx.db.get(Department, d) else "فريق")
            ctx.db.add(Conversation(organization_id=ctx.org_id, kind="TEAM", department_id=d, title=title))
    ctx.db.flush()


# ------------------------------------------------------------------ directory
@router.get("/directory")
def directory(ctx: TenantContext = Depends(require("comm.chat"))):
    mem = _members(ctx.db)
    perms = effective_perms(ctx.db, mem)
    online = {str(c.membership_id) for c in hub.sockets.get(str(ctx.org_id), ())}
    states = {p.employee_profile_id: p.state for p in ctx.db.execute(select(PresenceState)).scalars()}
    depts = {d.id: d.name for d in ctx.db.execute(select(Department)).scalars()}
    out = []
    for mid, (m, prof, name) in mem.items():
        out.append({"member_id": str(mid), "name": name, "employee_id": prof and str(prof.id), "title": prof.job_title if prof else None,
                    "department": depts.get(prof.department_id) if prof else None, "state": states.get(prof.id, "OFFLINE") if prof else None,
                    "online": str(mid) in online, "can_chat": "comm.chat" in perms[mid], "can_call": "comm.call" in perms[mid],
                    "busy": comm.busy(mid), "me": mid == ctx.membership_id})
    out.sort(key=lambda x: (not x["me"], not x["online"], x["name"]))
    return {"items": out, "me": str(ctx.membership_id),
            "my_permissions": sorted(p for p in ctx.permissions if p.startswith(("comm.", "presence.")))}


# ------------------------------------------------------------------ conversations
@router.get("/conversations")
def conversations(ctx: TenantContext = Depends(require("comm.chat"))):
    _ensure_channels(ctx)
    mem = _members(ctx.db)
    mine = {cm.conversation_id: cm for cm in ctx.db.execute(select(ConversationMember).where(ConversationMember.membership_id == ctx.membership_id)).scalars()}
    convs = [c for c in ctx.db.execute(select(Conversation)).scalars() if c.id in mine or (c.kind == "TEAM" and _can_read(ctx, c))]
    out = []
    for c in convs:
        last = ctx.db.execute(select(Message).where(Message.conversation_id == c.id).order_by(Message.created_at.desc()).limit(1)).scalar_one_or_none()
        read_at = mine[c.id].last_read_at if c.id in mine else None
        q = select(func.count()).select_from(Message).where(Message.conversation_id == c.id, Message.sender_id != ctx.membership_id,
                                                           Message.deleted_at.is_(None))
        if read_at:
            q = q.where(Message.created_at > read_at)
        unread = ctx.db.scalar(q) or 0
        other = None
        title = c.title
        if c.kind == "DIRECT":
            ids = [uuid.UUID(x) for x in (c.direct_key or "").split(":") if x]
            other = next((x for x in ids if x != ctx.membership_id), None)
            title = mem.get(other, (None, None, "زميل سابق"))[2]
        out.append({"id": str(c.id), "kind": c.kind, "title": title, "other_member_id": other and str(other),
                    "department_id": c.department_id and str(c.department_id), "unread": unread,
                    "last_message": message_json(last, {k: v[2] for k, v in mem.items()}) if last else None,
                    "last_message_at": (c.last_message_at or c.created_at).isoformat()})
    out.sort(key=lambda x: (x["kind"] != "TEAM" or x["department_id"] is not None, x["last_message_at"]), reverse=False)
    out.sort(key=lambda x: x["last_message_at"], reverse=True)
    return {"items": out}


class DirectBody(Strict):
    member_id: uuid.UUID


@router.post("/conversations/direct")
def open_direct(body: DirectBody, ctx: TenantContext = Depends(require("comm.chat"))):
    if body.member_id == ctx.membership_id:
        err(422, "SELF")
    other = ctx.db.get(Membership, body.member_id)
    if not other or other.status != "ACTIVE":
        err(404, "NOT_FOUND")
    if "comm.chat" not in effective_perms(ctx.db, [other.id])[other.id]:
        err(403, "TARGET_NO_CHAT")
    key = ":".join(sorted([str(ctx.membership_id), str(other.id)]))
    c = ctx.db.execute(select(Conversation).where(Conversation.direct_key == key)).scalar_one_or_none()
    if not c:
        c = Conversation(organization_id=ctx.org_id, kind="DIRECT", direct_key=key, created_by=ctx.membership_id)
        ctx.db.add(c)
        ctx.db.flush()
        for m in (ctx.membership_id, other.id):
            ctx.db.add(ConversationMember(organization_id=ctx.org_id, conversation_id=c.id, membership_id=m))
    return {"id": str(c.id)}


class GroupBody(Strict):
    title: str = Field(min_length=1, max_length=120)
    member_ids: list[uuid.UUID] = Field(min_length=1, max_length=50)


@router.post("/conversations/group", status_code=201)
def create_group(body: GroupBody, ctx: TenantContext = Depends(require("comm.chat"))):
    mids = {m for m in body.member_ids if m != ctx.membership_id}
    found = {m.id for m in ctx.db.execute(select(Membership).where(Membership.id.in_(mids), Membership.status == "ACTIVE")).scalars()}
    if found != mids:
        err(404, "NOT_FOUND")
    c = Conversation(organization_id=ctx.org_id, kind="GROUP", title=body.title, created_by=ctx.membership_id, last_message_at=now())
    ctx.db.add(c)
    ctx.db.flush()
    for m in mids | {ctx.membership_id}:
        ctx.db.add(ConversationMember(organization_id=ctx.org_id, conversation_id=c.id, membership_id=m))
    ctx.db.add(Message(organization_id=ctx.org_id, conversation_id=c.id, sender_id=ctx.membership_id, kind="SYSTEM", body="أنشأ المجموعة"))
    ctx.db.flush()
    publish_to_conversation(ctx.db, c, {"type": "chat.conversation", "conversation_id": str(c.id)})
    return {"id": str(c.id)}


@router.get("/conversations/{cid}/messages")
def messages(cid: uuid.UUID, before: datetime | None = None, n: int = Query(50, alias="limit"), ctx: TenantContext = Depends(require("comm.chat"))):
    c = _conv(ctx, cid)
    q = select(Message).where(Message.conversation_id == c.id)
    if before:
        q = q.where(Message.created_at < before)
    rows = list(ctx.db.execute(q.order_by(Message.created_at.desc()).limit(min(max(n, 1), 100))).scalars())
    names = {k: v[2] for k, v in _members(ctx.db).items()}
    return {"items": [message_json(m, names) for m in reversed(rows)], "has_more": len(rows) == min(max(n, 1), 100)}


class SendBody(Strict):
    body: str = Field(min_length=1, max_length=4000)


@router.post("/conversations/{cid}/messages", status_code=201)
def send(cid: uuid.UUID, body: SendBody, request: Request, ctx: TenantContext = Depends(require("comm.chat"))):
    limit(request, f"chat:{ctx.membership_id}", 60, 60)
    c = _conv(ctx, cid)
    text = body.body.strip()
    if not text:
        err(422, "EMPTY")
    m = Message(organization_id=ctx.org_id, conversation_id=c.id, sender_id=ctx.membership_id, kind="TEXT", body=text)
    ctx.db.add(m)
    c.last_message_at = now()
    cm = ctx.db.get(ConversationMember, (c.id, ctx.membership_id))
    if cm:
        cm.last_read_at = now()
    elif c.kind == "TEAM":
        ctx.db.add(ConversationMember(organization_id=ctx.org_id, conversation_id=c.id, membership_id=ctx.membership_id, last_read_at=now()))
    ctx.db.flush()
    out = message_json(m, {ctx.membership_id: _members(ctx.db)[ctx.membership_id][2]})
    publish_to_conversation(ctx.db, c, {"type": "chat.message", "conversation_id": str(c.id), "message": out})
    return out


@router.post("/conversations/{cid}/read")
def mark_read(cid: uuid.UUID, ctx: TenantContext = Depends(require("comm.chat"))):
    c = _conv(ctx, cid)
    cm = ctx.db.get(ConversationMember, (c.id, ctx.membership_id))
    if not cm:
        cm = ConversationMember(organization_id=ctx.org_id, conversation_id=c.id, membership_id=ctx.membership_id)
        ctx.db.add(cm)
    cm.last_read_at = now()
    return {"ok": True}


@router.delete("/messages/{mid}")
def delete_message(mid: uuid.UUID, ctx: TenantContext = Depends(require("comm.chat"))):
    m = ctx.db.get(Message, mid)
    if not m or m.sender_id != ctx.membership_id or m.kind != "TEXT":
        err(404, "NOT_FOUND")
    c = _conv(ctx, m.conversation_id)
    m.deleted_at = now()
    publish_to_conversation(ctx.db, c, {"type": "chat.deleted", "conversation_id": str(c.id), "message_id": str(m.id)})
    return {"ok": True}


# ------------------------------------------------------------------ voice rooms
def _room_json(r: MeetingRoom, depts: dict):
    return {"id": str(r.id), "name": r.name, "department_id": r.department_id and str(r.department_id),
            "department": depts.get(r.department_id), "participants": comm.room_snapshot(r.organization_id).get(str(r.id), [])}


@router.get("/rooms")
def rooms(ctx: TenantContext = Depends(require("comm.meeting.join"))):
    if not ctx.db.execute(select(MeetingRoom).where(MeetingRoom.archived.is_(False))).first():
        ctx.db.add(MeetingRoom(organization_id=ctx.org_id, name="قاعة الاجتماعات العامة"))   # one room out of the box
        ctx.db.flush()
    depts = {d.id: d.name for d in ctx.db.execute(select(Department)).scalars()}
    mydept = ctx.profile.department_id if ctx.profile else None
    out = [_room_json(r, depts) for r in ctx.db.execute(select(MeetingRoom).where(MeetingRoom.archived.is_(False)).order_by(MeetingRoom.created_at)).scalars()
           if r.department_id is None or r.department_id == mydept or r.department_id in ctx.department_scope or ctx.org_wide("employees.view")]
    return {"items": out, "max_participants": 8, "can_host": ctx.can("comm.meeting.host"), "ice": ice_servers(ctx.membership_id)}


class RoomBody(Strict):
    name: str = Field(min_length=1, max_length=80)
    department_id: uuid.UUID | None = None


@router.post("/rooms", status_code=201)
def create_room(body: RoomBody, ctx: TenantContext = Depends(require("comm.meeting.host"))):
    if body.department_id and not ctx.db.get(Department, body.department_id):
        err(404, "NOT_FOUND")
    r = MeetingRoom(organization_id=ctx.org_id, name=body.name, department_id=body.department_id, created_by=ctx.membership_id)
    ctx.db.add(r)
    ctx.db.flush()
    audit(ctx, "meeting_room.created", "meeting_room", r.id, {"name": r.name})
    return _room_json(r, {})


@router.delete("/rooms/{rid}")
def archive_room(rid: uuid.UUID, ctx: TenantContext = Depends(require("comm.meeting.host"))):
    r = ctx.db.get(MeetingRoom, rid) or err(404, "NOT_FOUND")
    r.archived = True
    audit(ctx, "meeting_room.archived", "meeting_room", r.id, {"name": r.name})
    return {"ok": True}


@router.get("/ice")
def ice(ctx: TenantContext = Depends(require("comm.call"))):
    return {"ice_servers": ice_servers(ctx.membership_id)}


# ------------------------------------------------------------------ per-person grants (admins / HR)
@router.get("/members/{mid}/permissions")
def member_permissions(mid: uuid.UUID, ctx: TenantContext = Depends(require("roles.assign"))):
    m = ctx.db.get(Membership, mid) or err(404, "NOT_FOUND")
    role = ctx.db.get(Role, m.role_id)
    role_perms = set(ctx.db.execute(select(RolePermission.permission_key).where(RolePermission.role_id == role.id)).scalars())
    over = {p.permission_key: p.granted for p in ctx.db.execute(select(MembershipPermission).where(MembershipPermission.membership_id == mid)).scalars()}
    return {"role": role.key, "items": [{"key": k, "name_ar": ar, "name_en": en, "from_role": k in role_perms,
                                         "override": over.get(k), "effective": over.get(k, k in role_perms)} for k, (ar, en) in GRANTABLE.items()]}


class GrantBody(Strict):
    grants: dict[str, bool | None]   # key -> True (grant) | False (revoke) | None (back to role default)


@router.put("/members/{mid}/permissions")
def set_member_permissions(mid: uuid.UUID, body: GrantBody, ctx: TenantContext = Depends(require("roles.assign"))):
    m = ctx.db.get(Membership, mid) or err(404, "NOT_FOUND")
    target_role = ctx.db.get(Role, m.role_id)
    if target_role.rank >= ctx.role_rank and mid != ctx.membership_id and ctx.role_key != "COMPANY_OWNER":
        err(403, "RANK_TOO_HIGH")
    if set(body.grants) - set(GRANTABLE):
        err(422, "NOT_GRANTABLE")
    for key, val in body.grants.items():
        row = ctx.db.get(MembershipPermission, (mid, key))
        if val is None:
            if row:
                ctx.db.delete(row)
        elif row:
            row.granted, row.set_by, row.set_at = val, ctx.membership_id, now()
        else:
            ctx.db.add(MembershipPermission(organization_id=ctx.org_id, membership_id=mid, permission_key=key, granted=val, set_by=ctx.membership_id))
    audit(ctx, "membership.permissions_changed", "membership", mid, {"grants": body.grants})
    ctx.db.flush()
    return member_permissions(mid, ctx)
