# Organization Management

Covers the organization lifecycle, company administration, the office structure each tenant owns, platform administration of organizations, support access, and audit and usage tracking.

## 1. Lifecycle states

| State | Meaning | Tenant access |
|---|---|---|
| `PENDING` | Registration received, owner email not yet verified | Owner sees "verify your email" only |
| `PROVISIONING` | Provisioning saga running (COMPANY_ONBOARDING.md) | Owner sees progress / retry |
| `ACTIVE` | Normal | Full |
| `SUSPENDED` | By the platform (abuse or non-payment after grace) or on the owner's request | Owner: billing, data export, support only. Everyone else: 423. Agents: 423 (they buffer locally and stop the session). |
| `DEACTIVATED` | Closed by the owner or the platform. Data retained for the retention window. | Owner: data export and reactivation request only |
| `DELETION_PENDING` | Deletion authorised; 30-day cool-off | Owner can cancel within the cool-off; otherwise no access |
| (deleted) | Hard-deleted by the purge job; an anonymised tombstone row is kept for billing and legal records | none |

```
PENDING ─verify─► PROVISIONING ─ok─► ACTIVE ◄──reactivate── SUSPENDED
    │                 │  └─fail─► PROVISIONING (retry)        ▲   │
    └─expire 7d─► (purged)                       ACTIVE ─suspend┘   │
ACTIVE/SUSPENDED ─close─► DEACTIVATED ─reactivate─► ACTIVE
DEACTIVATED ─delete (owner + re-auth + typed confirmation, or platform with reason)─► DELETION_PENDING ─30d─► purged
```

Every transition goes through `OrganizationLifecycleService.transition(org, to, actor, reason)`. It validates the edge, writes `organizations.status`, writes `audit_logs` (tenant) and `platform_audit_logs` (if the actor is platform staff), busts the membership caches, and publishes `org.status_changed`. The WS gateway closes that org's sockets on any status that blocks access.

## 2. Company administration (owner and authorised admins)

| Capability | Endpoint group | Permission |
|---|---|---|
| Profile: name, logo, country, timezone, industry, working days | `/organization` | organization.manage |
| Departments | `/departments` | departments.manage |
| Department managers | `/departments/{id}/managers` | departments.manage |
| Floors, rooms, layout, furniture | `/office/*` | office.manage |
| Employees: add, invite, CSV import, assign department, role, desk, schedule | `/employees`, `/invitations` | employees.* , roles.assign |
| Work schedules and attendance rules | `/schedules`, `/attendance-rules` | schedules.manage |
| Monitoring policies | `/monitoring-policies` | monitoring.configure |
| Avatar policy and uniforms | `/avatar-policy`, `/clothing-collections` | avatars.policy.manage |
| Reports | `/reports` | reports.view |
| Subscription | `/subscription` | subscription.view / billing.manage |
| Data export, closure | `/organization/export`, `/organization/close` | organization.close |

## 3. Suspension behaviour

* All memberships remain, and all data is retained.
* Owner-only allow-list while suspended: `GET /me/*`, `/subscription/*`, `/organization/export*`, `/support/*`.
* Desktop agents receive `423 ORG_SUSPENDED`. They show "Company workspace suspended", stop sending activity and keep only clock-out events locally. Buffered events are dropped after 72 h if the org stays suspended.
* Reactivation restores everything with no data change.

## 4. Data export and controlled deletion

* `POST /organization/export` (owner) runs a job that produces a ZIP with JSON and CSV per entity (employees, attendance, breaks, activity per retention, layouts, audit log) plus a manifest and SHA-256 checksums. It is stored under `orgs/{id}/exports/` and delivered by a 24 h signed link. The export is audited.
* Deletion requires: owner role, password re-entry and MFA if enabled, typing the company name, and an export offered first. It enters `DELETION_PENDING` (30 days). The purge job then deletes tenant rows table by table (RLS context = org), deletes the storage prefix, revokes devices, removes memberships (users with no other memberships keep their account but are told), and keeps an anonymised tombstone plus billing records as legally required.

## 5. Office structure (tenant-owned)

```sql
buildings (id, organization_id, name)
floors (id, organization_id, building_id, name, level int, layout_id)
office_layouts (id, organization_id, floor_id, current_version_id)
office_layout_versions (id, organization_id, layout_id, version int,
   document jsonb not null,     -- the scene description, validated by JSON Schema
   created_by_membership_id, created_at, published bool)
rooms (id, organization_id, floor_id, kind, name, layout_ref text)  -- kind: OPEN_AREA|MEETING|BREAK|RECEPTION|LOUNGE|OFFICE
desks (id, organization_id, floor_id, room_id, code, layout_ref text, department_id null)
workstations (id, organization_id, desk_id, kind, name)
desk_assignments (id, organization_id, desk_id, employee_profile_id, valid_from, valid_to)
```

