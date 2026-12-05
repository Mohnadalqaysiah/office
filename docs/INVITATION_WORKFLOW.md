# Invitation Workflow

## 1. Data

```sql
invitations (
  id uuid pk, organization_id uuid not null,
  email citext not null,
  role_id uuid not null, department_id uuid null,
  job_title text null, desk_id uuid null, work_schedule_id uuid null,
  token_hash bytea not null unique,     -- SHA-256 of the token; the raw token is never stored
  status text not null,                 -- PENDING | ACCEPTED | REVOKED | EXPIRED
  expires_at timestamptz not null,      -- default now() + 7 days (org setting 1..30)
  invited_by_membership_id uuid not null,
  accepted_by_user_id uuid null, accepted_at timestamptz null,
  send_count int default 1, last_sent_at timestamptz,
  batch_id uuid null,                   -- bulk / CSV import
  created_at timestamptz
);
CREATE UNIQUE INDEX one_pending_invite ON invitations (organization_id, email) WHERE status = 'PENDING';
```

## 2. Token

* 32 bytes from a CSPRNG (`secrets.token_urlsafe(32)`), sent only in the email link: `https://app.<domain>/invite/accept?t=<token>`.
* Stored as `sha256(token)`. Lookup is by hash.
* **Single-use and race-safe acceptance** in one statement:

```sql
UPDATE invitations
   SET status = 'ACCEPTED', accepted_at = now(), accepted_by_user_id = :uid
 WHERE token_hash = :h AND status = 'PENDING' AND expires_at > now()
RETURNING *;
```

Zero rows returned → `410 INVITATION_INVALID` (one generic message for used, expired, revoked or unknown, so attackers learn nothing).

* Resend issues a **new token** (new hash), which invalidates the old link. Revoke sets `REVOKED`. A nightly job marks old ones `EXPIRED`.

## 3. Creating invitations

| Mode | Endpoint | Notes |
|---|---|---|
| Single | `POST /api/v1/invitations` | `{email, role_key, department_id, job_title?, desk_id?, schedule_id?}` |
| Bulk | `POST /api/v1/invitations/bulk` | up to 500 emails, same role and department |
| CSV | `POST /api/v1/invitations/import` (multipart) then `POST …/import/{batch_id}/commit` | two-phase: validate → preview → commit |

**CSV columns:** `email,full_name,role,department,job_title,employee_number,desk_code,schedule`. UTF-8 (Arabic names supported), header row required, max 2,000 rows. Validation returns per-row results: `ok | duplicate_in_file | already_member | already_invited | unknown_department | invalid_role | invalid_email | seat_limit`.

**Rules:**

* The inviter needs `employees.invite`. A department manager can only invite into scoped departments, and only as `EMPLOYEE`.
* The role can't be above the inviter's own (RBAC_PERMISSIONS.md §1).
* **Duplicate email:** an existing PENDING invitation for (org, email) returns `409` with an option to resend.
* **Already an active member:** `409 ALREADY_MEMBER`.
* **Seat limit:** pending invitations count as reserved seats. When `active_seats + pending_invites + new > max_employees`, the request fails with `402 SEAT_LIMIT_REACHED` (checked again at acceptance).
* Emails are sent by the worker (`invitation.send`), with Arabic and English templates by org locale, from a verified sending domain. Bounces mark the invitation `delivery_failed` for the admin to see.
* Every create, resend, revoke and accept is written to `audit_logs`.

## 4. Acceptance flow

```
GET /invite/accept?t=…  ──►  POST /api/v1/invitations/preview {token}
                                → org name and logo, inviter, role, department, masked email
  ├── logged in as the same email      → POST /api/v1/invitations/accept {token}
  ├── logged in as a different email   → "This invitation is for h***@acme.com" → switch account
  ├── email has an account, not logged in → login → accept
  └── no account                       → sign-up (name, password; email fixed from the invitation,
                                          verified by possession of the link) → accept
```

`accept` runs in **one transaction**:

1. Lock the subscription row (`SELECT … FOR UPDATE`) and re-check seats.
2. Consume the token (the UPDATE above).
3. Create the user if needed (email marked verified).
4. Create or reactivate the `organization_memberships` row (status `ACTIVE`, role from the invitation).
5. Create the `employee_profiles` row (department, job title, schedule, default monitoring policy).
6. Create the desk assignment if a desk was given and is free (otherwise left unassigned, with an admin notice).
7. Create the avatar from the company default preset (`avatars`, AVATAR_DATA_MODEL.md).
8. Write audit rows and emit `membership.added` (the 3D office of online viewers spawns the new desk owner).

The response includes `organization_id`, and the client sets it as the active organization. Next screens: monitoring-policy acknowledgement (if the policy requires it) → Avatar Studio → desktop agent download.

## 5. Tests

* The same token accepted twice in parallel: exactly one membership.
* Expired, revoked and resent-old tokens → 410.
* An invite for `A@x.com` cannot be accepted by a logged-in `B@x.com` without switching accounts.
* A department manager cannot invite as HR or into another department → 403/404.
* At the seat limit, concurrent accepts never exceed the limit.
* A CSV with Arabic names round-trips correctly. Malformed rows are reported, not silently dropped.
