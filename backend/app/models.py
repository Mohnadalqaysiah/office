"""Database models.

GLOBAL tables have no organization_id and no RLS.
TENANT tables carry organization_id NOT NULL and get the RLS policy in the migration
(see TENANT_TABLES at the bottom; CI test checks every one has RLS enabled).
"""
import uuid
from datetime import datetime, date

from sqlalchemy import (BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, LargeBinary, String, Text,
                        UniqueConstraint, Index, func, text)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def uid():
    return uuid.uuid4()


class Base(DeclarativeBase):
    pass


def pk():
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uid)


def org_fk():
    return mapped_column(UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)


def ts(nullable=True, default_now=False):
    if default_now:
        return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    return mapped_column(DateTime(timezone=True), nullable=nullable)


# ----------------------------------------------------------------- GLOBAL
class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = pk()
    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False)  # stored lower-case
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    display_name_en: Mapped[str | None] = mapped_column(String(160))
    locale: Mapped[str] = mapped_column(String(5), default="ar")
    password_hash: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE")
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = ts(default_now=True)
    last_login_at: Mapped[datetime | None] = ts()


class UserSession(Base):
    __tablename__ = "user_sessions"
    id: Mapped[uuid.UUID] = pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="tenant")  # tenant | platform
    refresh_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    created_at: Mapped[datetime] = ts(default_now=True)
    expires_at: Mapped[datetime] = ts(nullable=False)
    revoked_at: Mapped[datetime | None] = ts()
    active_organization_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class PlatformStaff(Base):
    __tablename__ = "platform_staff"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(32), default="PLATFORM_SUPER_ADMIN")
    created_at: Mapped[datetime] = ts(default_now=True)


class Permission(Base):
    __tablename__ = "permissions"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    scope: Mapped[str] = mapped_column(String(12))  # ORG | DEPARTMENT | SELF
    description: Mapped[str] = mapped_column(Text, default="")


class Role(Base):
    __tablename__ = "roles"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)  # null = system role
    key: Mapped[str] = mapped_column(String(40))
    name_ar: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str] = mapped_column(String(80))
    rank: Mapped[int] = mapped_column(Integer, default=0)  # higher = more powerful; cannot grant above own
    is_system: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (UniqueConstraint("organization_id", "key"),)


class RolePermission(Base):
    __tablename__ = "role_permissions"
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True)
    permission_key: Mapped[str] = mapped_column(ForeignKey("permissions.key"), primary_key=True)
    department_scoped: Mapped[bool] = mapped_column(Boolean, default=False)


class SubscriptionPlan(Base):
    __tablename__ = "subscription_plans"
    id: Mapped[uuid.UUID] = pk()
    key: Mapped[str] = mapped_column(String(40), unique=True)
    name_ar: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str] = mapped_column(String(80))
    price_monthly: Mapped[float | None] = mapped_column()
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    unit: Mapped[str] = mapped_column(String(10), default="PER_SEAT")
    trial_days: Mapped[int | None] = mapped_column(Integer)
    entitlements: Mapped[dict] = mapped_column(JSONB, default=dict)
    is_public: Mapped[bool] = mapped_column(Boolean, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class PlatformAuditLog(Base):
    __tablename__ = "platform_audit_logs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    staff_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    organization_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    action: Mapped[str] = mapped_column(String(80))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = ts(default_now=True)


# ----------------------------------------------------------------- TENANT
class Organization(Base):
    __tablename__ = "organizations"
    id: Mapped[uuid.UUID] = pk()
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    name: Mapped[str] = mapped_column(String(160))
    name_en: Mapped[str | None] = mapped_column(String(160))
    company_email: Mapped[str] = mapped_column(String(320))
    country: Mapped[str] = mapped_column(String(2))
    timezone: Mapped[str] = mapped_column(String(64))
    industry: Mapped[str] = mapped_column(String(64))
    size_band: Mapped[str] = mapped_column(String(16))
    logo: Mapped[str | None] = mapped_column(Text)  # small data URL (re-encoded server side)
    status: Mapped[str] = mapped_column(String(20), default="PENDING")
    settings: Mapped[dict] = mapped_column(JSONB, default=dict)
    onboarding_completed_at: Mapped[datetime | None] = ts()
    created_at: Mapped[datetime] = ts(default_now=True)
    status_changed_at: Mapped[datetime | None] = ts()


class Membership(Base):
    __tablename__ = "organization_memberships"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id"))
    status: Mapped[str] = mapped_column(String(12), default="ACTIVE")  # ACTIVE | SUSPENDED | REMOVED
    joined_at: Mapped[datetime] = ts(default_now=True)
    removed_at: Mapped[datetime | None] = ts()
    __table_args__ = (UniqueConstraint("organization_id", "user_id"),)


class Department(Base):
    __tablename__ = "departments"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    name: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str | None] = mapped_column(String(80))
    color: Mapped[str] = mapped_column(String(9), default="#2ec4a6")
    created_at: Mapped[datetime] = ts(default_now=True)


