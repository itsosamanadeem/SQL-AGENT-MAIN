"""Add organization database connections.

Revision ID: a41c9e2d7b10
Revises: 9132beefb731
Create Date: 2026-07-29 13:00:00+00:00
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "a41c9e2d7b10"
down_revision = "9132beefb731"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organization_database_connections",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("database_type", sa.String(length=32), nullable=False),
        sa.Column("host", sa.String(length=255), nullable=False),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("database_name", sa.String(length=160), nullable=False),
        sa.Column("username", sa.String(length=160), nullable=False),
        sa.Column("encrypted_password", sa.Text(), nullable=False),
        sa.Column("driver", sa.String(length=120), nullable=False),
        sa.Column("encrypt", sa.String(length=12), nullable=False),
        sa.Column("trust_server_certificate", sa.String(length=12), nullable=False),
        sa.Column("default_schema", sa.String(length=128), nullable=False),
        sa.Column("allowed_views", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("last_tested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_test_status", sa.String(length=32), nullable=True),
        sa.Column("last_test_error", sa.Text(), nullable=True),
        sa.Column("created_by_user_id", sa.String(), nullable=False),
        sa.Column("updated_by_user_id", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "name", name="uq_org_database_connection_name"),
    )
    op.create_index(
        "ix_org_db_connections_created_by",
        "organization_database_connections",
        ["created_by_user_id"],
    )
    op.create_index(
        "ix_org_db_connections_org_active",
        "organization_database_connections",
        ["organization_id", "is_active"],
    )


def downgrade() -> None:
    op.drop_index("ix_org_db_connections_org_active", table_name="organization_database_connections")
    op.drop_index("ix_org_db_connections_created_by", table_name="organization_database_connections")
    op.drop_table("organization_database_connections")
