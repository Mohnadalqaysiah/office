# Current State Audit — Virtual Company

Date: 2026-12-05
Scope: everything that exists today, measured against the original master specification, the multi-tenant SaaS update, and the Avatar Creator update.

## 1. What exists

The project today is **one front-end prototype**, published as a hosted page:

```
sim/
  index.html                      ~1,000 lines: UI + 3D scene + simulated backend, all inline
  lib/babylon.js                  Babylon.js 9.38.1 (UMD), loaded from jsDelivr with this local fallback
  lib/babylon.glTFFileLoader.js   glTF loader
  models/readyplayer.me.gltf.json male placeholder (Ready Player Me sample avatar)
  models/Michelle.gltf.json       female placeholder (stylised Mixamo character)
  models/Xbot.gltf.json           neutral mannequin (Mixamo X Bot)
```

There is **no repository with a backend, no database, no authentication, no desktop agent, and no existing documentation** (the Phase 0 documents from the master spec were never produced). Nothing has to be migrated from a production database. Multi-tenancy is designed in from the start, not added on top later.

### 1.1 Inventory by area

| Area the spec asks about | What exists now | Where in `index.html` |
|---|---|---|
| User model | None. No users, no login. | — |
| Authentication | None. | — |
| Database schema | None. Data is JavaScript arrays held in memory. | — |
| Employee model | `EMP` array of 18 hard-coded rows (name, role, dept, avatar kind, desk id), turned into `emps` objects with `device`, `state`, `timeline`, `breaks` and `history`. | "EMPLOYEES" section |
| Organization | One hard-coded constant: `ORG = 'org_3f9c2a71'`. | "EMPLOYEES" section |
| Office configuration | Geometry is hard-coded procedural code (walls, desks, rooms, spots). It is not data. | "BUILDING SHELL", "FURNITURE" |
| Presence engine | An in-browser fake server: `serverReceive()` validates transitions against `RULES`, stamps server time, handles heartbeat expiry (`serverSweep`, 90 s), keeps timelines and breaks, and broadcasts to `subscribers`. | "SIMULATED BACKEND" |
| Desktop agent | Simulated by `agentTick()`, one per employee: clock-in, heartbeats, idle, breaks, meetings, random disconnects. | "SIMULATED BACKEND" |
| API routes | None. | — |
| WebSocket | None. The event bus is a local `subscribers` array that copies the message shape the real WebSocket will use. | — |
| Frontend routes | None. A single page with no router. | — |
| 3D engine | Babylon.js, right-handed scene, shadows, merged static meshes, A* nav grid (0.25 m cells), invisible colliders, orbit and first-person cameras, mobile joystick. | throughout |
| Character assets | Three unrelated rigs with **different body shapes and proportions**. All use Mixamo bone names (`Hips`, `Spine`, `LeftUpLeg`…); two keep the `mixamorig:` prefix. | `ASSETS` |
| Skeleton structure | Mixamo humanoid, 65+ bones. `clean()` normalises bone names. | `buildRig` |
| Animation architecture | **Procedural direction-based posing**: each pose (`stand`, `walk`, `sitType`, `sitIdle`, `sitTalk`, `coffee`, `phone`) sets target bone directions in the character's right/up/forward frame. `applyPose()` turns them into local bone rotations, so the same poses work on any Mixamo-named rig. Poses blend over 0.55 s with smoothstep. No baked animation clips are used. | "CHARACTER RIG…" |
| Avatar customisation | Only outfit tinting on the male model and recolouring of the mannequin. | `makeAvatar` |
| Name tags | HTML overlay, projected each frame, with status dot and role. Arabic only, no LTR mode, no distance scaling. | `updateTags` |

### 1.2 What is worth keeping

1. **The presence event contract.** `serverReceive()` already has the target shape: `organization_id`, `employee_id`, `device_id`, `type`, `server_ts` and `meta`, with server-side transition validation and server-side heartbeat expiry. Port it as-is to the FastAPI presence service.
2. **The semantic-state → place mapping** (`targetFor`, `goTo`). The backend sends states, and the 3D layer decides where avatars walk. This already matches the "semantic events, not scene updates" rule.
3. **The procedural pose layer.** It solved sitting and typing without any clips. Keep it as a correction layer on top of real animation clips (see AVATAR_ANIMATION_COMPATIBILITY.md).
4. **The nav grid and A\*.** It is generic and builds from obstacle rectangles, so it works for any office layout once the layout comes from data.
5. **The camera system, picking, colliders, door logic and mobile controls.**

### 1.3 What must change