class MembershipDepartmentScope(Base):
    __tablename__ = "membership_department_scopes"
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"), primary_key=True)
    department_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("departments.id", ondelete="CASCADE"), primary_key=True)


class EmployeeProfile(Base):
    __tablename__ = "employee_profiles"
    id: Mapped[uuid.UUID] = pk()
    gender: Mapped[str] = mapped_column(String(6), default="MALE")  # only used to pick the default avatar body
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"), unique=True)
    job_title: Mapped[str | None] = mapped_column(String(120))
    job_title_en: Mapped[str | None] = mapped_column(String(120))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    employee_number: Mapped[str | None] = mapped_column(String(40))
    schedule: Mapped[dict | None] = mapped_column(JSONB)  # override of org working hours
    monitoring_policy_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)


class Invitation(Base):
    __tablename__ = "invitations"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    email: Mapped[str] = mapped_column(String(320))
    full_name: Mapped[str | None] = mapped_column(String(160))
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id"))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    job_title: Mapped[str | None] = mapped_column(String(120))
    avatar_gender: Mapped[str] = mapped_column(String(6), default="MALE")
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    status: Mapped[str] = mapped_column(String(12), default="PENDING")
    expires_at: Mapped[datetime] = ts(nullable=False)
    invited_by_membership_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    accepted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    accepted_at: Mapped[datetime | None] = ts()
    send_count: Mapped[int] = mapped_column(Integer, default=1)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = ts(default_now=True)
    __table_args__ = (Index("one_pending_invite", "organization_id", "email", unique=True,
                            postgresql_where=text("status = 'PENDING'")),)


class Floor(Base):
    __tablename__ = "floors"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    name: Mapped[str] = mapped_column(String(80), default="الطابق الأول")
    level: Mapped[int] = mapped_column(Integer, default=1)
    layout: Mapped[dict] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = ts(default_now=True)


class Desk(Base):
    __tablename__ = "desks"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    floor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"))
    ref: Mapped[str] = mapped_column(String(40))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    employee_profile_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("employee_profiles.id", ondelete="SET NULL"), unique=True)
    __table_args__ = (UniqueConstraint("floor_id", "ref"),)


class MonitoringPolicy(Base):
    __tablename__ = "monitoring_policies"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    name: Mapped[str] = mapped_column(String(80))
    config: Mapped[dict] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer, default=1)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    requires_ack: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = ts(default_now=True)


class PolicyAcknowledgement(Base):
    __tablename__ = "policy_acknowledgements"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"))
    policy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("monitoring_policies.id", ondelete="CASCADE"))
    version: Mapped[int] = mapped_column(Integer)
    acknowledged_at: Mapped[datetime] = ts(default_now=True)


class Device(Base):
    __tablename__ = "devices"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(120))
    os: Mapped[str] = mapped_column(String(60))
    agent_version: Mapped[str] = mapped_column(String(20), default="")
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    status: Mapped[str] = mapped_column(String(12), default="ACTIVE")   # PENDING (awaiting approval) | ACTIVE | REVOKED
    kind: Mapped[str] = mapped_column(String(10), default="AGENT")      # AGENT (desktop app) | BROWSER (registered browser)
    enrolled_at: Mapped[datetime] = ts(default_now=True)
    last_seen_at: Mapped[datetime | None] = ts()
    approved_at: Mapped[datetime | None] = ts()
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class EnrollmentCode(Base):
    __tablename__ = "enrollment_codes"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"))
    code_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    expires_at: Mapped[datetime] = ts(nullable=False)
    used_at: Mapped[datetime | None] = ts()
    device_status: Mapped[str] = mapped_column(String(12), default="ACTIVE")   # status the enrolled device starts with


