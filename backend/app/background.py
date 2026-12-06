"""Background loops (single process):
* heartbeat sweeper: present employees with no heartbeat for HEARTBEAT_EXPIRY -> AWAY (server decides, not the client);
  AWAY for > 6h -> auto clock-out.
* demo simulator: only for organizations flagged settings.demo == true AND demo_simulation == true, and only for
  employee profiles flagged is_demo. It sends events through the same validated engine as real clients (source=SIM).
Both iterate organizations with a privileged query, then do all work inside that org's RLS context.
"""
import asyncio
import logging
import random
import time
from datetime import timedelta

from sqlalchemy import select

from .config import settings
from .db import platform_session, tenant_session
from .models import AuditLog, EmployeeProfile, Organization, PresenceState, Subscription, SubscriptionEvent
from .presence import apply_event
from .security import now

log = logging.getLogger("vc.bg")
ACTIVE_HB = ("CLOCKED_IN", "WORKING", "IDLE", "IN_MEETING")


MOBILE_EXPIRY = timedelta(minutes=5)    # phones pause pages in the background: allow a longer gap


def sweep_once():
    cutoff = now() - timedelta(seconds=settings.heartbeat_expiry_seconds)
    with platform_session() as db:
        stale = db.execute(select(PresenceState.organization_id, PresenceState.employee_profile_id)
                           .where(PresenceState.state.in_(ACTIVE_HB), PresenceState.mobile.is_(False), PresenceState.last_heartbeat_at < cutoff)).all()
        stale += db.execute(select(PresenceState.organization_id, PresenceState.employee_profile_id)
                            .where(PresenceState.state.in_(ACTIVE_HB), PresenceState.mobile.is_(True),
                                   PresenceState.last_heartbeat_at < now() - MOBILE_EXPIRY)).all()
        # phone presence: "still working?" must be confirmed every N minutes (company setting), else IDLE
        unconfirmed = []
        for ps, org in db.execute(select(PresenceState, Organization).join(Organization, Organization.id == PresenceState.organization_id)
                                  .where(PresenceState.mobile.is_(True), PresenceState.state == "WORKING")).all():
            minutes = int((org.settings or {}).get("mobile_check_minutes", 30))
            if ps.confirmed_at and ps.confirmed_at < now() - timedelta(minutes=minutes + 5):
                unconfirmed.append((org.id, ps.employee_profile_id))
        long_away = db.execute(select(PresenceState.organization_id, PresenceState.employee_profile_id)
                               .where(PresenceState.state == "AWAY", PresenceState.since < now() - timedelta(hours=6))).all()
    for org_id, pid in unconfirmed:
        with tenant_session(org_id) as db:
            ps = db.get(PresenceState, pid)
            if ps and ps.state == "WORKING":
                apply_event(db, db.get(Organization, org_id), db.get(EmployeeProfile, pid), "employee.idle_detected",
                            {"reason": "mobile_not_confirmed"}, source="SERVER", actor_client=False)
    for org_id, pid in stale:
        with tenant_session(org_id) as db:
            org, prof = db.get(Organization, org_id), db.get(EmployeeProfile, pid)
            ps = db.get(PresenceState, pid)
            lim = now() - MOBILE_EXPIRY if ps.mobile else cutoff
            if ps.state in ACTIVE_HB and ps.last_heartbeat_at < lim:
                apply_event(db, org, prof, "employee.device_disconnected",
                            {"reason": "heartbeat_expired", "last_heartbeat": ps.last_heartbeat_at.isoformat()},
                            source="SERVER", actor_client=False)
    for org_id, pid in long_away:
        with tenant_session(org_id) as db:
            apply_event(db, db.get(Organization, org_id), db.get(EmployeeProfile, pid), "employee.clocked_out",
                        {"reason": "auto_timeout"}, source="SERVER", actor_client=False)


def expire_trials_once():
    """Free trial ended and the platform admin has not activated a plan -> EXPIRED (no new seats; data kept)."""
    with platform_session() as db:
        for s in db.execute(select(Subscription).where(Subscription.status == "TRIALING", Subscription.trial_ends_at < now())).scalars():
            s.status, s.updated_at = "EXPIRED", now()
            db.add(SubscriptionEvent(organization_id=s.organization_id, type="trial_expired", data={}))
            db.add(AuditLog(organization_id=s.organization_id, actor_kind="SYSTEM", action="subscription.trial_expired", data={}))


# ------------------------------------------------------------------ demo simulator
_plan: dict = {}
_last_meeting: dict = {}


