# Tenant Isolation

**Critical security requirement:** a user in Company A must never read or change Company B's data through any channel: API, database, WebSocket, background job, Redis, file storage, screenshot, report, export, audit log or device registration.

Isolation is enforced in **three independent layers**. Any one of them alone should block a cross-tenant read. Tests attack each layer separately.

## 1. Data rules

* Every tenant-owned table has `organization_id uuid NOT NULL REFERENCES organizations(id)`.
* Every tenant table's primary lookup index starts with `organization_id` (e.g. `(organization_id, employee_profile_id, started_at DESC)`).
* Foreign keys between tenant tables are **composite** wherever practical, `(organization_id, id)`, so a row in Org A cannot reference a row in Org B even by mistake:

```sql
ALTER TABLE desks ADD CONSTRAINT desks_org_id_uk UNIQUE (organization_id, id);
ALTER TABLE desk_assignments
  ADD CONSTRAINT fk_desk FOREIGN KEY (organization_id, desk_id) REFERENCES desks (organization_id, id);
```

The full list of tenant-owned vs global tables is in 00_CURRENT_STATE_AUDIT.md §2.

## 2. Tenant context resolution (application layer)

```
token.sub (verified JWT) ─┐
X-Organization-Id header ─┴─► SELECT m.*, o.status FROM organization_memberships m
                               JOIN organizations o ON o.id = m.organization_id
                               WHERE m.user_id = :sub AND m.organization_id = :hdr AND m.status = 'ACTIVE'
                             ─► none   → 404
                             ─► org locked → 423
                             ─► TenantContext
```

* `organization_id` in a **request body or query string is ignored**. Create endpoints set it from `ctx.org_id`. Any body field named `organization_id` is rejected by schema (`extra = "forbid"`).
* Repositories are built from the context: `EmployeeRepo(ctx)`. A repository without a context cannot be constructed in tenant code (enforced by a lint rule and a unit test that scans for raw `select()` on tenant models outside `core/repos`).

## 3. PostgreSQL Row-Level Security (database layer)

```sql
-- the app role: no BYPASSRLS, not table owner
CREATE ROLE vc_app LOGIN NOINHERIT;
ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_sessions FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON attendance_sessions
  USING      (organization_id = current_setting('app.current_org', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.current_org', true)::uuid);
```

* An Alembic helper `enable_tenant_rls(table)` is used for **every** tenant table. A CI check queries `pg_class.relrowsecurity` and fails the build if any table with an `organization_id` column lacks RLS.
* `SET LOCAL app.current_org` runs at the start of each transaction (SQLAlchemy `after_begin` event). `SET LOCAL` is transaction-scoped, so a pooled connection cannot leak the setting to the next request (PgBouncer must run in transaction mode).
* If the setting is missing, `current_setting(..., true)` returns NULL, the comparison is NULL, and **zero rows** are visible. The failure mode is closed.
* Global tables (users, plans, permissions) have no RLS. They are protected at the application layer.
* Platform operations use a separate role `vc_platform` with `BYPASSRLS`, a separate process, and every query path writes `platform_audit_logs`.

## 4. WebSocket

* `POST /api/v1/ws/ticket` (normal tenant auth) returns a random 32-byte ticket stored in Redis: `ws_ticket:{hash} → {user_id, membership_id, org_id}`, TTL 30 s, single use (`GETDEL`).
* The gateway accepts `wss://…/ws?ticket=…`, consumes the ticket, and subscribes **only** to `t:{org_id}:presence` and `t:{org_id}:announcements`.
* Before sending each event, the gateway applies the membership's visibility filter: for example, an employee only receives state and position of colleagues, never `activity.app` metadata. A department manager receives full detail only for scoped departments.
* Each socket re-validates the membership every 60 s and on `membership.changed` events. Suspension or removal closes the socket with code `4403`.
* Client-to-server messages on the socket are limited to `ping` and `subscribe_floor`. Presence changes come only from authenticated agent APIs.

## 5. Redis keys

All tenant keys use the prefix `t:{org_id}:`. A small wrapper (`TenantRedis(ctx)`) is the only way tenant code can touch Redis. It prepends the prefix and refuses raw keys.

| Key | Purpose |
|---|---|
| `t:{org}:presence:{employee_profile_id}` | hash, current state |
| `t:{org}:hb:{device_id}` | last heartbeat, TTL = expiry window |
| `t:{org}:presence` | pub/sub channel |
| `t:{org}:membership:{user_id}` | cached membership, 60 s |
| `t:{org}:ratelimit:*` | per-tenant rate limits |

