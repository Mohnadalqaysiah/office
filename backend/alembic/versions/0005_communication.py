"""chat, voice meeting rooms, per-person permission grants, mobile presence

Revision ID: 0005
Revises: 0004
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '0005'
down_revision: Union[str, Sequence[str], None] = '0004'
branch_labels = None
depends_on = None

NEW_TABLES = ("membership_permissions", "conversations", "conversation_members", "messages", "meeting_rooms")


def _org_fk():
    return sa.Column("organization_id", UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)


def upgrade() -> None:
    conn = op.get_bind()
    from app.catalog import PERMISSIONS, SYSTEM_ROLES
    # new permissions + system-role defaults (idempotent: 0002 already inserted them on a fresh database)
    for k, sc in PERMISSIONS.items():
        conn.execute(sa.text("INSERT INTO permissions(key, scope, description) VALUES (:k,:s,'') ON CONFLICT (key) DO NOTHING"), {"k": k, "s": sc})
    for key, (_, _, _, perms, dept) in SYSTEM_ROLES.items():
        rid = conn.execute(sa.text("SELECT id FROM roles WHERE key=:k AND organization_id IS NULL"), {"k": key}).scalar()
        for p in perms:
            conn.execute(sa.text("INSERT INTO role_permissions(role_id, permission_key, department_scoped) VALUES (:r,:p,:d) "
                                 "ON CONFLICT DO NOTHING"), {"r": rid, "p": p, "d": p in dept})

    op.add_column("presence_states", sa.Column("mobile", sa.Boolean, nullable=False, server_default=sa.false()))
    op.add_column("presence_states", sa.Column("confirmed_at", sa.DateTime(timezone=True)))

    op.create_table("membership_permissions",
                    sa.Column("membership_id", UUID(as_uuid=True), sa.ForeignKey("organization_memberships.id", ondelete="CASCADE"), primary_key=True),
                    sa.Column("permission_key", sa.String(64), sa.ForeignKey("permissions.key"), primary_key=True),
                    _org_fk(), sa.Column("granted", sa.Boolean, nullable=False, server_default=sa.true()),
                    sa.Column("set_by", UUID(as_uuid=True)), sa.Column("set_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_table("conversations",
                    sa.Column("id", UUID(as_uuid=True), primary_key=True), _org_fk(),
                    sa.Column("kind", sa.String(8), nullable=False), sa.Column("title", sa.String(120)),
                    sa.Column("department_id", UUID(as_uuid=True)), sa.Column("direct_key", sa.String(80)),
                    sa.Column("created_by", UUID(as_uuid=True)), sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
                    sa.Column("last_message_at", sa.DateTime(timezone=True)),
                    sa.UniqueConstraint("organization_id", "direct_key", name="uq_direct_conversation"),
                    sa.UniqueConstraint("organization_id", "kind", "department_id", name="uq_team_conversation"))
    # the company-wide channel has department_id NULL: unique per organization
    op.execute("CREATE UNIQUE INDEX uq_company_channel ON conversations (organization_id) WHERE kind = 'TEAM' AND department_id IS NULL")
    op.create_table("conversation_members",
                    sa.Column("conversation_id", UUID(as_uuid=True), sa.ForeignKey("conversations.id", ondelete="CASCADE"), primary_key=True),
                    sa.Column("membership_id", UUID(as_uuid=True), sa.ForeignKey("organization_memberships.id", ondelete="CASCADE"), primary_key=True),
                    _org_fk(), sa.Column("last_read_at", sa.DateTime(timezone=True)),
                    sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_table("messages",
                    sa.Column("id", UUID(as_uuid=True), primary_key=True), _org_fk(),
                    sa.Column("conversation_id", UUID(as_uuid=True), sa.ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False),
                    sa.Column("sender_id", UUID(as_uuid=True)), sa.Column("kind", sa.String(8), nullable=False, server_default="TEXT"),
                    sa.Column("body", sa.Text, nullable=False), sa.Column("data", JSONB, nullable=False, server_default="{}"),
                    sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
                    sa.Column("deleted_at", sa.DateTime(timezone=True)))
    op.create_index("ix_messages_conv_created", "messages", ["conversation_id", "created_at"])
    op.create_table("meeting_rooms",
                    sa.Column("id", UUID(as_uuid=True), primary_key=True), _org_fk(),
                    sa.Column("name", sa.String(80), nullable=False), sa.Column("department_id", UUID(as_uuid=True)),
                    sa.Column("created_by", UUID(as_uuid=True)), sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
                    sa.Column("archived", sa.Boolean, nullable=False, server_default=sa.false()))
    for t in NEW_TABLES:
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")
        op.execute(f"""CREATE POLICY tenant_isolation ON {t}
            USING (organization_id = nullif(current_setting('app.current_org', true), '')::uuid)
            WITH CHECK (organization_id = nullif(current_setting('app.current_org', true), '')::uuid)""")
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO vc_app, vc_platform")


def downgrade() -> None:
    for t in reversed(NEW_TABLES):
        op.drop_table(t)
    op.drop_column("presence_states", "confirmed_at")
    op.drop_column("presence_states", "mobile")