def _p(pid):
    return _plan.setdefault(pid, {"next": time.time() + random.uniform(2, 25), "hb": 0, "offline_until": 0})


def simulate_once():
    with platform_session() as db:
        orgs = [o.id for o in db.execute(select(Organization).where(Organization.status == "ACTIVE")).scalars()
                if (o.settings or {}).get("demo") and (o.settings or {}).get("demo_simulation")]
    t = time.time()
    for org_id in orgs:
        with tenant_session(org_id) as db:
            org = db.get(Organization, org_id)
            rows = db.execute(select(EmployeeProfile, PresenceState).join(PresenceState, PresenceState.employee_profile_id == EmployeeProfile.id)
                              .where(EmployeeProfile.is_demo.is_(True))).all()
            present = []
            for prof, ps in rows:
                p = _p(prof.id)

                def ev(etype, meta=None):
                    try:
                        with db.begin_nested():
                            apply_event(db, org, prof, etype, {**(meta or {}), "simulated": True}, source="SIM", actor_client=False)
                    except Exception:
                        pass
                st = ps.state
                # heartbeats unless "disconnected"
                if st in ACTIVE_HB and t >= p["hb"] and t >= p["offline_until"]:
                    p["hb"] = t + 30
                    ev("employee.heartbeat", {"input_active": st == "WORKING"})
                if t < p["next"]:
                    if st in ("WORKING", "IDLE"):
                        present.append((prof, ps))
                    continue
                r = random.random()
                if st in ("OFFLINE", "CLOCKED_OUT"):
                    ev("employee.clocked_in"); p["next"] = t + random.uniform(10, 25); p["hb"] = t + 30
                elif st == "CLOCKED_IN":
                    ev("employee.activity_changed", {"activity": "active", "app": random.choice(["VS Code", "Figma", "Excel", "Outlook", "Chrome"])})
                    p["next"] = t + random.uniform(60, 150)
                elif st == "WORKING":
                    if r < 0.42:
                        ev("employee.activity_changed", {"activity": "active", "app": random.choice(["VS Code", "Figma", "Excel", "Outlook", "Chrome", "Slack"])})
                        p["next"] = t + random.uniform(60, 150)
                    elif r < 0.60:
                        ev("employee.idle_detected", {"idle_seconds": 300}); p["next"] = t + random.uniform(20, 45)
                    elif r < 0.78:
                        ev("employee.break_started", {"kind": random.choice(["short", "short", "lunch"])}); p["next"] = t + random.uniform(45, 100)
                    elif r < 0.88:
                        ev("employee.clocked_out"); p["next"] = t + random.uniform(60, 180)
                    else:   # stop heartbeats: the SERVER will mark AWAY after the expiry window
                        p["offline_until"] = t + random.uniform(130, 200); p["next"] = p["offline_until"] + 1
                elif st == "IDLE":
                    ev("employee.activity_changed", {"activity": "active"}); p["next"] = t + random.uniform(60, 150)
                elif st == "ON_BREAK":
                    ev("employee.break_ended"); p["next"] = t + random.uniform(60, 150)
                elif st == "IN_MEETING":
                    ev("employee.meeting_ended"); p["next"] = t + random.uniform(60, 150)
                elif st == "AWAY":
                    if t >= p["offline_until"]:
                        ev("employee.device_reconnected", {"buffered": random.randint(2, 12)}); p["hb"] = t + 30
                        p["next"] = t + random.uniform(60, 150)
            # occasional department meeting
            if present and t - _last_meeting.get(org_id, 0) > 200 and random.random() < 0.08:
                _last_meeting[org_id] = t
                dept = random.choice([pr.department_id for pr, _ in present])
                group = [x for x in present if x[0].department_id == dept][:6]
                if len(group) >= 2:
                    for prof, ps in group:
                        try:
                            with db.begin_nested():
                                apply_event(db, org, prof, "employee.meeting_started", {"title": "Team sync", "simulated": True},
                                            source="SIM", actor_client=False)
                            _p(prof.id)["next"] = t + random.uniform(70, 110)
                        except Exception:
                            pass


async def loop():
    n = 0
    while True:
        try:
            await asyncio.to_thread(simulate_once)
            if n % 5 == 0:
                await asyncio.to_thread(sweep_once)
            if n % 300 == 0:
                await asyncio.to_thread(expire_trials_once)
        except Exception:
            log.exception("background loop error")
        n += 1
        await asyncio.sleep(2)
