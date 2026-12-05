# Subscription Architecture

Plans and limits are **data, not code**. The platform admin edits them in the admin portal. The backend enforces them. The front end only displays them. A payment gateway is a later, separate phase. This design leaves a clean seam for it.

## 1. Data

```sql
subscription_plans (
  id uuid pk, key text unique,          -- FREE_TRIAL | STARTER | BUSINESS | PROFESSIONAL | ENTERPRISE | custom
  name_ar text, name_en text, description_ar text, description_en text,
  is_public bool, is_active bool, sort int,
  trial_days int null,                  -- FREE_TRIAL only
  created_at, updated_at
)
plan_prices (id, plan_id, currency char(3), interval text,   -- MONTH | YEAR
  unit text,                            -- PER_SEAT | FLAT
  amount_minor bigint, valid_from, valid_to)
plan_entitlements (plan_id, key text, value jsonb, pk(plan_id, key))

subscriptions (
  id uuid pk, organization_id uuid not null unique,  -- one current subscription per org
  plan_id fk, status text not null,     -- TRIALING|ACTIVE|PAST_DUE|GRACE|EXPIRED|CANCELED
  seats_purchased int null,             -- PER_SEAT plans
  current_period_start, current_period_end, trial_ends_at, grace_ends_at,
  cancel_at_period_end bool, canceled_at,
  entitlement_overrides jsonb default '{}',   -- ENTERPRISE or custom deals, set by platform admin
  payment_provider text null, provider_customer_id text null, provider_subscription_id text null,
  payment_status text,                  -- NONE|OK|FAILED|REQUIRES_ACTION
  version int not null default 0        -- optimistic locking
)
subscription_events (id, organization_id, subscription_id, type, from_plan, to_plan,
  from_status, to_status, actor, payload jsonb, occurred_at)       -- append-only history
```

## 2. Entitlement keys

| Key | Type | Example (Trial / Starter / Business / Professional / Enterprise) — **placeholders for the platform admin to set** |
|---|---|---|
| `max_employees` | int | 10 / 25 / 100 / 500 / custom |
| `max_departments` | int | 3 / 5 / 20 / unlimited (-1) / -1 |
| `max_floors` | int | 1 / 1 / 3 / 10 / -1 |
| `monitoring.app_metadata` | bool | true / false / true / true / true |
| `monitoring.screenshots` | bool | false / false / false / true / true |
| `reports.advanced` | bool | false / false / true / true / true |
| `reports.export` | bool | true / true / true / true / true |
| `retention.activity_days` | int | 14 / 30 / 90 / 365 / custom |
| `retention.audit_days` | int | 365 / 365 / 365 / 730 / custom |
| `storage.gb` | int | 1 / 5 / 25 / 200 / custom |
| `avatars.custom_collections` | bool | false / false / true / true / true |
| `roles.custom` | bool | false / false / true / true / true |
| `support.level` | enum | community / email / priority / priority / dedicated |
| `sso` | bool | false / false / false / true / true |

Prices are not set here. They are set by the platform admin in `plan_prices`. No price is hard-coded in any front end; the pricing page reads `GET /api/v1/plans/public`.

Effective entitlements = `plan_entitlements` merged with `subscriptions.entitlement_overrides`, cached in Redis `t:{org}:entitlements` (busted on any change).

## 3. Status machine

```
TRIALING ─(trial ends, no payment method)─► EXPIRED
TRIALING ─(activate/pay)─► ACTIVE ─(renewal ok)─► ACTIVE
ACTIVE ─(payment failed)─► PAST_DUE ─(retries fail, 3d)─► GRACE (7d, banner) ─► EXPIRED
PAST_DUE/GRACE ─(payment ok)─► ACTIVE
ACTIVE ─(cancel)─► ACTIVE with cancel_at_period_end ─(period end)─► CANCELED
EXPIRED/CANCELED ─(30d)─► org SUSPENDED (ORGANIZATION_MANAGEMENT.md)
```

* Daily `subscription_sweeper` job (platform role, per org) handles renewals, trial expiry and grace.
* Notices are emailed at trial −3 days and −1 day, payment failure, grace start and expiry.

## 4. Upgrade and downgrade

* **Upgrade** applies immediately. Proration is computed by the payment provider when one is integrated; until then the admin records it manually.
* **Downgrade** applies at period end. It is **blocked with an explanation** when current usage exceeds the target plan (e.g. 60 seats used → plan with 25). The owner must remove members, floors or departments first. Retention shortening applies from the effective date, and the owner is warned about data that will age out.
* Every change writes `subscription_events` and `audit_logs` (`subscription.changed`).

## 5. Enforcement (backend)

```python
class Entitlements:
    def require_flag(self, key): ...                 # 402 FEATURE_NOT_IN_PLAN
    def check_quota(self, key, used: int, adding: int): ...   # 402 <KEY>_LIMIT_REACHED
```

| Where | Check |
|---|---|
| Create invitation(s) / CSV commit / accept invitation | `max_employees` vs `active seats + pending invites`, under `SELECT … FOR UPDATE` on the subscription row (race-safe) |
| Create department | `max_departments` |
| Publish a layout with a new floor | `max_floors` |
| Save a monitoring policy enabling app metadata or screenshots | flags |
| Agent uploads a screenshot | flag re-checked server-side (policy alone is not enough) |
| Report or export endpoints | `reports.*` |
| Upload of branded clothing | `avatars.custom_collections`, `storage.gb` |
| Retention job | `retention.*` deletes older rows per org |
| Org status | EXPIRED or CANCELED (after 30 d) → suspend |

**Seat counting:** a seat = an `employee_profiles` row with `counts_as_seat` (no end date) whose membership is `ACTIVE` or `SUSPENDED`, plus PENDING invitations. Owners without an employee profile do not use a seat.

## 6. Payment gateway seam (later phase)

* A `PaymentProvider` interface: `create_customer`, `create_checkout`, `change_plan`, `cancel`, `handle_webhook`.
* Candidates to evaluate for this market: Stripe (where available), Tap Payments or HyperPay (KSA/GCC, mada), PayTabs. Webhooks are verified, idempotent (`provider_event_id` unique), and only drive state through the same status machine.
* Until then, the platform admin can mark invoices paid manually (audited).