| # | Problem | Why it blocks the new specs | Change |
|---|---|---|---|
| A1 | Office geometry is code | Each tenant needs its own office | Move it to an `OfficeLayout` JSON document (schema in ORGANIZATION_MANAGEMENT.md §5). The current office becomes the `default_open_plan_v1` template. Replace builder calls with a `buildOfficeFromLayout(layout)` interpreter. |
| A2 | Employees, org and desks are hard-coded | Must come from the tenant's API | Replace `EMP`, `ORG` and `desks` with `GET /api/v1/office/scene` (API_SPECIFICATION.md). |
| A3 | Fake server inside the browser | Spec forbids fake data in production | Move it into `presence-service` (Python). Keep the in-browser simulator behind `?demo=1` as a sales demo only, clearly labelled. |
| A4 | Three unrelated character rigs | Avatar spec needs one standard skeleton and modular clothing | Replace with two production base bodies (male and female) on the `VC-Humanoid-v1` skeleton (AVATAR_ASSET_PIPELINE.md). |
| A5 | Placeholder asset licences | Spec: "Do not use copyrighted or unlicensed 3D assets." | The three current models come from the three.js examples repository (Ready Player Me sample and Mixamo characters). Treat them as **development placeholders only**. Their terms do not clearly cover redistribution inside a commercial SaaS. Remove them before any paid launch. |
| A6 | Single-file front end | Not maintainable at SaaS scale | Split into the Vite + React + TypeScript app from the master spec. Package layout is in MULTI_TENANT_ARCHITECTURE.md §6. |
| A7 | No auth, so no tenant context | Every request must resolve a tenant | Identity and tenant-context middleware: IDENTITY_AND_MEMBERSHIP.md and TENANT_ISOLATION.md. |
| A8 | Name tags: Arabic only | Avatar spec §5 needs AR/EN, RTL/LTR and distance scaling | `NameTagRenderer` with a `displayMode` setting and scale = clamp(k / distance). |

## 2. Models and endpoints that need organization scoping

The backend is greenfield, so this is the list of **every tenant-owned entity**. Each one gets a non-null `organization_id`, a composite index starting with it, and a Row-Level Security policy (TENANT_ISOLATION.md).

**Tenant-owned (carry `organization_id`):**
OrganizationMembership, EmployeeProfile, Invitation, Department, MembershipDepartmentScope, OrganizationRole (custom roles), Building, Floor, Room, OfficeLayout, OfficeLayoutVersion, Desk, Workstation, DeskAssignment, WorkSchedule, AttendanceRule, AttendanceSession, BreakSession, ActivityEvent, PresenceState, Meeting, MonitoringPolicy, PolicyAcknowledgement, Device, DeviceEnrollmentToken, Screenshot, Announcement, Report, ExportJob, AuditLog, Subscription, UsageCounter, OrganizationSettings, ProvisioningJob, Avatar, AvatarAppearance, CompanyAvatarPolicy, ClothingCollection (when `owner = organization`), AvatarAsset (when `owner = organization`).

**Global (no `organization_id`, platform-owned):**
User, UserCredential, UserSession, Permission, SystemRole, RolePermission (system roles), SubscriptionPlan, PlanEntitlement, PlatformStaff, PlatformAuditLog, PlatformSetting, AvatarAsset (when `owner = platform`), ClothingCollection (when `owner = platform`), AvatarPreset (platform presets).

**Endpoints:** every route under `/api/v1/*` except `/auth/*`, `/invitations/accept`, `/plans/public` and `/health` is tenant-scoped through `TenantContext`. Every route under `/platform/v1/*` is platform-scoped and audited. The full list is in API_SPECIFICATION.md.

## 3. Build order (incremental, nothing thrown away)

| Step | Deliverable | Keeps working at the end of the step |
|---|---|---|
| 1 | Repo scaffold (monorepo), Docker Compose (Postgres 16, Redis 7, MinIO), FastAPI skeleton, Alembic baseline | Current simulator, untouched, served at `/demo` |
| 2 | Identity, organizations, memberships, RBAC, RLS, tenant middleware, plus the **isolation test suite** | Demo |
| 3 | Registration, provisioning saga, onboarding wizard, invitations | Demo |
| 4 | Office layout as data: port `index.html` builders into `@vc/office-engine` and load `GET /office/scene` | The 3D office now renders the tenant's own layout |
| 5 | Presence service (port of `serverReceive`), tenant-scoped WebSocket gateway | Avatars driven by real events |
| 6 | Subscriptions and entitlements | |
| 7 | Avatar system: standard skeleton, two base bodies, first clothing collection, Avatar Studio | Office uses saved avatars |
| 8 | Tauri desktop agent: enrollment, signed requests, offline buffer | End-to-end |
| 9 | Platform admin portal, reports, audit views | |

Step 2 is not "done" until every test in TENANT_ISOLATION.md §9 passes in CI.
