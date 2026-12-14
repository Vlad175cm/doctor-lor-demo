"""consent granted, appointment price snapshot, unique exception date

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-13 19:30:00.000000
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = '0002'
down_revision: str | Sequence[str] | None = '0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # ВАЖНО: на SQLite batch_alter_table пересоздаёт таблицу и копирует
    # только уже существующие колонки. Поэтому NOT NULL нельзя ставить в
    # одном batch с добавлением колонки: INSERT ... SELECT не увидит новую
    # колонку. Порядок для каждой таблицы: добавить nullable -> заполнить ->
    # отдельным batch сделать NOT NULL.

    # Раньше строка означала согласие; для существующих строк granted=True.
    op.add_column('consent_logs', sa.Column('granted', sa.Boolean(), nullable=True))
    # TRUE вместо 1: PostgreSQL не приводит integer к boolean в UPDATE.
    op.execute(sa.text('UPDATE consent_logs SET granted = TRUE WHERE granted IS NULL'))
    with op.batch_alter_table('consent_logs', schema=None) as batch_op:
        batch_op.alter_column(
            'granted', existing_type=sa.Boolean(), nullable=False
        )

    # Снимок цены и длительности: старые записи получают значения из
    # связанной услуги, а если услуга уже удалена — 0.
    op.add_column(
        'appointments',
        sa.Column('price_at_booking', sa.Numeric(precision=10, scale=2), nullable=True),
    )
    op.add_column(
        'appointments',
        sa.Column('duration_min_at_booking', sa.Integer(), nullable=True),
    )
    op.execute(
        sa.text(
            """
            UPDATE appointments
            SET price_at_booking = COALESCE(
                    (SELECT services.price
                     FROM services
                     WHERE services.id = appointments.service_id),
                    0
                ),
                duration_min_at_booking = COALESCE(
                    (SELECT services.duration_min
                     FROM services
                     WHERE services.id = appointments.service_id),
                    0
                )
            WHERE price_at_booking IS NULL
               OR duration_min_at_booking IS NULL
            """
        )
    )
    with op.batch_alter_table('appointments', schema=None) as batch_op:
        batch_op.alter_column(
            'price_at_booking',
            existing_type=sa.Numeric(precision=10, scale=2),
            nullable=False,
        )
        batch_op.alter_column(
            'duration_min_at_booking',
            existing_type=sa.Integer(),
            nullable=False,
        )

    # Одна дата — одно исключение: убирает «первое исключение выигрывает».
    # Перед уникальным ограничением удаляем дубликаты. Закрытый день важнее
    # открытого: если на дату есть закрытая строка, оставляем закрытую с
    # минимальным id, иначе — открытую с минимальным id. SQL одинаково
    # работает на SQLite и PostgreSQL.
    op.execute(
        sa.text(
            """
            DELETE FROM schedule_exceptions
            WHERE id NOT IN (
                SELECT COALESCE(
                    MIN(CASE WHEN is_closed THEN id END),
                    MIN(id)
                )
                FROM schedule_exceptions
                GROUP BY date
            )
            """
        )
    )
    with op.batch_alter_table('schedule_exceptions', schema=None) as batch_op:
        batch_op.create_unique_constraint('uq_schedule_exceptions_date', ['date'])


def downgrade() -> None:
    with op.batch_alter_table('schedule_exceptions', schema=None) as batch_op:
        batch_op.drop_constraint('uq_schedule_exceptions_date', type_='unique')

    with op.batch_alter_table('appointments', schema=None) as batch_op:
        batch_op.drop_column('duration_min_at_booking')
        batch_op.drop_column('price_at_booking')

    with op.batch_alter_table('consent_logs', schema=None) as batch_op:
        batch_op.drop_column('granted')
