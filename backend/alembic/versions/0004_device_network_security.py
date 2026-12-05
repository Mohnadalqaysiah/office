"""device approval, registered browsers, clock-in network/country checks

Revision ID: 0004
Revises: 0003
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '0004'
down_revision: Union[str, Sequence[str], None] = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("devices", sa.Column("kind", sa.String(10), nullable=False, server_default="AGENT"))
    op.add_column("devices", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("devices", sa.Column("approved_by", UUID(as_uuid=True), nullable=True))
    op.add_column("enrollment_codes", sa.Column("device_status", sa.String(12), nullable=False, server_default="ACTIVE"))
    for c in (sa.Column("device_id", UUID(as_uuid=True)), sa.Column("ip", sa.String(64)), sa.Column("country", sa.String(2)),
              sa.Column("network", sa.String(64)), sa.Column("network_name", sa.String(120)),
              sa.Column("flags", JSONB, nullable=False, server_default="[]")):
        op.add_column("attendance_sessions", c)
    op.create_table(
        "known_networks",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("organization_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("employee_profile_id", UUID(as_uuid=True), sa.ForeignKey("employee_profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("name", sa.String(120)),
        sa.Column("country", sa.String(2)),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("auto", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True)),
        sa.Column("decided_by", UUID(as_uuid=True)),
        sa.UniqueConstraint("employee_profile_id", "key", name="uq_known_network"),
    )
    op.execute("ALTER TABLE known_networks ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE known_networks FORCE ROW LEVEL SECURITY")
    op.execute("""CREATE POLICY tenant_isolation ON known_networks
        USING (organization_id = nullif(current_setting('app.current_org', true), '')::uuid)
        WITH CHECK (organization_id = nullif(current_setting('app.current_org', true), '')::uuid)""")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON known_networks TO vc_app, vc_platform")


def downgrade() -> None:
    op.drop_table("known_networks")
    for c in ("flags", "network_name", "network", "country", "ip", "device_id"):
        op.drop_column("attendance_sessions", c)
    op.drop_column("enrollment_codes", "device_status")
    for c in ("approved_by", "approved_at", "kind"):
        op.drop_column("devices", c)
