"""Demo data seed — clearly marked demo companies (settings.demo = true, profiles is_demo = true,
emails on the reserved .demo domain). Never mixed with production data: run only when SEED_DEMO=true.

    python -m app.seed            # idempotent: skips companies that already exist
"""
import base64
import os
import random
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from nacl.signing import SigningKey
from sqlalchemy import select

from .avatars import CLOTH_WHITE, DARK, HAIR, HIJAB, PRESETS, SKIN, SUIT
from .db import platform_session, tenant_session
from .models import (AttendanceSession, Avatar, BreakSession, Department, Desk, Device, EmployeeProfile, Membership,
                     Organization, PresenceState, ActivityEvent, Role, User)
from .routers.auth import create_org_for_user
from .security import hash_password, now

DEMO_PASSWORD = os.environ.get("DEMO_PASSWORD", "Demo-2026!")
random.seed(7)

# (email local, full name, name_en, gender, dept_en, role, job title, look)
COMPANIES = [
    {"name": "نبراس للتقنية", "name_en": "Nebras Tech", "domain": "nebras.demo", "country": "JO", "industry": "technology",
     "size": "11-50", "owner": ("sami", "سامي العبدالله", "Sami Al-Abdullah", "MALE", "المدير التنفيذي", "arab_male_ghutra"),
     "people": [
         ("khaled", "خالد منصور", "Khaled Mansour", "MALE", "Engineering", "DEPARTMENT_MANAGER", "قائد فريق تقني", "male_business"),
         ("layla", "ليلى حداد", "Layla Haddad", "FEMALE", "Engineering", "EMPLOYEE", "مطوّرة واجهات", "female_business_modest"),
         ("omar", "عمر الخطيب", "Omar Al-Khatib", "MALE", "Engineering", "EMPLOYEE", "مطوّر خلفيات", "arab_male_traditional"),
         ("yazan", "يزن العلي", "Yazan Al-Ali", "MALE", "Engineering", "EMPLOYEE", "مهندس DevOps", "male_casual"),
         ("sara", "سارة القاسم", "Sara Al-Qasem", "FEMALE", "Engineering", "EMPLOYEE", "مهندسة جودة", "arab_female_abaya"),
         ("daniel", "Daniel Novak", "Daniel Novak", "MALE", "Engineering", "EMPLOYEE", "Senior Backend Engineer", "male_casual"),
         ("reem", "ريم سليمان", "Reem Suleiman", "FEMALE", "Design", "EMPLOYEE", "مصممة واجهات", "female_casual"),
         ("ziad", "زياد الحسن", "Ziad Al-Hasan", "MALE", "Design", "EMPLOYEE", "محرّر فيديو", "male_business"),
         ("rana", "رنا شريف", "Rana Sharif", "FEMALE", "Management", "HR_MANAGER", "مديرة الموارد البشرية", "female_business_modest"),
         ("huda", "هدى يوسف", "Huda Yousef", "FEMALE", "Design", "DEPARTMENT_MANAGER", "مديرة التصميم", "arab_female_abaya"),
     ]},
    {"name": "مدار للتسويق", "name_en": "Madar Marketing", "domain": "madar.demo", "country": "SA", "industry": "marketing",
     "size": "11-50", "owner": ("faisal", "فيصل القحطاني", "Faisal Al-Qahtani", "MALE", "الرئيس التنفيذي", "arab_male_bisht"),
     "people": [
         ("noura", "نورة الشهري", "Noura Al-Shehri", "FEMALE", "Campaigns", "DEPARTMENT_MANAGER", "مديرة الحملات", "arab_female_abaya"),
         ("abdulaziz", "عبدالعزيز الدوسري", "Abdulaziz Al-Dosari", "MALE", "Campaigns", "EMPLOYEE", "مسوّق أداء", "arab_male_traditional"),
         ("maha", "مها العتيبي", "Maha Al-Otaibi", "FEMALE", "Content", "EMPLOYEE", "كاتبة محتوى", "female_business_modest"),
         ("turki", "تركي المطيري", "Turki Al-Mutairi", "MALE", "Content", "EMPLOYEE", "صانع محتوى مرئي", "arab_male_ghutra"),
         ("emma", "Emma Clarke", "Emma Clarke", "FEMALE", "Campaigns", "EMPLOYEE", "Brand Strategist", "female_casual"),
         ("hassan", "حسن الزهراني", "Hassan Al-Zahrani", "MALE", "Content", "EMPLOYEE", "مصمم جرافيك", "male_casual"),
         ("lama", "لمى الحربي", "Lama Al-Harbi", "FEMALE", "Management", "COMPANY_ADMIN", "مديرة العمليات", "arab_female_abaya"),
     ]},
    {"name": "الخليج للتجارة", "name_en": "Gulf Trade Co.", "domain": "gulftrade.demo", "country": "AE", "industry": "retail",
     "size": "11-50", "owner": ("rashid", "راشد المنصوري", "Rashid Al-Mansoori", "MALE", "المدير العام", "arab_male_bisht"),
     "people": [
         ("mariam", "مريم الكعبي", "Mariam Al-Kaabi", "FEMALE", "Operations", "DEPARTMENT_MANAGER", "مديرة العمليات", "arab_female_abaya"),
         ("ahmed", "أحمد الهاشمي", "Ahmed Al-Hashimi", "MALE", "Operations", "EMPLOYEE", "منسق مخازن", "arab_male_ghutra"),
         ("priya", "Priya Sharma", "Priya Sharma", "FEMALE", "Sales", "EMPLOYEE", "Sales Executive", "female_casual"),
         ("john", "John Miller", "John Miller", "MALE", "Sales", "EMPLOYEE", "Account Manager", "male_business"),
         ("saeed", "سعيد النقبي", "Saeed Al-Naqbi", "MALE", "Sales", "EMPLOYEE", "مندوب مبيعات", "arab_male_traditional"),
         ("fatima", "فاطمة البلوشي", "Fatima Al-Balushi", "FEMALE", "Operations", "EMPLOYEE", "محاسبة", "female_business_modest"),
         ("huda", "هدى يوسف", "Huda Yousef", "FEMALE", "Sales", "EMPLOYEE", "مستشارة مبيعات (دوام جزئي)", "arab_female_abaya"),
     ]},
]
SHARED_USER = "huda"  # Huda belongs to two companies: shows one identity, two memberships


