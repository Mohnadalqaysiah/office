# Company Onboarding

Self-service flow: a company visits the site, registers, gets a provisioned workspace with a default 3D office, completes a wizard, and invites employees.

## 1. Step 1: registration form

`POST /api/v1/auth/register-organization` (public, rate-limited, CAPTCHA after 3 attempts per IP per hour)

| Field | Validation |
|---|---|
| company_name | 2–120 chars |
| company_email | valid email; may differ from the owner email |
| country | ISO 3166-1 alpha-2 |
| timezone | IANA zone; defaults from the country (`JO` → `Asia/Amman`, `SA` → `Asia/Riyadh`) |
| industry | enum list |
| company_size | `1-10`, `11-50`, `51-200`, `201-1000`, `1000+` |
| owner_name | 2–120 chars |
| email | owner login email |
| password | ≥ 10 chars, checked against a breached-password list (k-anonymity) |
| accept_terms | true |
| locale | `ar` \| `en` |

Response `202 { organization_id, status: "PENDING" }`. A verification email is sent.

* If the email already belongs to a user, the flow asks them to **log in** and then creates the new organization under the existing identity (no duplicate user).
* The slug is generated from the company name and made unique (`acme`, `acme-2`).

## 2. Step 2: provisioning saga (backend)

Triggered when the owner verifies the email. It runs in the worker as an **idempotent, resumable saga** recorded in `provisioning_jobs`:

```sql
provisioning_jobs (id, organization_id, step text, status text,  -- PENDING|RUNNING|DONE|FAILED
  attempts int, last_error text, started_at, finished_at, idempotency_key text unique)
```

| # | Step | Idempotency |
|---|---|---|
| 1 | Create the `organizations` row in `PROVISIONING` (already exists from step 1) | upsert |
| 2 | Create the owner `user` (or reuse) and verify the email | unique email |
| 3 | Create the `COMPANY_OWNER` membership | unique (org, user) |
| 4 | Create `organization_settings` with defaults: working days Sun–Thu for SA/JO/AE/KW/QA/BH/OM, Mon–Fri otherwise; hours 09:00–17:00; locale; week start | upsert by org |
| 5 | Seed departments from the industry template (e.g. Management, Operations), editable | skip if any exist |
| 6 | Create the default monitoring policy **"Attendance only"**: clock-in/out, heartbeat, idle detection; app metadata off; screenshots off | upsert by key |
| 7 | Create the default building, floor and `office_layout` from template `default_open_plan_v1`, with desks generated for the chosen company size | skip if a layout exists |
| 8 | Create the default `company_avatar_policy` (customisation on, all platform collections allowed) | upsert |
| 9 | Create a `FREE_TRIAL` subscription (14 days) | unique active subscription per org |
| 10 | Transition the org to `ACTIVE`, emit `org.provisioned`, send the welcome email | state check |

* Each step checks whether its result already exists before acting. A crash or retry at any step is safe.
* On failure: retry 3× with exponential backoff, then mark `FAILED`. The owner sees "We're preparing your workspace…" with a **Retry** button (`POST /api/v1/onboarding/retry`). The platform admin sees failed provisionings in a queue.
* Orgs stuck in `PENDING` (email never verified) for 7 days are purged.

## 3. Steps 3–4: onboarding wizard

Shown to the owner until `organization_settings.onboarding_completed_at` is set. Every step can be skipped and revisited from Settings. Progress is saved per step (`PATCH /api/v1/onboarding`).

1. **Company identity:** upload logo (PNG/JPG/SVG ≤ 2 MB, re-encoded server-side, SVG sanitised), confirm country and timezone, Arabic and English display names.
2. **Departments:** add, rename or remove; optionally pick a manager placeholder (an email, which becomes an invitation in step 6).
3. **Office:** pick a template (Open plan · Small studio · Two-floor HQ), set the number of desks, preview in 3D, and drag desks to departments. Editing is limited by plan (floors).
4. **Working time:** working days, hours, grace minutes for lateness, break allowance.
5. **Employee policy:** choose a monitoring preset (Attendance only · Attendance + activity · Custom). This shows exactly what employees will see in their transparency panel. Owners must confirm a notice that local law may require informing employees.
6. **Invite your team:** emails (paste), CSV, or skip. Shows remaining seats on the plan.
7. **Done:** opens the 3D office with the owner's avatar at reception and a prompt to create their avatar.

## 4. Step 5: invitations

See INVITATION_WORKFLOW.md.

## 5. Acceptance criteria

* A new company can go from the landing page to its own empty 3D office in under 3 minutes.
* Killing the worker mid-provisioning and restarting it completes the org with no duplicates (test: kill after each step 1..10).
* Two companies registering at the same time with the same name get different slugs and isolated workspaces.
* An existing user who registers a second company ends with one `users` row and two memberships.
