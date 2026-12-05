"""rls and seed

Revision ID: 05d5ebbf13ad
Revises: 9b1263835c69
Create Date: 2026-12-05 13:33:35.829248

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0002'
down_revision: Union[str, Sequence[str], None] = '0001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    import uuid, json
    from app.models import TENANT_TABLES
    from app.catalog import PERMISSIONS, SYSTEM_ROLES, DEFAULT_PLANS
    existing = set(sa.inspect(op.get_bind()).get_table_names())   # later migrations add (and secure) their own tables
    for t in [t for t in TENANT_TABLES if t in existing]:
        col = "id" if t == "organizations" else "organization_id"
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")
        op.execute(f"""CREATE POLICY tenant_isolation ON {t}
            USING ({col} = nullif(current_setting('app.current_org', true), '')::uuid)
            WITH CHECK ({col} = nullif(current_setting('app.current_org', true), '')::uuid)""")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO vc_app, vc_platform")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vc_app, vc_platform")
    op.execute("REVOKE ALL ON alembic_version FROM vc_app")
    # audit log is append-only for the app role
    op.execute("REVOKE UPDATE, DELETE ON audit_logs FROM vc_app")
    conn = op.get_bind()
    for k, sc in PERMISSIONS.items():
        conn.execute(sa.text("INSERT INTO permissions(key, scope, description) VALUES (:k,:s,'')"), {"k": k, "s": sc})
    for key, (ar, en, rank, perms, dept) in SYSTEM_ROLES.items():
        rid = uuid.uuid4()
        conn.execute(sa.text("INSERT INTO roles(id, organization_id, key, name_ar, name_en, rank, is_system) VALUES (:i,NULL,:k,:a,:e,:r,true)"),
                     {"i": rid, "k": key, "a": ar, "e": en, "r": rank})
        for p in perms:
            conn.execute(sa.text("INSERT INTO role_permissions(role_id, permission_key, department_scoped) VALUES (:r,:p,:d)"),
                         {"r": rid, "p": p, "d": p in dept})
    for key, ar, en, price, trial, sort, ent in DEFAULT_PLANS:
        conn.execute(sa.text("INSERT INTO subscription_plans(id,key,name_ar,name_en,price_monthly,currency,unit,trial_days,entitlements,is_public,is_active,sort) "
                             "VALUES (:i,:k,:a,:e,:p,'USD','PER_SEAT',:t,CAST(:en AS jsonb),true,true,:s)"),
                     {"i": uuid.uuid4(), "k": key, "a": ar, "e": en, "p": price, "t": trial, "en": json.dumps(ent), "s": sort})


def downgrade() -> None:
    from app.models import TENANT_TABLES
    for t in TENANT_TABLES:
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {t}")
        op.execute(f"ALTER TABLE {t} DISABLE ROW LEVEL SECURITY")
