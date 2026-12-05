# API Specification

REST + JSON, FastAPI, OpenAPI 3.1 generated at `/api/v1/openapi.json`. TypeScript types are generated into `packages/shared-types`.

## 0. Conventions

| Item | Rule |
|---|---|
| Base | `/api/v1` (tenant plane), `/platform/v1` (platform plane), `/agent/v1` (desktop agent) |
| Auth | `Authorization: Bearer <access JWT>` (browser), Ed25519 signed headers (agent) |
| Tenant | `X-Organization-Id: <uuid>` on every `/api/v1` route except those marked **public** or **identity** |
| Never accepted | `organization_id` in bodies or queries (422) |
| Errors | `{ "error": { "code": "SEAT_LIMIT_REACHED", "message": "…", "details": {…} }, "request_id": "…" }` |
| Status codes | 401 unauthenticated · 403 lacks permission · 404 not found **or not visible** · 402 plan limit · 409 conflict · 410 gone (invitation) · 422 validation · 423 org locked · 429 rate limited |
| Pagination | cursor: `?limit=50&cursor=…` → `{ items, next_cursor }` |
| Time | server UTC ISO-8601 in responses; display converted to the org timezone client-side |
| Idempotency | `Idempotency-Key` header supported on POSTs that create things (registration, invitations, exports) |

The **Perm** column lists the permission required (RBAC_PERMISSIONS.md). **D** = department-scoped.

## 1. Public and identity

| Method | Path | Perm | Notes |
|---|---|---|---|
| POST | `/auth/register-organization` | public | COMPANY_ONBOARDING.md §1 |
| POST | `/auth/verify-email` | public | token |
| POST | `/auth/login` | public | → access token plus refresh cookie; `mfa_required` flow |
| POST | `/auth/mfa/verify` | public (challenge) | |
| POST | `/auth/refresh` | cookie | rotates the refresh token |
| POST | `/auth/logout` | identity | revokes the session |
| POST | `/auth/password/forgot` · `/auth/password/reset` | public | |
| GET | `/plans/public` | public | plans plus prices for the pricing page |
| POST | `/invitations/preview` | public | `{token}` → org name, logo, role, masked email |
| POST | `/invitations/accept` | identity | `{token}` (INVITATION_WORKFLOW.md §4) |
| GET | `/me` · PATCH `/me` | identity | profile, locale, name display |
| GET | `/me/organizations` | identity | memberships for the selector |
| POST | `/organizations` | identity | an existing user creates another company |

## 2. Context

| Method | Path | Perm | Notes |
|---|---|---|---|
| GET | `/me/context` | member | role, permissions, department scope, entitlements, org status, settings |
| POST | `/ws/ticket` | member | `{ticket, expires_in: 30}` |

## 3. Organization, onboarding and subscription

| Method | Path | Perm |
|---|---|---|
| GET / PATCH | `/organization` | organization.view / organization.manage |
| POST | `/organization/logo` (multipart) | organization.manage |
| GET / PATCH | `/organization/settings` | organization.view / organization.manage |
| GET / PATCH | `/onboarding` · POST `/onboarding/retry` | owner |
| POST | `/organization/transfer-ownership` | organization.transfer_ownership |
| POST | `/organization/export` · GET `/organization/exports/{id}` | organization.close |
| POST | `/organization/close` · POST `/organization/delete` · POST `/organization/delete/cancel` | organization.close |
| GET | `/subscription` | subscription.view |
| POST | `/subscription/change-plan` · `/subscription/cancel` · `/subscription/resume` | billing.manage |
| GET | `/subscription/usage` | subscription.view |

## 4. People

| Method | Path | Perm |
|---|---|---|
| GET | `/employees?department_id&status&q` | employees.view D |
| GET / PATCH | `/employees/{employee_id}` | employees.view D / employees.manage D |
| POST | `/employees/{id}/suspend` · `/reactivate` · `/remove` | employees.manage D |
| PUT | `/employees/{id}/role` | roles.assign |
| PUT | `/employees/{id}/desk` · `/schedule` · `/monitoring-policy` | employees.manage D |
| GET / POST | `/invitations` | employees.invite D |
| POST | `/invitations/bulk` | employees.invite D |
| POST | `/invitations/import` → POST `/invitations/import/{batch_id}/commit` | employees.invite D |
| POST | `/invitations/{id}/resend` · `/revoke` | employees.invite D |
| GET / POST | `/departments` · PATCH/DELETE `/departments/{id}` | organization.view / departments.manage |
| PUT | `/departments/{id}/managers` | departments.manage |
| GET / POST | `/roles` · PATCH `/roles/{id}` | roles.manage |
| GET | `/directory` | member (visibility rules) |

## 5. Office

| Method | Path | Perm | Notes |
|---|---|---|---|
| GET | `/office/scene?floor_id=` | office.view | layout document, desks, rooms, visible employees with avatar refs and current presence. **The single payload the 3D engine boots from.** |
| GET | `/office/floors` | office.view | |
| GET | `/office/layouts/{id}/versions` | office.manage | |
| POST | `/office/layouts/{id}/versions` | office.manage | save a draft (JSON Schema validated) |
| POST | `/office/layouts/{id}/versions/{v}/publish` | office.manage | entitlement `max_floors` |
| GET | `/office/templates` | office.manage | |

`/office/scene` response (abridged):