**Layout document** (versioned JSON). The engine interprets it, and nothing about geometry lives in the employee data model:

```json
{
  "schema": "vc.office-layout/1",
  "template": "default_open_plan_v1",
  "units": "m",
  "shell": { "width": 44, "depth": 28, "height": 3.2,
             "walls": [{ "from": [-22,-14], "to": [-1.5,-14], "material": "wall" }],
             "curtainWalls": [{ "from": [-22,14], "to": [22,14], "mullionEvery": 2 }],
             "doors": [{ "id": "main", "at": [0,-14], "width": 2.8, "kind": "sliding_glass" }] },
  "floors": [{ "rect": [-8,-8,8,6.6], "material": "carpet" }],
  "rooms": [{ "id": "meet-a", "kind": "MEETING", "rect": [9.2,4.2,22,14], "glass": true,
              "doors": [{ "wall": "south", "from": 9.2, "to": 11.0 }] }],
  "items": [
    { "id": "ENG-A1", "asset": "furniture/desk_bench_140", "pos": [-3.1,-3.8], "rot": 0, "desk": true },
    { "id": "plant-07", "asset": "decor/plant_large", "pos": [-5.2,-3.4] }
  ],
  "spots": { "break": [{ "pos": [-20.65,7.6], "rot": -90, "pose": "coffee" }],
             "meeting": [{ "pos": [13.5,7.95], "rot": 0, "pose": "sitTalk", "room": "meet-a" }],
             "away": [], "entrance": { "outside": [0,-19.5], "door": "main" } }
}
```

* `desks.layout_ref` links a DB desk to an item `id` in the document, so desk assignment survives layout edits. Removing a desk item that has an assignment is blocked unless it is reassigned.
* Plan entitlements limit floors and departments (SUBSCRIPTION_ARCHITECTURE.md).
* Office edits are audited, with old and new version ids.

## 6. Platform administration (separate portal)

| Function | Notes |
|---|---|
| Organizations list | search, filter by status, plan, country, created date, seats used |
| Org detail | profile, status history, subscription, usage counters, member **counts** (no employee activity) |
| Create org | for sales-assisted onboarding: runs the same provisioning saga; owner invitation emailed |
| Activate / suspend / reactivate / deactivate | reason required; tenant owner is notified by email |
| Plans | create and edit plans and entitlements (no code change) |
| Subscriptions | extend trial, apply credit, change status, set custom entitlements (ENTERPRISE) |
| Usage | registered and active orgs, total employees, active devices, DAU, plan distribution, storage |
| Infrastructure health | API and WS error rates, queue depth, DB replication lag, Redis memory (from Prometheus) |
| Support | tickets, support sessions (§7) |
| Platform config | feature flags, email templates, global avatar collections |
| Platform audit log | every platform action, read-only and searchable |

## 7. Support access

Platform staff cannot browse tenant data freely. A **support session** is required:

1. Staff open a session on org X with a reason and a ticket reference. Duration ≤ 60 min, scope `READ_ONLY` by default.
2. Optional (setting per org): the owner must approve in-app.
3. During the session, the platform API uses `vc_platform` but filters to org X. Every query is logged to `platform_audit_logs` and mirrored into X's own `audit_logs` (visible to the owner as "Platform support accessed …").
4. Screenshot viewing is never allowed in support sessions.

## 8. Audit and usage tracking

```sql
audit_logs (id uuid, organization_id not null, occurred_at, actor_membership_id null,
  actor_kind text,   -- MEMBER | DEVICE | SYSTEM | PLATFORM_SUPPORT
  action text, target_type text, target_id uuid, before jsonb, after jsonb,
  ip inet, user_agent text, request_id text)
-- append-only: vc_app has INSERT/SELECT only; partitioned monthly; retention per plan (min 1 year)
platform_audit_logs (… same shape, staff_user_id, organization_id null)
usage_counters (organization_id, day date, active_members int, active_devices int,
  events int, storage_bytes bigint, pk(organization_id, day))
```

**Audited actions (minimum):** `invitation.created|resent|revoked|accepted`, `membership.added|suspended|removed`, `role.changed`, `department.scope_changed`, `employee.created|updated|removed`, `monitoring_policy.created|updated`, `policy.acknowledged`, `attendance.corrected`, `schedule.changed`, `subscription.changed`, `export.requested|downloaded`, `office.layout_published`, `desk.assigned`, `avatar.policy_changed`, `avatar.reset`, `device.enrolled|revoked|mismatch`, `screenshot.viewed`, `org.status_changed`, `support_session.started|ended`.

**Platform usage metrics** are aggregated nightly from `usage_counters` and live Redis presence: registered companies, active companies (≥1 clock-in in 7 days), total employees (seats), active desktop devices (heartbeat in 24 h), daily active users, subscription distribution, and storage consumption. These metrics are counts only, with no employee-level activity.
