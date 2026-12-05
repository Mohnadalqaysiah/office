# Virtual Company — Architecture Documents

Read in this order:

| # | File | Covers |
|---|---|---|
| 0 | 00_CURRENT_STATE_AUDIT.md | What exists today (the 3D simulator), what to keep, what to change, every model and endpoint to scope, build order |
| 1 | MULTI_TENANT_ARCHITECTURE.md | Tenancy model, two admin planes, runtime components, request lifecycle, monorepo layout |
| 2 | IDENTITY_AND_MEMBERSHIP.md | User vs OrganizationMembership vs EmployeeProfile, auth, org switching |
| 3 | RBAC_PERMISSIONS.md | Permission catalogue, role matrix, department scoping, enforcement code |
| 4 | TENANT_ISOLATION.md | App + RLS + infra isolation, WS, Redis, storage, jobs, devices, **CI-blocking test suite T1–T20** |
| 5 | ORGANIZATION_MANAGEMENT.md | Lifecycle states, suspension, export/deletion, office layout as data, platform admin, support access, audit |
| 6 | COMPANY_ONBOARDING.md | Registration, resumable provisioning saga, onboarding wizard |
| 7 | INVITATION_WORKFLOW.md | Secure single-use tokens, bulk/CSV, acceptance transaction |
| 8 | SUBSCRIPTION_ARCHITECTURE.md | Plans as data, entitlements, status machine, seat counting, enforcement points |
| 9 | EMPLOYEE_WORKSPACE.md | Employee portal, visibility rules, transparency panel |
| 10 | API_SPECIFICATION.md | All tenant, self, agent, WS and platform endpoints with permissions |
| 11 | AVATAR_SYSTEM_SPECIFICATION.md | Visual direction from references, R1 scope, composition and slot rules, runtime, name tags |
| 12 | AVATAR_ASSET_PIPELINE.md | Sourcing and licences, standard skeleton, budgets, validation, delivery |
| 13 | AVATAR_DATA_MODEL.md | Tables, appearance document, save rules |
| 14 | AVATAR_CUSTOMIZATION_UI.md | Avatar Studio layout (desktop and mobile), controls, admin policy screen |
| 15 | AVATAR_ANIMATION_COMPATIBILITY.md | Shared clips + procedural layer, garment deformation, test matrix |

`references/` contains the 34 visual reference images provided by the product owner (ref_01–ref_34), cited by number in the avatar documents.

## Decisions waiting for the product owner

1. **3D asset sourcing** (AVATAR_ASSET_PIPELINE.md §1): commission an artist (recommended for the Arabic collection), or a licensed character system, or marketplace garments. The budget and licence terms decide.
2. **Modest-wear policy rule** (AVATAR_SYSTEM_SPECIFICATION.md §7): confirm the recommended rule.
3. **Plan limits and prices** (SUBSCRIPTION_ARCHITECTURE.md §2): the numbers in the doc are placeholders.
4. **Payment provider** for the later billing phase (Stripe / Tap / HyperPay / PayTabs).
