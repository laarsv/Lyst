"""One revocable invitation per list, independent of public sharing."""
import sqlalchemy as sa
from alembic import op

revision = "0037"
down_revision = "0036"


def upgrade() -> None:
    op.add_column("lists", sa.Column("join_token", sa.String(64)))
    op.add_column("lists", sa.Column("join_permission", sa.String(4)))
    op.add_column("lists", sa.Column("join_expires_at", sa.DateTime(timezone=True)))
    op.create_unique_constraint("uq_list_join_token", "lists", ["join_token"])


def downgrade() -> None:
    op.drop_column("lists", "join_token")
    op.drop_column("lists", "join_permission")
    op.drop_column("lists", "join_expires_at")
