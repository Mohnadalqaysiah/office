# Identity and Membership

Core rule: **a person has one `User` identity. Their relationship to each company is an `OrganizationMembership`.** Roles, permissions, department scope, employee profile and avatar all hang off the membership, never off the user.

Example: Huda has one login. In Company A she is a `DEPARTMENT_MANAGER` of Marketing. In Company B she is an `EMPLOYEE`. She switches between them with the organization selector.

## 1. Entities

All ids are UUID v7 (time-ordered, index-friendly). `citext` is used for emails.

```sql
-- GLOBAL -------------------------------------------------------------
users (
  id uuid pk, email citext unique not null, email_verified_at timestamptz,
  full_name text not null, display_name_ar text, display_name_en text,
  locale text default 'ar', timezone text, avatar_photo_key text,
  status text not null default 'ACTIVE',      -- ACTIVE | LOCKED | DISABLED
  last_login_at timestamptz, created_at, updated_at
)
user_credentials (user_id pk fk, password_hash text,        -- argon2id
  mfa_totp_secret_enc bytea, mfa_enabled bool default false, password_changed_at)
user_sessions (id uuid pk, user_id fk, refresh_token_hash bytea, user_agent, ip inet,
  created_at, last_used_at, expires_at, revoked_at,
  active_organization_id uuid null)  -- UX hint only, never used for authorization
platform_staff (user_id pk fk users, role text not null,   -- PLATFORM_SUPER_ADMIN | SUPPORT | BILLING_OPS
  created_at, disabled_at)

-- TENANT-OWNED -------------------------------------------------------
organizations (id uuid pk, slug citext unique, name text, legal_name text, company_email citext,
  country char(2), timezone text, industry text, size_band text, logo_key text,
  status text not null,  -- see ORGANIZATION_MANAGEMENT.md
  created_by_user_id uuid, created_at, updated_at, suspended_at, deactivated_at)

organization_memberships (
  id uuid pk, organization_id uuid not null fk, user_id uuid not null fk,
  role_id uuid not null fk roles,
  status text not null,        -- INVITED | ACTIVE | SUSPENDED | REMOVED
  joined_at timestamptz, removed_at timestamptz, invited_by_membership_id uuid,
  unique (organization_id, user_id)
)
membership_department_scopes (organization_id, membership_id fk, department_id fk,
  pk (membership_id, department_id))   -- which departments a DEPARTMENT_MANAGER manages

employee_profiles (
  id uuid pk, organization_id not null, membership_id uuid unique not null fk,
  employee_number text, job_title_ar text, job_title_en text,
  department_id uuid fk, manager_membership_id uuid fk null,
  work_schedule_id uuid fk null, monitoring_policy_id uuid fk null,
  employment_type text, start_date date, end_date date,
  counts_as_seat bool generated always as (end_date is null) stored,
  unique (organization_id, employee_number)
)
```

`roles`, `permissions`, `role_permissions`: see RBAC_PERMISSIONS.md. `invitations`: see INVITATION_WORKFLOW.md. `subscriptions` and `subscription_plans`: see SUBSCRIPTION_ARCHITECTURE.md.

**Why `employee_profiles` is separate from membership:** an owner or an outside accountant may be a member without being an employee (no seat, no attendance). Only members with an employee profile count toward seats and appear in the 3D office.

## 2. Authentication

| Item | Decision |
|---|---|
| Password hashing | argon2id (memory 64 MB, t = 3, p = 1), with a pepper from the secret manager |
| Access token | JWT, ES256, 15 min, claims `sub`, `sid`, `iat`, `exp`, `amr`. **No org or role claims**: those are resolved server-side on each request so revocation is instant. |
| Refresh token | Opaque 256-bit random, stored hashed in `user_sessions`, rotated on every use, reuse detection revokes the whole session family |
| Web storage | Refresh token in an `HttpOnly; Secure; SameSite=Lax` cookie; access token in memory |
| Email verification | Required before an organization leaves `PENDING`, and before accepting an invitation for a new account |
| MFA | TOTP. Mandatory for platform staff. Optional for company owners (an org setting can require it for admins). |
| Rate limits | Login 10/min per IP plus 5/min per email (Redis); forgot-password 3/h per email |
| SSO (later) | SAML/OIDC per organization, mapped to the same `users` row by verified email |

## 3. Active organization and switching

* After login, `GET /api/v1/me/organizations` returns the user's `ACTIVE` memberships in organizations whose status allows access, with role names and logos.
* 0 memberships: the "create a company / waiting for invitation" screen. 1: go straight in. More than 1: the organization selector, defaulting to the last used (`user_sessions.active_organization_id`).
* The front end sends `X-Organization-Id` on every tenant call. Switching means changing the header, flushing client caches and reconnecting the WebSocket with a new ticket.
* The server **never** trusts the header alone. It resolves the membership for (token user, header org) on every request (TENANT_ISOLATION.md §2).

## 4. Membership lifecycle

```
(invitation accepted) ─► ACTIVE ─► SUSPENDED ─► ACTIVE
                           │            │
                           └────────────┴─► REMOVED  (soft; profile end_date set; seat freed)
```

* Removing a membership revokes its devices (`devices.status = REVOKED`), ends any open attendance session with `ended_reason = MEMBERSHIP_REMOVED`, and busts the membership cache. Historical attendance stays for the retention period.
* The last `COMPANY_OWNER` cannot be removed or demoted. Ownership must be transferred first (`POST /api/v1/organization/transfer-ownership`, which requires password re-entry).
* Re-inviting a removed user reactivates the existing membership row (the `(organization_id, user_id)` pair is unique) and creates a new employee profile period. History is preserved in `audit_logs` and in the old profile's `end_date`.

## 5. Data each surface may read about a user

| Surface | Fields |
|---|---|
| Colleague in the same org | display name, job title, department, avatar, presence state (subject to the org's visibility rules) |
| Manager with `employees.view` | plus email, schedule, attendance |
| Another org | nothing; the user's existence there is not revealed |
| Platform staff | user email and status, and the list of orgs they belong to (audited); no activity data outside a support session |
