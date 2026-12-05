"""Plan changes without a payment gateway: the company requests, the platform admin approves or rejects."""
from datetime import timedelta

from conftest import _register
from test_isolation import H, platform_token


def test_plan_request_approve_reject_and_trial_expiry(client, world):
    reg = _register(client, "billing", "owner@billing.vctest.io")
    org, owner = reg["organization_id"], reg["access_token"]
    h = H(owner, org)
    pa = {"authorization": f"Bearer {platform_token(client)}"}

    s = client.get("/api/v1/subscription", headers=h).json()
    assert s["plan"] == "FREE_TRIAL" and s["status"] == "TRIALING" and s["requested_plan"] is None

    # request does NOT change the plan
    r = client.post("/api/v1/subscription/change-plan", json={"plan_key": "BUSINESS", "note": "10 employees"}, headers=h)
    assert r.status_code == 200, r.text
    s = client.get("/api/v1/subscription", headers=h).json()
    assert s["plan"] == "FREE_TRIAL" and s["requested_plan"] == "BUSINESS" and s["request_note"] == "10 employees"

    # another tenant's owner cannot see or cancel it
    A = world["A"]
    assert client.delete("/api/v1/subscription/plan-request", headers=H(A["owner"], org)).status_code in (403, 404)
    assert client.get("/api/v1/subscription", headers=H(A["owner"], A["org"])).json()["requested_plan"] is None
    # an employee cannot request a plan
    assert client.post("/api/v1/subscription/change-plan", json={"plan_key": "STARTER"},
                       headers=H(A["mkt_emp"], A["org"])).status_code == 403

    # platform sees it and rejects
    row = next(o for o in client.get("/platform/v1/organizations", headers=pa).json()["items"] if o["id"] == org)
    assert row["requested_plan"] == "BUSINESS"
    assert client.get("/platform/v1/metrics", headers=pa).json()["pending_plan_requests"] >= 1
    assert client.post(f"/platform/v1/organizations/{org}/plan-request/reject", json={"note": "call us"}, headers=pa).status_code == 200
    s = client.get("/api/v1/subscription", headers=h).json()
    assert s["plan"] == "FREE_TRIAL" and s["requested_plan"] is None
    assert client.post(f"/platform/v1/organizations/{org}/plan-request/approve", json={}, headers=pa).status_code == 409

    # cancel by the company
    client.post("/api/v1/subscription/change-plan", json={"plan_key": "STARTER"}, headers=h)
    assert client.delete("/api/v1/subscription/plan-request", headers=h).status_code == 200
    assert client.get("/api/v1/subscription", headers=h).json()["requested_plan"] is None

    # trial expiry without approval -> EXPIRED -> invitations blocked; extending the trial restores it
    from app.background import expire_trials_once
    from app.db import platform_session
    from app.models import Subscription
    from app.security import now
    from sqlalchemy import select
    with platform_session() as db:
        db.execute(select(Subscription).where(Subscription.organization_id == org)).scalar_one().trial_ends_at = now() - timedelta(minutes=1)
    expire_trials_once()
    assert client.get("/api/v1/subscription", headers=h).json()["status"] == "EXPIRED"
    r = client.post("/api/v1/invitations", json={"email": "late@billing.vctest.io"}, headers=h)
    assert r.status_code == 402 and r.json()["error"]["code"] == "SUBSCRIPTION_INACTIVE"
    client.patch(f"/platform/v1/organizations/{org}/subscription", json={"extend_trial_days": 7}, headers=pa)
    assert client.get("/api/v1/subscription", headers=h).json()["status"] == "TRIALING"

    # approve -> plan active, manual payment
    client.post("/api/v1/subscription/change-plan", json={"plan_key": "BUSINESS"}, headers=h)
    assert client.post(f"/platform/v1/organizations/{org}/plan-request/approve", json={}, headers=pa).status_code == 200
    s = client.get("/api/v1/subscription", headers=h).json()
    assert s["plan"] == "BUSINESS" and s["status"] == "ACTIVE" and s["payment_status"] == "MANUAL" and s["requested_plan"] is None
    assert client.post("/api/v1/invitations", json={"email": "ok@billing.vctest.io"}, headers=h).status_code == 201
    acts = [x["action"] for x in client.get("/api/v1/audit-logs", headers=h).json()["items"]]
    assert "subscription.plan_requested" in acts and "subscription.plan_request_approved" in acts
