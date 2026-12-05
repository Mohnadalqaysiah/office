# Employee Workspace

The employee portal is the part of the tenant app an `EMPLOYEE` sees. Same app (`app.<domain>`), different navigation, driven by the permission list from `GET /api/v1/me/context`. All data still comes from the backend under the caller's `TenantContext` and `self.*` permissions.

## 1. Entry

1. Login (or acceptance of an invitation).
2. 0 orgs: a "You don't belong to a company yet" screen. 1 org: enter it. More than 1: the **organization selector** (logo, name, role) — the last used org is preselected, and switching is available from the avatar menu at any time.
3. First visit in an org: the **monitoring-policy acknowledgement** screen if the policy requires it (shows exactly what is collected; records `policy_acknowledgements(organization_id, membership_id, policy_version, acknowledged_at)`), then the **Avatar Studio** if the company allows customisation, then home.

## 2. Navigation

| Section | Content | API |
|---|---|---|
| Home | Clock in/out button, today's status, session timer, announcements, "go to my desk" | `/me/attendance/today`, `/announcements` |
| Virtual office | The tenant's 3D office (third- and first-person). Own avatar highlighted. Colleagues per visibility rules. | `/office/scene`, WS |
| My desk | Assigned desk and floor, a jump to it in 3D | `/me/desk` |
| My attendance | Sessions and breaks by day and month, lateness, totals; correction request | `/me/attendance`, `/me/attendance/corrections` |
| My activity data | **Transparency panel:** every category the agent collects about me, with my own records, per the active policy | `/me/activity`, `/me/monitoring-policy` |
| Colleagues | Directory per the visibility rule | `/directory` |
| My avatar | Avatar Studio | `/me/avatar` |
| Devices | My enrolled devices, enrol a new one, download the agent, revoke | `/me/devices` |
| Settings | Name display (AR/EN), language, notifications, password, MFA | `/me` |

## 3. Clock in and out

* The source of truth is the **desktop agent** (signed requests). Web clock-in is allowed if the org's attendance rule `allow_web_clock_in` is on (default on for the trial). It is recorded with `source = WEB`.
* The server stamps time. Client time is only stored as `client_reported_at` for diagnostics.
* Starting a break and ending it are available in the web portal and in the agent.

## 4. Colleague visibility rules (org setting)

| Setting | Employees see |
|---|---|
| `office.visibility = all` (default) | All colleagues' avatars, names, titles, departments and **coarse presence** (working / break / meeting / away / offline) |
| `department` | Avatars and names of everyone; presence only for their own department |
| `minimal` | Avatars as anonymous figures except their own department |

Employees **never** see others' clock-in times, app metadata, idle durations, screenshots or attendance history. The WS gateway strips those fields server-side (TENANT_ISOLATION.md §4).

## 5. Access boundaries

* Admin routes return 403. Admin navigation is not rendered, but hiding it is cosmetic: the backend is the guard.
* An employee can only read their own `/me/*` resources. `employee_id` parameters do not exist on `/me/*` routes; identity comes from the context.

## 6. Desktop agent download

`GET /api/v1/me/agent/download` returns the latest signed installer for the platform (Windows first) from the CDN, plus a one-time **enrollment code** (TENANT_ISOLATION.md §8) shown on screen and pasted into the agent, or captured through a deep link `vcagent://enroll?code=…`.
