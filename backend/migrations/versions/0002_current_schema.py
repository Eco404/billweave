"""Migrate the legacy database to the current schema.

Revision ID: 0002_current_schema
Revises: 0001_legacy_schema
Create Date: 2026-07-23

"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "0002_current_schema"
down_revision: str | Sequence[str] | None = "0001_legacy_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


locale_type = sa.Enum("ZH_CN", "EN_US", name="localecode", native_enum=False)
permission_group_type = sa.Enum(
    "SUPERADMIN",
    "ADMIN",
    "USER",
    name="permissiongroup",
    native_enum=False,
)


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(sa.Column("locale", locale_type, nullable=True))
        batch_op.add_column(sa.Column("permission_group", permission_group_type, nullable=True))

    op.execute("UPDATE users SET locale = 'ZH_CN' WHERE locale IS NULL")
    op.execute(
        "UPDATE users SET permission_group = "
        "CASE WHEN is_superadmin = 1 THEN 'SUPERADMIN' ELSE 'USER' END"
    )

    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column("locale", existing_type=locale_type, nullable=False)
        batch_op.alter_column(
            "permission_group",
            existing_type=permission_group_type,
            nullable=False,
        )
        batch_op.drop_column("is_superadmin")

    with op.batch_alter_table("expenses") as batch_op:
        batch_op.add_column(sa.Column("updated_by_user_id", sa.Integer(), nullable=True))

    op.execute(
        "UPDATE expenses SET note = title "
        "WHERE (note IS NULL OR TRIM(note) = '') "
        "AND title IS NOT NULL AND TRIM(title) <> ''"
    )
    op.execute("UPDATE expenses SET updated_by_user_id = created_by_user_id")

    with op.batch_alter_table("expenses") as batch_op:
        batch_op.alter_column("updated_by_user_id", existing_type=sa.Integer(), nullable=False)
        batch_op.create_foreign_key(
            "fk_expenses_updated_by_user_id_users",
            "users",
            ["updated_by_user_id"],
            ["id"],
        )
        batch_op.drop_column("title")

    op.drop_table("role_permissions")
    op.drop_table("user_group_roles")
    op.drop_table("user_group_members")
    op.drop_table("permissions")
    op.drop_table("roles")
    op.drop_table("user_groups")
    op.drop_table("runtime_schema_patches")


def downgrade() -> None:
    op.create_table(
        "permissions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_table(
        "roles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_table(
        "user_groups",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_table(
        "runtime_schema_patches",
        sa.Column("patch_id", sa.Text(), nullable=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("applied_at", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("patch_id"),
    )

    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(sa.Column("is_superadmin", sa.Boolean(), nullable=True))

    op.execute(
        "UPDATE users SET is_superadmin = "
        "CASE WHEN permission_group = 'SUPERADMIN' THEN 1 ELSE 0 END"
    )

    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column("is_superadmin", existing_type=sa.Boolean(), nullable=False)
        batch_op.drop_column("permission_group")
        batch_op.drop_column("locale")

    op.create_table(
        "role_permissions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("role_id", sa.Integer(), nullable=False),
        sa.Column("permission_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["permission_id"], ["permissions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["role_id"], ["roles.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("role_id", "permission_id", name="uq_role_permission"),
    )
    op.create_table(
        "user_group_members",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_group_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_group_id"], ["user_groups.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_group_id", "user_id", name="uq_group_member"),
    )
    op.create_table(
        "user_group_roles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_group_id", sa.Integer(), nullable=False),
        sa.Column("role_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["role_id"], ["roles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_group_id"], ["user_groups.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_group_id", "role_id", name="uq_group_role"),
    )

    with op.batch_alter_table("expenses") as batch_op:
        batch_op.add_column(sa.Column("title", sa.String(length=255), nullable=True))

    op.execute("UPDATE expenses SET title = COALESCE(note, merchant_name, '')")

    with op.batch_alter_table("expenses") as batch_op:
        batch_op.alter_column("title", existing_type=sa.String(length=255), nullable=False)
        batch_op.drop_constraint("fk_expenses_updated_by_user_id_users", type_="foreignkey")
        batch_op.drop_column("updated_by_user_id")
