"""Add MDM governance snapshot, soft-delete flag and PM supplementary notes on projects."""

import sqlalchemy as sa

from alembic import op

revision = "034"
down_revision = "033"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if not insp.has_table("projects"):
        return
    cols = {c["name"] for c in insp.get_columns("projects")}
    if "pm_notes" not in cols:
        op.add_column("projects", sa.Column("pm_notes", sa.Text(), nullable=True))
    if "mdm_info" not in cols:
        op.add_column("projects", sa.Column("mdm_info", sa.JSON(), nullable=True))
    if "mdm_deleted" not in cols:
        op.add_column(
            "projects",
            sa.Column("mdm_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade():
    pass
