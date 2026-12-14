"""Внутренний rate-limit для gate.

Контракт Next.js: ``POST /internal/attempts`` с ``X-Internal-Token`` и
телом ``{ip_hash, kind, success}`` всегда отвечает 200
``{"allowed": bool}``. Блок — это решение политики, а не ошибка
транспорта, поэтому 429 здесь не используется. ``ip_hash`` уже
посчитан на стороне web keyed-хешем, API его не пересчитывает.

Пять неудач за 10 минут разрешены, шестая возвращает ``allowed=false``.
Успех очищает прошлые неудачи и сам счётчик не увеличивает.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StrictBool
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import require_internal
from ..models import LoginKind
from ..security import record_login_attempt

router = APIRouter(
    prefix="/internal",
    tags=["internal"],
    dependencies=[Depends(require_internal)],
)


class AttemptRequest(BaseModel):
    ip_hash: str = Field(min_length=1, max_length=64)
    kind: LoginKind
    success: StrictBool


class AttemptResponse(BaseModel):
    allowed: bool


@router.post("/attempts", response_model=AttemptResponse)
def record_attempt(
    payload: AttemptRequest, db: Session = Depends(get_db)
) -> AttemptResponse:
    allowed = record_login_attempt(
        db, payload.ip_hash, payload.kind, payload.success
    )
    db.commit()
    return AttemptResponse(allowed=allowed)