class PresenceState(Base):
    __tablename__ = "presence_states"
    employee_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("employee_profiles.id", ondelete="CASCADE"), primary_key=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    state: Mapped[str] = mapped_column(String(16), default="OFFLINE")
    since: Mapped[datetime] = ts(default_now=True)
    last_heartbeat_at: Mapped[datetime | None] = ts()
    device_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    app: Mapped[str | None] = mapped_column(String(160))
    input_active: Mapped[bool] = mapped_column(Boolean, default=False)
    mobile: Mapped[bool] = mapped_column(Boolean, default=False)        # present from a phone (permission presence.mobile)
    confirmed_at: Mapped[datetime | None] = ts()                         # last "I'm here" from the phone


class AttendanceSession(Base):
    __tablename__ = "attendance_sessions"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    employee_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("employee_profiles.id", ondelete="CASCADE"))
    clock_in: Mapped[datetime] = ts(nullable=False)
    clock_out: Mapped[datetime | None] = ts()
    source: Mapped[str] = mapped_column(String(12), default="WEB")
    late: Mapped[bool] = mapped_column(Boolean, default=False)
    ended_reason: Mapped[str | None] = mapped_column(String(40))
    # where the clock-in came from (shown to the employee too)
    device_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    ip: Mapped[str | None] = mapped_column(String(64))
    country: Mapped[str | None] = mapped_column(String(2))
    network: Mapped[str | None] = mapped_column(String(64))        # "AS48832" or an address prefix when the ISP is unknown
    network_name: Mapped[str | None] = mapped_column(String(120))
    flags: Mapped[list] = mapped_column(JSONB, default=list)        # new_network | foreign_country
    __table_args__ = (Index("ix_att_org_emp_in", "organization_id", "employee_profile_id", "clock_in"),)


class KnownNetwork(Base):
    """Networks (internet providers) an employee usually works from. The first one is approved automatically."""
    __tablename__ = "known_networks"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    employee_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("employee_profiles.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(64))
    name: Mapped[str | None] = mapped_column(String(120))
    country: Mapped[str | None] = mapped_column(String(2))
    status: Mapped[str] = mapped_column(String(10), default="PENDING")   # APPROVED | PENDING | REJECTED
    auto: Mapped[bool] = mapped_column(Boolean, default=False)
    first_seen_at: Mapped[datetime] = ts(default_now=True)
    last_seen_at: Mapped[datetime | None] = ts()
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    __table_args__ = (UniqueConstraint("employee_profile_id", "key", name="uq_known_network"),)


class BreakSession(Base):
    __tablename__ = "break_sessions"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    employee_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("employee_profiles.id", ondelete="CASCADE"))
    attendance_session_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("attendance_sessions.id", ondelete="CASCADE"))
    started_at: Mapped[datetime] = ts(nullable=False)
    ended_at: Mapped[datetime | None] = ts()
    kind: Mapped[str] = mapped_column(String(12), default="short")


class ActivityEvent(Base):
    __tablename__ = "activity_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    employee_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("employee_profiles.id", ondelete="CASCADE"))
    device_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    type: Mapped[str] = mapped_column(String(48))
    state: Mapped[str | None] = mapped_column(String(16))
    server_ts: Mapped[datetime] = ts(default_now=True)
    client_ts: Mapped[datetime | None] = ts()
    client_event_id: Mapped[str | None] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(String(12), default="WEB")
    meta: Mapped[dict] = mapped_column(JSONB, default=dict)
    __table_args__ = (Index("ix_act_org_emp_ts", "organization_id", "employee_profile_id", "server_ts"),
                      Index("ux_act_client_event", "organization_id", "device_id", "client_event_id", unique=True,
                            postgresql_where=text("client_event_id IS NOT NULL")))


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    actor_membership_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    actor_kind: Mapped[str] = mapped_column(String(20), default="MEMBER")
    action: Mapped[str] = mapped_column(String(80))
    target_type: Mapped[str | None] = mapped_column(String(40))
    target_id: Mapped[str | None] = mapped_column(String(64))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = ts(default_now=True)


