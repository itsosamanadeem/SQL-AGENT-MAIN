"""Add organization invitations.

Revision ID: b73d4c8f2a12
Revises: a41c9e2d7b10
Create Date: 2026-07-29 14:00:00+00:00
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "b73d4c8f2a12"
down_revision = "a41c9e2d7b10"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organization_invitations",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("invited_by_user_id", sa.String(), nullable=False),
        sa.Column("accepted_by_user_id", sa.String(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["accepted_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["invited_by_user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_org_invitations_org_email", "organization_invitations", ["organization_id", "email"])
    op.create_index("ix_org_invitations_org_status", "organization_invitations", ["organization_id", "accepted_at", "revoked_at"])
    op.create_index("ix_org_invitations_token_hash", "organization_invitations", ["token_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_org_invitations_token_hash", table_name="organization_invitations")
    op.drop_index("ix_org_invitations_org_status", table_name="organization_invitations")
    op.drop_index("ix_org_invitations_org_email", table_name="organization_invitations")
    op.drop_table("organization_invitations")
