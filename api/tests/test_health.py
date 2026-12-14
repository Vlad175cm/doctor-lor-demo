from sqlalchemy.exc import SQLAlchemyError

from app.db import engine, get_db
from app.main import app


class BrokenSession:
    def execute(self, *args, **kwargs):
        raise SQLAlchemyError("database is down")


def test_engine_hides_bound_parameters():
    """Error-логи не должны печатать ПДн из bind-параметров."""
    assert engine.hide_parameters is True


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "db": "ok"}


def test_health_degraded_when_db_fails(client):
    def broken_db():
        yield BrokenSession()

    app.dependency_overrides[get_db] = broken_db

    response = client.get("/health")

    assert response.status_code == 503
    assert response.json() == {"status": "degraded", "db": "error"}
