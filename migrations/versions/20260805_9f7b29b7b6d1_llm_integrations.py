"""Add organization LLM integrations

Revision ID: 9f7b29b7b6d1
Revises: 406bcf13dcef
Create Date: 2026-08-05 12:00:00.000000+00:00
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "9f7b29b7b6d1"
down_revision = "406bcf13dcef"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organization_llm_integrations",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("model", sa.String(length=160), nullable=False),
        sa.Column("encrypted_api_key", sa.Text(), nullable=True),
        sa.Column("base_url", sa.String(length=512), nullable=True),
        sa.Column("temperature", sa.String(length=32), nullable=False),
        sa.Column("max_tokens", sa.Integer(), nullable=True),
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
        sa.UniqueConstraint("organization_id", "name", name="uq_org_llm_integration_name"),
    )
    op.create_index(
        "ix_org_llm_integrations_created_by",
        "organization_llm_integrations",
        ["created_by_user_id"],
        unique=False,
    )
    op.create_index(
        "ix_org_llm_integrations_org_active",
        "organization_llm_integrations",
        ["organization_id", "is_active"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_org_llm_integrations_org_active", table_name="organization_llm_integrations")
    op.drop_index("ix_org_llm_integrations_created_by", table_name="organization_llm_integrations")
    op.drop_table("organization_llm_integrations")