## 6. Object storage (files, screenshots, exports)

* Bucket layout: `orgs/{org_id}/logos/…`, `orgs/{org_id}/screenshots/{yyyy}/{mm}/{employee_id}/…`, `orgs/{org_id}/exports/…`, `orgs/{org_id}/avatar-assets/…`.
* Buckets are private. Access is only through **signed URLs issued by the API after a permission check**, valid 5 min, with response `Content-Disposition` fixed.
* The API never accepts a storage key from the client. It derives the key from the database row (which is RLS-protected).
* Screenshots are additionally encrypted per org (SSE-KMS with an org-specific key alias where the provider supports it). Each view writes an audit row `screenshot.viewed`.

## 7. Background jobs

* Every job payload carries `organization_id`. The worker opens the DB session with `SET LOCAL app.current_org` from the payload before any query.
* Jobs that span tenants (retention sweeps, renewals, usage metrics) run under `vc_platform`, iterate org by org, and record each org processed.
* Exports are written to `orgs/{org_id}/exports/` and delivered by signed URL to the requesting membership only.

## 8. Desktop devices

* A device enrols with a single-use enrollment token created by the logged-in employee (`POST /api/v1/me/devices/enrollment-tokens`, TTL 10 min). The token is bound to `(org_id, membership_id)`.
* During enrolment the agent generates an Ed25519 key pair and stores the private key in the OS keystore (Windows DPAPI/Credential Manager). The server stores the public key in `devices(organization_id, membership_id, public_key, status)`.
* Every agent request is signed: `X-Device-Id`, `X-Timestamp`, `X-Nonce`, `X-Signature = Ed25519(method|path|timestamp|nonce|sha256(body))`. The server rejects a timestamp skew above 120 s and nonce reuse (Redis, 5 min).
* The server derives org and employee **from the device row**, never from the event body. An event for an employee who is not bound to that device is rejected and audited (`device.mismatch`).
* Revoking a device or removing a membership makes all later signed requests fail with `401`.

## 9. Required test suite (CI-blocking)

Multi-tenancy is **not complete** until all of these pass. Fixture: two orgs, A and B, each with an owner, an HR manager, a department manager (Marketing), an employee in Marketing, an employee in Engineering, one device each, attendance, a screenshot, an export and an office layout.

| # | Test | Expected |
|---|---|---|
| T1 | A's owner calls every `GET /api/v1/...` route with a B resource id (generated from the OpenAPI spec) | 404 on all; no B data in any body |
| T2 | A's owner sends `X-Organization-Id: B` | 404 |
| T3 | Body or query contains `organization_id=B` on create/update | 422; row not created in B |
| T4 | Raw SQL as `vc_app` with `app.current_org = A`: `SELECT count(*) FROM <each tenant table> WHERE organization_id = B` | 0 for every table (looped over the information schema) |
| T5 | Raw SQL as `vc_app` without `app.current_org` | 0 rows on every tenant table |
| T6 | `INSERT` into a tenant table with `organization_id = B` while the context is A | RLS violation |
| T7 | An A employee calls owner, HR and admin routes | 403 |
| T8 | A's Marketing manager reads an Engineering employee, attendance record or export | 404 |
| T9 | Invitation token accepted twice, accepted after expiry, accepted after revocation | 2nd → 410, expired → 410, revoked → 410 |
| T10 | A is `SUSPENDED`: an employee calls the workspace, the WS connects, the agent posts a heartbeat | 423, WS close 4423, agent 423 |
| T11 | Seat limit = N: invite or accept member N+1 (also two concurrent accepts) | 402 `SEAT_LIMIT_REACHED`; exactly N seats after the race |
| T12 | WS: an A socket never receives any B event across 1,000 random events | 0 leaks |
| T13 | WS: a ticket is reused, or used after 30 s | rejected |
| T14 | A device signed with A's key sends an event naming a B employee or another A employee | 403, audited |
| T15 | A signed URL for A's screenshot is requested by a B member through the API | 404; storage keys never accepted from the client |
| T16 | Redis: a static scan of the code shows no Redis call outside `TenantRedis` in tenant code | pass |
| T17 | Export job for A contains only A rows (row-level check) | pass |
| T18 | A's audit log API never returns B entries; the platform audit records a support session | pass |
| T19 | A user with memberships in A and B switches org: cached data and WS subscription switch fully | pass |
| T20 | Avatar: A cannot read, modify or reference B's custom avatar assets or appearances | 404 |