class Subscription(Base):
    __tablename__ = "subscriptions"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE"), unique=True)
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("subscription_plans.id"))
    status: Mapped[str] = mapped_column(String(12), default="TRIALING")
    trial_ends_at: Mapped[datetime | None] = ts()
    current_period_end: Mapped[datetime | None] = ts()
    grace_ends_at: Mapped[datetime | None] = ts()
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, default=False)
    overrides: Mapped[dict] = mapped_column(JSONB, default=dict)
    payment_status: Mapped[str] = mapped_column(String(16), default="NONE")
    # plan change requested by the company, waiting for platform approval (no payment gateway yet)
    requested_plan_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("subscription_plans.id"), nullable=True)
    requested_at: Mapped[datetime | None] = ts()
    request_note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    updated_at: Mapped[datetime] = ts(default_now=True)


class SubscriptionEvent(Base):
    __tablename__ = "subscription_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    type: Mapped[str] = mapped_column(String(40))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = ts(default_now=True)


class Avatar(Base):
    __tablename__ = "avatars"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"), unique=True)
    appearance: Mapped[dict] = mapped_column(JSONB)
    rev: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = ts(default_now=True)


class AvatarPolicy(Base):
    __tablename__ = "company_avatar_policies"
    organization_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True)
    config: Mapped[dict] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = ts(default_now=True)


class ProvisioningJob(Base):
    __tablename__ = "provisioning_jobs"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    step: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(10))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = ts(default_now=True)
    __table_args__ = (UniqueConstraint("organization_id", "step"),)


class Announcement(Base):
    __tablename__ = "announcements"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    author_membership_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = ts(default_now=True)


# tables whose rows belong to exactly one organization -> RLS
TENANT_TABLES = [t for t in Base.metadata.tables if "organization_id" in Base.metadata.tables[t].c] + ["organizations"]
TENANT_TABLES = [t for t in TENANT_TABLES if t not in ("roles", "platform_audit_logs")]


class MembershipPermission(Base):
    """Per-person grant (granted=True) or revoke (granted=False) on top of the role, for GRANTABLE permissions."""
    __tablename__ = "membership_permissions"
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"), primary_key=True)
    permission_key: Mapped[str] = mapped_column(ForeignKey("permissions.key"), primary_key=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    granted: Mapped[bool] = mapped_column(Boolean, default=True)
    set_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    set_at: Mapped[datetime] = ts(default_now=True)


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    kind: Mapped[str] = mapped_column(String(8))     # DIRECT | GROUP | TEAM (department; department_id null = whole company)
    title: Mapped[str | None] = mapped_column(String(120))
    department_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    direct_key: Mapped[str | None] = mapped_column(String(80))   # "<mid>:<mid>" sorted, for DIRECT
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = ts(default_now=True)
    last_message_at: Mapped[datetime | None] = ts()
    __table_args__ = (UniqueConstraint("organization_id", "direct_key", name="uq_direct_conversation"),
                      UniqueConstraint("organization_id", "kind", "department_id", name="uq_team_conversation"))


class ConversationMember(Base):
    __tablename__ = "conversation_members"
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), primary_key=True)
    membership_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organization_memberships.id", ondelete="CASCADE"), primary_key=True)
    organization_id: Mapped[uuid.UUID] = org_fk()
    last_read_at: Mapped[datetime | None] = ts()
    joined_at: Mapped[datetime] = ts(default_now=True)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))   # membership; null = system
    kind: Mapped[str] = mapped_column(String(8), default="TEXT")              # TEXT | CALL | SYSTEM
    body: Mapped[str] = mapped_column(Text)
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = ts(default_now=True)
    deleted_at: Mapped[datetime | None] = ts()
    __table_args__ = (Index("ix_messages_conv_created", "conversation_id", "created_at"),)


class MeetingRoom(Base):
    __tablename__ = "meeting_rooms"
    id: Mapped[uuid.UUID] = pk()
    organization_id: Mapped[uuid.UUID] = org_fk()
    name: Mapped[str] = mapped_column(String(80))
    department_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))   # set = team room (its members only)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = ts(default_now=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class ContactMessage(Base):
    """'Contact us' form on the public site; read by platform staff (not tenant data)."""
    __tablename__ = "contact_messages"
    id: Mapped[uuid.UUID] = pk()
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(254))
    phone: Mapped[str | None] = mapped_column(String(40))
    company: Mapped[str | None] = mapped_column(String(160))
    topic: Mapped[str] = mapped_column(String(20), default="GENERAL")     # GENERAL | SALES | SUPPORT | PARTNERSHIP
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="NEW")        # NEW | READ | ARCHIVED
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = ts(default_now=True)
