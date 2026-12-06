"""public contact form messages

Revision ID: 0006
Revises: 0005
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision: str = '0006'
down_revision: Union[str, Sequence[str], None] = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("contact_messages",
                    sa.Column("id", UUID(as_uuid=True), primary_key=True),
                    sa.Column("name", sa.String(120), nullable=False), sa.Column("email", sa.String(254), nullable=False),
                    sa.Column("phone", sa.String(40)), sa.Column("company", sa.String(160)),
                    sa.Column("topic", sa.String(20), nullable=False, server_default="GENERAL"),
                    sa.Column("message", sa.Text, nullable=False), sa.Column("status", sa.String(10), nullable=False, server_default="NEW"),
                    sa.Column("ip", sa.String(64)),
                    sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_contact_created", "contact_messages", ["created_at"])
    # platform data: only the privileged role reads/writes it (the tenant role vc_app gets nothing)
    op.execute("GRANT SELECT, INSERT, UPDATE ON contact_messages TO vc_platform")


def downgrade() -> None:
    op.drop_table("contact_messages")
