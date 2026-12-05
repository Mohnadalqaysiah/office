# RBAC and Permissions

Roles are **scoped to an organization membership**. Permissions are checked **only on the backend**. The front end receives the caller's effective permission list (`GET /api/v1/me/context`) purely to hide UI it cannot use.

## 1. Model

```sql
permissions (key text pk, description text, scope text not null)   -- scope: ORG | DEPARTMENT | SELF
roles (id uuid pk, organization_id uuid null,   -- null = system role template
       key text, name_ar text, name_en text, is_system bool, created_at,
       unique (organization_id, key))
role_permissions (role_id fk, permission_key fk, pk(role_id, permission_key))
```

* **System roles** (`organization_id IS NULL`) are seeded by migration and cannot be edited by tenants.
* **Custom roles** (`organization_id = X`, BUSINESS plan and above) can only combine permissions that the creating member holds themselves (no privilege escalation).
* `PLATFORM_SUPER_ADMIN` is **not** a tenant role. It lives in `platform_staff` and only works on `/platform/v1/*`.

## 2. Permission catalogue

| Key | Scope | Meaning |
|---|---|---|
| `organization.view` | ORG | View company profile and settings |
| `organization.manage` | ORG | Edit profile, logo, timezone, country, working days |
| `organization.transfer_ownership` | ORG | Owner only |
| `organization.close` | ORG | Start the export, closure and deletion flow (owner only) |
| `employees.view` | DEPARTMENT | List and view employee profiles |
| `employees.invite` | DEPARTMENT | Send, resend and revoke invitations; CSV import |
| `employees.manage` | DEPARTMENT | Edit profiles, suspend or remove members, assign desk and schedule |
| `roles.assign` | ORG | Change members' roles (cannot grant above own level) |
| `roles.manage` | ORG | Create and edit custom roles |
| `departments.manage` | ORG | Create, rename and delete departments; assign department managers |
| `attendance.view` | DEPARTMENT | View attendance, sessions and breaks of others |
| `attendance.manage` | DEPARTMENT | Correct sessions (with mandatory reason, audited) |
| `attendance.export` | DEPARTMENT | Export attendance (CSV/XLSX/PDF) |
| `activity.view` | DEPARTMENT | View permitted activity metadata (apps or idle) of others |
| `screenshots.view` | DEPARTMENT | View screenshots (only if policy and plan allow) |
| `monitoring.configure` | ORG | Create and edit monitoring policies |
| `schedules.manage` | ORG | Work schedules and attendance rules |
| `office.view` | ORG | Enter the 3D office (all members) |
| `office.manage` | ORG | Edit layout, floors, rooms, furniture; assign desks |
| `avatars.policy.manage` | ORG | Company avatar policy, uniforms, branded clothing |
| `avatars.reset` | DEPARTMENT | Reset an employee's appearance |
| `announcements.publish` | ORG | Post company announcements |
| `reports.view` | DEPARTMENT | Analytics and reports |
| `audit.view` | ORG | Read the organization's audit log |
| `billing.manage` | ORG | Change plan, payment method, cancel |
| `subscription.view` | ORG | See plan, seats and limits |
| `devices.manage` | DEPARTMENT | View and revoke employees' devices |
| `self.attendance` | SELF | Clock in/out, own sessions |
| `self.activity` | SELF | View own collected data (transparency requirement) |
| `self.avatar` | SELF | Edit own avatar within the company policy |
| `self.devices` | SELF | Enrol and revoke own devices |

## 3. Default role matrix

✓ = granted. **D** = granted, limited to the member's `membership_department_scopes`.

| Permission | OWNER | ADMIN | HR_MANAGER | DEPT_MANAGER | EMPLOYEE |
|---|:-:|:-:|:-:|:-:|:-:|
| organization.view | ✓ | ✓ | ✓ | ✓ | ✓ |
| organization.manage | ✓ | ✓ | | | |
| organization.transfer_ownership, organization.close | ✓ | | | | |
| employees.view | ✓ | ✓ | ✓ | D | |
| employees.invite | ✓ | ✓ | ✓ | D | |
| employees.manage | ✓ | ✓ | ✓ | D | |
| roles.assign | ✓ | ✓ | ✓¹ | | |
| roles.manage | ✓ | ✓ | | | |
| departments.manage | ✓ | ✓ | ✓ | | |
| attendance.view / export | ✓ | ✓ | ✓ | D | |
| attendance.manage | ✓ | ✓ | ✓ | D | |
| activity.view | ✓ | ✓ | ✓ | D | |
| screenshots.view | ✓ | | ✓² | | |
| monitoring.configure | ✓ | ✓ | ✓ | | |
| schedules.manage | ✓ | ✓ | ✓ | | |
| office.view | ✓ | ✓ | ✓ | ✓ | ✓ |
| office.manage | ✓ | ✓ | | | |
| avatars.policy.manage | ✓ | ✓ | ✓ | | |
| avatars.reset | ✓ | ✓ | ✓ | D | |
| announcements.publish | ✓ | ✓ | ✓ | | |
| reports.view | ✓ | ✓ | ✓ | D | |
| audit.view | ✓ | ✓ | | | |
| billing.manage | ✓ | | | | |
| subscription.view | ✓ | ✓ | ✓ | | |
| devices.manage | ✓ | ✓ | ✓ | D | |
| self.* | ✓ | ✓ | ✓ | ✓ | ✓ |

¹ HR can assign `EMPLOYEE` and `DEPARTMENT_MANAGER` only.
² Configurable off per organization.

`COMPANY_ADMIN` is the role an owner gives to a trusted operator. It can be narrowed by cloning it into a custom role.

## 4. Enforcement in code

```python
# services/core/rbac.py
def require(perm: str, *, department_from: Callable[[Request], UUID | None] | None = None):
    async def dep(ctx: TenantContext = Depends(tenant_context), request: Request = None):
        if perm not in ctx.permissions:
            audit_denied(ctx, perm); raise HTTPException(403)
        if PERMISSIONS[perm].scope == "DEPARTMENT" and not ctx.has_org_wide(perm):
            dept = department_from(request) if department_from else None
            if dept is not None and dept not in ctx.department_scope:
                raise HTTPException(404)   # do not reveal existence
        return ctx
    return Depends(dep)
```

* List endpoints with DEPARTMENT scope apply `WHERE department_id = ANY(:scope)` inside the repository, never in the client.
* Object endpoints (`GET /employees/{id}`) load the object, then check its department against scope. Out of scope returns `404`.
* Role changes, permission denials on sensitive routes and all `*.manage` actions write `audit_logs`.
* "Has org-wide" means the permission comes from a role without department limitation (OWNER, ADMIN or HR).

## 5. Rules that tests must prove

1. An `EMPLOYEE` gets `403` on every route needing anything other than `self.*` or `organization.view`/`office.view`.
2. A `DEPARTMENT_MANAGER` of Marketing gets `404` for an Engineering employee, an attendance record or an export.
3. Nobody can grant a role containing a permission they do not hold.
4. The last owner cannot be demoted or removed.
5. A role or scope change takes effect on the very next request (membership cache bust).
