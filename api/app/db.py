from collections.abc import Generator

import sqlalchemy as sa
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    metadata = sa.MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


def _engine_kwargs(url: str) -> dict:
    # hide_parameters=True: при ошибке SQLAlchemy не печатает в лог
    # связанные значения (телефон, ФИО и другие ПДн).
    kwargs: dict = {"pool_pre_ping": True, "hide_parameters": True}
    if url.startswith("sqlite"):
        # SQLite по умолчанию запрещает соединение из чужого потока.
        kwargs["connect_args"] = {"check_same_thread": False}
    return kwargs


engine = sa.create_engine(settings.database_url, **_engine_kwargs(settings.database_url))
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """Зависимость FastAPI: сессия БД на время запроса."""
    with SessionLocal() as session:
        yield session
