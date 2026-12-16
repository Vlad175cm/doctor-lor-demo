"""telegram bindings, notification delivery fields and enum values

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-16 16:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHANNEL_OLD = (
    "ck_notification_logs_notification_channel",
    "channel IN ('sms', 'email', 'max')",
)
_CHANNEL_NEW = (
    "ck_notification_logs_notification_channel",
    "channel IN ('sms', 'email', 'max', 'telegram')",
)
_KIND_OLD = (
    "ck_notification_logs_notification_kind",
    "kind IN ('confirmation', 'reminder_24h', 'reminder_1h')",
)
_KIND_NEW = (
    "ck_notification_logs_notification_kind",
    "kind IN ('confirmation', 'reminder_24h', 'reminder_1h', 'admin_new_booking')",
)
_STATUS_OLD = (
    "ck_notification_logs_notification_status",
    "status IN ('mock_planned', 'mock_sent', 'skipped')",
)
_STATUS_NEW = (
    "ck_notification_logs_notification_status",
    "status IN ('mock_planned', 'mock_sent', 'skipped', 'planned', 'sending', 'sent', 'failed')",
)
_CONSENT_OLD = (
    "ck_consent_logs_consent_type",
    "consent_type IN ('pd', 'reminders')",
)
_CONSENT_NEW = (
    "ck_consent_logs_consent_type",
    "consent_type IN ('pd', 'reminders', 'telegram')",
)

_NOTIFICATION_COLUMNS = (
    "recipient_chat_id",
    "sent_at",
    "failed_at",
    "locked_at",
    "attempts",
    "provider_message_id",
    "error",
)


def _is_sqlite() -> bool:
    return op.get_bind().dialect.name == "sqlite"


def _replace_checks(
    table: str,
    old_constraints: list[tuple[str, str]],
    new_constraints: list[tuple[str, str]],
) -> None:
    """Меняет CHECK-ограничения на SQLite (batch) и PostgreSQL (ALTER)."""
    if _is_sqlite():
        with op.batch_alter_table(table, schema=None) as batch_op:
            for name, _ in old_constraints:
                batch_op.drop_constraint(op.f(name), type_="check")
            for name, condition in new_constraints:
                batch_op.create_check_constraint(op.f(name), condition)
        return

    for name, _ in old_constraints:
        op.drop_constraint(op.f(name), table, type_="check")
    for name, condition in new_constraints:
        op.create_check_constraint(op.f(name), table, condition)


def upgrade() -> None:
    op.create_table(
        "telegram_bindings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("chat_id", sa.BigInteger(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=True),
        sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consent_granted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "consent_document_version", sa.String(length=50), nullable=False
        ),
        sa.Column("consent_ip_hash", sa.String(length=64), nullable=True),
        sa.Column("consent_user_agent", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_telegram_bindings")),
        sa.UniqueConstraint("phone", name=op.f("uq_telegram_bindings_phone")),
        sa.UniqueConstraint(
            "token_hash", name=op.f("uq_telegram_bindings_token_hash")
        ),
    )
    op.create_index(
        op.f("ix_telegram_bindings_chat_id"),
        "telegram_bindings",
        ["chat_id"],
        unique=False,
    )

    op.add_column(
        "notification_logs",
        sa.Column("recipient_chat_id", sa.BigInteger(), nullable=True),
    )
    op.add_column(
        "notification_logs",
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "notification_logs",
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "notification_logs",
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "notification_logs",
        sa.Column(
            "attempts",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )
    op.add_column(
        "notification_logs",
        sa.Column("provider_message_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "notification_logs",
        sa.Column("error", sa.String(length=500), nullable=True),
    )

    _replace_checks(
        "notification_logs",
        [_CHANNEL_OLD, _KIND_OLD, _STATUS_OLD],
        [_CHANNEL_NEW, _KIND_NEW, _STATUS_NEW],
    )
    _replace_checks("consent_logs", [_CONSENT_OLD], [_CONSENT_NEW])

    op.create_index(
        op.f("ix_notification_logs_status_scheduled_at"),
        "notification_logs",
        ["status", "scheduled_at"],
        unique=False,
    )


def downgrade() -> None:
    # Новые enum-значения не помещаются в старые CHECK: убираем только
    # строки с ними, старые mock-строки и согласия сохраняем.
    op.execute(
        sa.text(
            """
            DELETE FROM notification_logs
            WHERE channel = 'telegram'
               OR kind = 'admin_new_booking'
               OR status NOT IN ('mock_planned', 'mock_sent', 'skipped')
            """
        )
    )
    op.execute(
        sa.text("DELETE FROM consent_logs WHERE consent_type = 'telegram'")
    )

    op.drop_index(
        op.f("ix_notification_logs_status_scheduled_at"),
        table_name="notification_logs",
    )
    _replace_checks(
        "notification_logs",
        [_CHANNEL_NEW, _KIND_NEW, _STATUS_NEW],
        [_CHANNEL_OLD, _KIND_OLD, _STATUS_OLD],
    )
    _replace_checks("consent_logs", [_CONSENT_NEW], [_CONSENT_OLD])

    if _is_sqlite():
        with op.batch_alter_table("notification_logs", schema=None) as batch_op:
            for column in reversed(_NOTIFICATION_COLUMNS):
                batch_op.drop_column(column)
    else:
        for column in reversed(_NOTIFICATION_COLUMNS):
            op.drop_column("notification_logs", column)

    op.drop_index(
        op.f("ix_telegram_bindings_chat_id"), table_name="telegram_bindings"
    )
    op.drop_table("telegram_bindings")
