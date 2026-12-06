"""Static catalogs seeded into the database: permissions, system roles, default plans."""

PERMISSIONS = {
    "organization.view": "ORG", "organization.manage": "ORG", "organization.transfer_ownership": "ORG",
    "organization.close": "ORG",
    "employees.view": "DEPARTMENT", "employees.invite": "DEPARTMENT", "employees.manage": "DEPARTMENT",
    "roles.assign": "ORG", "departments.manage": "ORG",
    "attendance.view": "DEPARTMENT", "attendance.manage": "DEPARTMENT", "attendance.export": "DEPARTMENT",
    "activity.view": "DEPARTMENT", "monitoring.configure": "ORG", "schedules.manage": "ORG",
    "office.view": "ORG", "office.manage": "ORG", "avatars.policy.manage": "ORG", "avatars.reset": "DEPARTMENT",
    "announcements.publish": "ORG", "reports.view": "DEPARTMENT", "audit.view": "ORG",
    "billing.manage": "ORG", "subscription.view": "ORG", "devices.manage": "DEPARTMENT",
    "self.attendance": "SELF", "self.activity": "SELF", "self.avatar": "SELF", "self.devices": "SELF",
    # communication (role defaults below; admins can grant / revoke per person)
    "comm.chat": "SELF", "comm.call": "SELF", "comm.meeting.join": "SELF", "comm.meeting.host": "ORG",
    "presence.mobile": "SELF",
}
# what an admin may grant or revoke for one person, on top of their role
GRANTABLE = {
    "comm.chat": ("المحادثات الفورية", "Instant chat"),
    "comm.call": ("الاتصال الصوتي", "Voice calls"),
    "comm.meeting.join": ("الانضمام للاجتماعات الصوتية", "Join voice meetings"),
    "comm.meeting.host": ("إنشاء غرف الاجتماعات وإدارتها", "Create and manage meeting rooms"),
    "presence.mobile": ("تسجيل الحضور من الموبايل", "Clock in from mobile"),
}

_ALL = list(PERMISSIONS)
_SELF = [p for p in _ALL if p.startswith("self.")] + ["organization.view", "office.view", "comm.chat", "comm.call", "comm.meeting.join"]
_HR = _SELF + ["employees.view", "employees.invite", "employees.manage", "roles.assign", "departments.manage",
               "attendance.view", "attendance.manage", "attendance.export", "activity.view", "monitoring.configure",
               "schedules.manage", "avatars.policy.manage", "avatars.reset", "announcements.publish", "reports.view",
               "subscription.view", "devices.manage", "comm.meeting.host"]
_ADMIN = sorted(set(_HR + ["organization.manage", "office.manage", "audit.view"]))
_DEPT = _SELF + ["employees.view", "employees.invite", "employees.manage", "attendance.view", "attendance.manage",
                 "attendance.export", "activity.view", "avatars.reset", "reports.view", "devices.manage", "comm.meeting.host"]

# key: (name_ar, name_en, rank, permissions, department_scoped_permissions)
SYSTEM_ROLES = {
    "COMPANY_OWNER": ("مالك الشركة", "Company owner", 100, _ALL, []),
    "COMPANY_ADMIN": ("مدير النظام", "Company admin", 80, _ADMIN, []),
    "HR_MANAGER": ("مدير الموارد البشرية", "HR manager", 60, _HR, []),
    "DEPARTMENT_MANAGER": ("مدير قسم", "Department manager", 40, _DEPT,
                           [p for p in _DEPT if PERMISSIONS[p] == "DEPARTMENT"]),
    "EMPLOYEE": ("موظف", "Employee", 10, _SELF, []),
}

# placeholders: the platform admin edits these in the admin portal (no code change)
DEFAULT_PLANS = [
    ("FREE_TRIAL", "تجربة مجانية", "Free trial", None, 14, 0,
     {"max_employees": 10, "max_departments": 5, "max_floors": 1, "monitoring.app_metadata": True,
      "reports.export": True, "retention.activity_days": 14, "avatars.custom_collections": False}),
    ("STARTER", "البداية", "Starter", 4.0, None, 1,
     {"max_employees": 25, "max_departments": 5, "max_floors": 1, "monitoring.app_metadata": False,
      "reports.export": True, "retention.activity_days": 30, "avatars.custom_collections": False}),
    ("BUSINESS", "الأعمال", "Business", 7.0, None, 2,
     {"max_employees": 100, "max_departments": 20, "max_floors": 3, "monitoring.app_metadata": True,
      "reports.export": True, "retention.activity_days": 90, "avatars.custom_collections": True}),
    ("PROFESSIONAL", "الاحترافية", "Professional", 11.0, None, 3,
     {"max_employees": 500, "max_departments": -1, "max_floors": 10, "monitoring.app_metadata": True,
      "reports.export": True, "retention.activity_days": 365, "avatars.custom_collections": True}),
    ("ENTERPRISE", "المؤسسات", "Enterprise", None, None, 4,
     {"max_employees": -1, "max_departments": -1, "max_floors": -1, "monitoring.app_metadata": True,
      "reports.export": True, "retention.activity_days": 730, "avatars.custom_collections": True}),
]