def _vary(preset: str, seed: int, name: str) -> dict:
    r = random.Random(seed)
    doc = {**PRESETS[preset]["doc"], "schema": "vc.avatar/1", "display_name": name}
    doc["skin"] = r.choice(SKIN[:6])
    doc["hair"] = {**doc["hair"], "color": r.choice(HAIR[:6])}
    out = []
    for o in doc["outfit"]:
        o = {**o, "tints": dict(o.get("tints", {}))}
        if o["item"] in ("thobe_saudi", "kandura"):
            o["tints"]["cloth"] = r.choice(CLOTH_WHITE[:5])
        if o["item"] == "hijab":
            o["tints"]["cloth"] = r.choice(HIJAB)
        if o["item"].startswith("abaya"):
            o["tints"]["cloth"] = r.choice(DARK[:5])
        if o["item"] in ("suit_male",):
            c = r.choice(SUIT[:5]); o["tints"] = {"top": c, "bottom": c}
        if o["item"] == "modest_coat":
            o["tints"]["cloth"] = r.choice(SUIT + ["#2f6f73"])
        out.append(o)
    doc["outfit"] = out
    doc["height"] = r.choice(["regular", "regular", "tall", "short"])
    return doc


def _user(db, email, name, name_en):
    u = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if not u:
        u = User(email=email, full_name=name, display_name_en=name_en, password_hash=hash_password(DEMO_PASSWORD), is_demo=True)
        db.add(u)
        db.flush()
    return u