```json
{
  "floor": { "id": "…", "name": "Level 1" },
  "layout": { "version": 7, "document": { "schema": "vc.office-layout/1" } },
  "desks": [{ "id": "…", "ref": "ENG-A1", "employee_id": "…" }],
  "employees": [{
    "id": "…", "display_name": { "ar": "خالد منصور", "en": "Khaled Mansour" },
    "job_title": { "ar": "قائد فريق تقني", "en": "Tech Lead" },
    "department": { "id": "…", "name": "Engineering", "color": "#2ec4a6" },
    "desk_ref": "ENG-A1",
    "avatar": { "appearance_id": "…", "manifest_url": "https://cdn/…/appearance/…json", "rev": 12 },
    "presence": { "state": "WORKING", "since": "2026-12-05T06:12:00Z" }
  }],
  "visibility": "all"
}
```

## 6. Attendance, activity, monitoring

| Method | Path | Perm |
|---|---|---|
| GET | `/attendance/sessions?employee_id&from&to` | attendance.view D |
| PATCH | `/attendance/sessions/{id}` (correction, reason required) | attendance.manage D |
| GET | `/attendance/summary?department_id&from&to` | attendance.view D |
| POST | `/attendance/exports` | attendance.export D (entitlement) |
| GET | `/activity?employee_id&from&to` | activity.view D (policy and plan) |
| GET | `/screenshots?employee_id&from&to` · GET `/screenshots/{id}/url` | screenshots.view D (plan, policy; each view audited) |
| GET / POST / PATCH | `/monitoring-policies` | monitoring.configure |
| GET / POST / PATCH | `/schedules` · `/attendance-rules` | schedules.manage |
| GET | `/reports/*` | reports.view D |
| GET | `/audit-logs?action&actor&from&to` | audit.view |
| GET / POST | `/announcements` | member / announcements.publish |
| GET | `/devices?employee_id` · POST `/devices/{id}/revoke` | devices.manage D |

## 7. Self-service (`/me/*`)

| Method | Path | Perm |
|---|---|---|
| GET | `/me/attendance/today` · `/me/attendance?from&to` | self.attendance |
| POST | `/me/attendance/clock-in` · `/clock-out` · `/break/start` · `/break/end` | self.attendance (web clock-in if allowed) |
| POST | `/me/attendance/corrections` | self.attendance |
| GET | `/me/activity` · `/me/monitoring-policy` | self.activity |
| POST | `/me/monitoring-policy/acknowledge` | self.activity |
| GET | `/me/desk` | member |
| GET / PUT | `/me/avatar` | self.avatar (within the company policy) |
| GET | `/me/devices` · POST `/me/devices/enrollment-tokens` · POST `/me/devices/{id}/revoke` | self.devices |
| GET | `/me/agent/download` | self.devices |

## 8. Avatars

| Method | Path | Perm |
|---|---|---|
| GET | `/avatar-catalog?gender=` | member — assets allowed by the company policy |
| GET | `/avatar-presets` | member |
| GET / PUT | `/me/avatar` | self.avatar |
| GET / PUT | `/employees/{id}/avatar` · POST `/employees/{id}/avatar/reset` | avatars.reset D |
| GET / PUT | `/avatar-policy` | avatars.policy.manage |
| GET / POST / PATCH | `/clothing-collections` (company uniforms) | avatars.policy.manage (entitlement) |
| POST | `/avatar-assets/uploads` → PUT to a signed URL → POST `/avatar-assets/{id}/submit` | avatars.policy.manage |

## 9. Desktop agent (`/agent/v1`, signed)

| Method | Path | Notes |
|---|---|---|
| POST | `/enroll` | `{enrollment_code, public_key, device_name, os, agent_version}` → `{device_id, policy}` |
| GET | `/policy` | the effective monitoring policy plus schedule (ETag) |
| POST | `/events` | batch ≤ 500 events: `[{client_event_id, type, client_ts, meta}]`; server validates and stamps `server_ts`; idempotent by `client_event_id` (offline replay safe) |
| POST | `/heartbeat` | `{state_hint, input_active, app?}` (app only if the policy allows) |
| POST | `/screenshots` | only if plan and policy allow; content-type image/webp ≤ 1 MB |

Event types and payloads match the master spec (`employee.clocked_in`, …, `employee.meeting_ended`). The server ignores any `organization_id`, `employee_id` or `server_ts` sent by the agent and derives them from the device row.

## 10. WebSocket (`wss://…/ws?ticket=`)

Server → client messages:

```json
{ "type": "presence.changed", "employee_id": "…", "state": "ON_BREAK", "since": "…", "seq": 18233 }
{ "type": "membership.added", "employee": { /* same shape as /office/scene */ } }
{ "type": "avatar.updated", "employee_id": "…", "rev": 13 }
{ "type": "office.layout_published", "floor_id": "…", "version": 8 }
{ "type": "announcement.created", "id": "…" }
```

The client replies with `{type:"ping"}` every 25 s and `{type:"subscribe_floor", floor_id}`. On reconnect the client calls `/office/scene` again (`seq` gaps trigger a resync).

## 11. Platform plane (`/platform/v1`, staff only, MFA, all audited)

| Method | Path |
|---|---|
| GET | `/organizations?status&plan&q` · GET `/organizations/{id}` |
| POST | `/organizations` (assisted creation) |
| POST | `/organizations/{id}/activate` · `/suspend` · `/reactivate` · `/deactivate` (reason required) |
| GET / POST / PATCH | `/plans` · `/plans/{id}/entitlements` · `/plans/{id}/prices` |
| GET / PATCH | `/organizations/{id}/subscription` (extend trial, overrides, status) |
| GET | `/metrics/usage` · `/metrics/health` |
| GET / POST | `/support/tickets` · POST `/support/sessions` · POST `/support/sessions/{id}/end` |
| GET / PATCH | `/settings` · `/feature-flags` |
| GET / POST | `/avatar-collections` (global clothing) · `/avatar-assets/review-queue` |
| GET | `/audit-logs` |
