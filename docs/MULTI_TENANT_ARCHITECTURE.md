# Multi-Tenant Architecture

Virtual Company is a B2B multi-tenant SaaS product. One platform, one codebase, one database cluster. Many independent organizations ("tenants"), each with its own workspace, people, office, data, policies and subscription.

Related: IDENTITY_AND_MEMBERSHIP.md, TENANT_ISOLATION.md, RBAC_PERMISSIONS.md, SUBSCRIPTION_ARCHITECTURE.md.

## 1. Tenancy model

**Shared database, shared schema, row-level tenancy.** Every tenant-owned row carries `organization_id`. Isolation is enforced in three independent layers (defence in depth):

1. **Application layer:** a `TenantContext` is resolved for every request from the verified membership. Repositories refuse to run without it.
2. **Database layer:** PostgreSQL Row-Level Security on every tenant table, keyed on a per-transaction setting `app.current_org`.
3. **Edge and infrastructure layer:** Redis keys, WebSocket channels, object-storage prefixes, job payloads and log fields all carry the org id. The read paths check it.

Why not schema-per-tenant or database-per-tenant? Thousands of small companies are the target market. A shared schema keeps migrations and connection pooling simple. RLS gives a database-level guarantee close to separate schemas. An ENTERPRISE plan can later get a dedicated database through the same `TenantContext` abstraction (connection routing by org), with no application change.

## 2. Two administrative planes

| | Platform plane | Tenant plane |
|---|---|---|
| Who | Platform staff (`PlatformStaff` table) | Members of an organization |
| Front end | `admin.<domain>` (separate app and bundle) | `app.<domain>` |
| API prefix | `/platform/v1/*` | `/api/v1/*` |
| Auth | Separate login, mandatory MFA, IP allow-list optional, short sessions (30 min idle) | Normal auth |
| DB role | `vc_platform` (`BYPASSRLS`), used only by the platform API process | `vc_app` (RLS enforced, no `BYPASSRLS`) |
| Audit | Every request is written to `platform_audit_logs`, including reads of tenant data | Tenant `audit_logs` |

A platform staff member **never** gets an `OrganizationMembership` to "look inside" a tenant. Support access is a time-boxed, reason-required, audited `SupportSession` (ORGANIZATION_MANAGEMENT.md §7).

## 3. Runtime components

```
                 ┌──────────────┐     ┌──────────────┐
 Browser (app) ──►  Nginx/edge  ├─────►  api (FastAPI)├──► PostgreSQL 16 (RLS)
 Browser (admin)─►  TLS, WAF    │     │  /api/v1      │──► Redis 7 (cache, pub/sub, rate limits)
 Desktop agent ──►              │     ├──────────────┤──► Object storage (S3/MinIO)
                 │              ├─────► platform-api  │
                 │              │     │  /platform/v1 │
                 │              ├─────► ws-gateway    │◄── Redis pub/sub  t:{org}:presence
                 └──────────────┘     ├──────────────┤
                                      │ presence-svc  │  validates agent events, heartbeat expiry
                                      │ worker (RQ/   │  provisioning, invitations email, exports,
                                      │  Celery)      │  retention, subscription renewals
                                      └──────────────┘
```

* `api` and `platform-api` share code but run as different processes with different DB credentials.
* `presence-svc` owns the state machine that today lives in the simulator's `serverReceive()`.
* `ws-gateway` is a thin FastAPI WebSocket service that only subscribes to the authenticated tenant's channels.

## 4. Request lifecycle (tenant plane)

1. The edge terminates TLS and sets `X-Request-Id`.
2. `AuthMiddleware` verifies the access token (JWT, 15 min, `sub = user_id`, no org claims that matter for authorization).
3. `TenantMiddleware` reads the requested org from the `X-Organization-Id` header (or the `/orgs/{slug}` path for share links) and loads the **active membership** for (user, org). Results are cached in Redis for 60 s and busted on membership change. No membership → `404` (do not reveal that the org exists).
4. It checks organization status: `SUSPENDED`, `DEACTIVATED` or `DELETION_PENDING` → `423 Locked`, except owner-only routes for billing and data export (ORGANIZATION_MANAGEMENT.md §3).
5. It builds `TenantContext(org_id, membership_id, user_id, role_keys, permissions, department_scope, plan_entitlements)`.
6. The DB session opens a transaction and runs `SET LOCAL app.current_org = :org_id` and `SET LOCAL app.current_membership = :membership_id`.
7. The route dependency `require("attendance.view")` checks the permission. Department-scoped permissions also filter by `department_scope`.
8. The handler runs. Repositories also add `organization_id = ctx.org_id` explicitly (belt and braces with RLS).
9. Mutations write `audit_logs` rows in the same transaction.

## 5. Tenant-aware 3D office

* The same Babylon.js engine renders any tenant. It never contains office geometry. It receives a **scene document**: `GET /api/v1/office/scene?floor_id=…` returns the layout, desks, rooms, the employees visible to the caller, their avatar appearance references, and their current semantic presence state.
* Shared, immutable assets (furniture GLBs, base avatars, platform clothing) are served from the CDN under `assets/global/...`. Tenant uploads (logos, branded clothing) live under `assets/orgs/{org_id}/...` and are only served through signed URLs.
* Live updates come from `wss://…/ws?ticket=…`. The ticket is single-use, 30 s, and bound to (user, membership, org). The gateway subscribes the socket **only** to `t:{org_id}:presence`, then filters each message by the caller's visibility rules before sending it.

## 6. Code layout (monorepo)

```
apps/
  web/                React + Vite + TS (tenant app: office, dashboard, employee portal, avatar studio)
  admin/              React platform admin portal (separate build, separate domain)
  desktop-agent/      Tauri + Rust
services/
  api/                FastAPI tenant API          (app/, alembic/, tests/)
  platform_api/       FastAPI platform API        (imports services/core)
  presence/           presence state machine + heartbeat sweeper
  ws_gateway/
  worker/
  core/               shared: models, tenant context, RBAC, entitlements, audit
packages/
  office-engine/      Babylon office builder (ported from sim/index.html), nav grid, cameras
  avatar-engine/      skeleton, pose layer, clothing assembly, LOD
  shared-types/       OpenAPI-generated TS types, event schemas
assets/               source .blend files are NOT here (see AVATAR_ASSET_PIPELINE.md); only manifests
demo/                 the current simulator, preserved, ?demo=1
```

## 7. Migration from the current prototype

Nothing in production needs migrating. The prototype becomes:

* `packages/office-engine`: builders, nav grid, cameras and picking, split into modules and driven by `OfficeLayout` JSON. The current hard-coded office is exported as the seed template `default_open_plan_v1`.
* `packages/avatar-engine`: `buildRig`, `applyPose`, `POSES` and `blendPose`.
* `services/presence`: `RULES`, `serverReceive`, `serverSweep`, `HB_EXPIRY`.
* `demo/`: the whole current file, unchanged, for sales demos.

The detailed step order is in 00_CURRENT_STATE_AUDIT.md §3.

## 8. Non-functional targets (to be confirmed by benchmark, not assumed)

| Concern | Initial target | How it is verified |
|---|---|---|
| Tenant API p95 | < 200 ms | k6 load test, 500 orgs × 50 users |
| WS fan-out | < 1 s event → avatar | Synthetic agent harness |
| 3D office | 30 fps on a mid-range phone with N avatars | Benchmark N = 20, 50, 100, 200 (report the real number) |
| Isolation | 0 cross-tenant reads | TENANT_ISOLATION.md test suite in CI, required to merge |