def seed_company(c: dict, shared: dict):
    with platform_session() as db:
        if db.execute(select(Organization.id).where(Organization.name == c["name"])).first():
            print("exists:", c["name_en"])
            return
        ol, on, oen, og, otitle, olook = c["owner"]
        owner = _user(db, f"{ol}@{c['domain']}", on, oen)
    org_id = create_org_for_user(owner, {"company_name": c["name"], "company_name_en": c["name_en"],
                                         "company_email": f"info@{c['domain']}", "country": c["country"],
                                         "industry": c["industry"], "company_size": c["size"], "owner_gender": og,
                                         "owner_title": otitle}, demo=True)
    with tenant_session(org_id) as db:
        org = db.get(Organization, org_id)
        org.name_en = c["name_en"]
        sub = db.execute(select(Avatar)).scalar_one()
        sub.appearance = _vary(olook, 1, on)
        db.execute(select(EmployeeProfile)).scalar_one().is_demo = True
        depts = {d.name_en: d for d in db.execute(select(Department)).scalars()}
        roles = {r.key: r for r in db.execute(select(Role).where(Role.organization_id.is_(None))).scalars()}
        free = [d for d in db.execute(select(Desk).where(Desk.employee_profile_id.is_(None)).order_by(Desk.ref)).scalars() if d.ref != "REC-1"]
        # department desk zones: cluster A -> first dept, cluster B -> second, M -> management
        order = list(dict.fromkeys(x[4] for x in c["people"] if x[4] != "Management"))
        zone = {order[0]: "A-", order[1]: "B-", "Management": "M-"}
        from .models import Subscription, SubscriptionPlan
        plan = db.execute(select(SubscriptionPlan).where(SubscriptionPlan.key == "BUSINESS")).scalar_one()
        subs = db.execute(select(Subscription)).scalar_one()
        subs.plan_id, subs.status = plan.id, "ACTIVE"
        profiles = []
        for i, (loc, name, name_en, g, dept, role, title, look) in enumerate(c["people"]):
            email = f"{loc}@{'nebras.demo' if loc == SHARED_USER else c['domain']}"
            with platform_session() as p:
                uid = _user(p, email, name, name_en).id
            m = Membership(organization_id=org_id, user_id=uid, role_id=roles[role].id, status="ACTIVE")
            db.add(m)
            db.flush()
            prof = EmployeeProfile(organization_id=org_id, membership_id=m.id, job_title=title, gender=g,
                                   department_id=depts[dept].id, employee_number=f"E-{100 + i}", is_demo=True)
            db.add(prof)
            db.flush()
            if role == "DEPARTMENT_MANAGER":
                from .models import MembershipDepartmentScope
                db.add(MembershipDepartmentScope(organization_id=org_id, membership_id=m.id, department_id=depts[dept].id))
            want = zone.get(dept, "A-")
            d = next((x for x in free if x.ref.startswith(want)), None) or (free[0] if free else None)
            if d:
                free.remove(d)
                d.employee_profile_id, d.department_id = prof.id, depts[dept].id
            db.add(Avatar(organization_id=org_id, membership_id=m.id, appearance=_vary(look, i + 11, name)))
            profiles.append(prof)
            if i % 3 == 0:
                k = SigningKey.generate()
                db.add(Device(organization_id=org_id, membership_id=m.id, name=f"{name_en.split()[0]}-LAPTOP", os="Windows 11",
                              agent_version="0.1.0", public_key=bytes(k.verify_key), status="ACTIVE", last_seen_at=now()))
        db.flush()
        owner_prof = db.execute(select(EmployeeProfile).join(Membership, Membership.id == EmployeeProfile.membership_id)
                                .where(Membership.user_id == owner.id)).scalar_one()
        everyone = profiles + [owner_prof]
        # past 10 working days of attendance (demo history)
        tz = ZoneInfo(org.timezone)
        wd = org.settings.get("working_days", [0, 1, 2, 3, 4])
        day = datetime.now(tz).date()
        n = 0
        while n < 10:
            day -= timedelta(days=1)
            if (day.weekday() + 1) % 7 not in wd:
                continue
            n += 1
            for p in everyone:
                if random.random() < 0.07:
                    continue
                cin = datetime.combine(day, time(8, 40), tz) + timedelta(minutes=random.randint(0, 40))
                cout = datetime.combine(day, time(16, 50), tz) + timedelta(minutes=random.randint(0, 50))
                s = AttendanceSession(organization_id=org_id, employee_profile_id=p.id, clock_in=cin, clock_out=cout,
                                      source=random.choice(["AGENT", "WEB"]), late=cin.time() > time(9, 10))
                db.add(s)
                db.flush()
                b = cin + timedelta(hours=3, minutes=random.randint(0, 60))
                db.add(BreakSession(organization_id=org_id, employee_profile_id=p.id, attendance_session_id=s.id,
                                    started_at=b, ended_at=b + timedelta(minutes=random.randint(20, 45)), kind="lunch"))
        # today's varied live states (the simulator keeps them moving)
        states = ["WORKING", "WORKING", "WORKING", "IDLE", "ON_BREAK", "WORKING", "OFFLINE", "WORKING", "CLOCKED_IN", "WORKING", "AWAY"]
        t = now()
        for i, p in enumerate(everyone):
            st = states[i % len(states)]
            ps = db.get(PresenceState, p.id) or PresenceState(employee_profile_id=p.id, organization_id=org_id)
            ps.state, ps.since, ps.last_heartbeat_at = st, t - timedelta(minutes=random.randint(1, 50)), t
            db.add(ps)
            if st != "OFFLINE":
                cin = t - timedelta(minutes=random.randint(20, 140))
                s = AttendanceSession(organization_id=org_id, employee_profile_id=p.id, clock_in=cin, source="SIM", late=False)
                db.add(s)
                db.flush()
                db.add(ActivityEvent(organization_id=org_id, employee_profile_id=p.id, type="employee.clocked_in", state="CLOCKED_IN",
                                     server_ts=cin, source="SIM", meta={"simulated": True}))
                db.add(ActivityEvent(organization_id=org_id, employee_profile_id=p.id, type="seed.state", state=st,
                                     server_ts=ps.since, source="SIM", meta={"simulated": True}))
                if st == "ON_BREAK":
                    db.add(BreakSession(organization_id=org_id, employee_profile_id=p.id, attendance_session_id=s.id,
                                        started_at=ps.since, kind="short"))
    print("seeded:", c["name_en"], org_id)


def main():
    shared: dict = {}
    for c in COMPANIES:
        seed_company(c, shared)
    print(f"\nDemo password for every demo account: {DEMO_PASSWORD}")


if __name__ == "__main__":
    main()
