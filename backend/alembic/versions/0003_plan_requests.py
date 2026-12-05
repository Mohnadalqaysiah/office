"""plan change requests approved by the platform admin

Revision ID: 0003
Revises: 0002
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision: str = '0003'
down_revision: Union[str, Sequence[str], None] = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("subscriptions", sa.Column("requested_plan_id", UUID(as_uuid=True), sa.ForeignKey("subscription_plans.id"), nullable=True))
    op.add_column("subscriptions", sa.Column("requested_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("subscriptions", sa.Column("request_note", sa.String(300), nullable=True))


def downgrade() -> None:
    op.drop_column("subscriptions", "request_note")
    op.drop_column("subscriptions", "requested_at")
    op.drop_column("subscriptions", "requested_plan_id")
