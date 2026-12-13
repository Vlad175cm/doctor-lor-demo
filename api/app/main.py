from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .routers.public import router as public_router

# Fail fast при старте: в production SQLite/dev-токены недопустимы.
settings.validate_runtime()

app = FastAPI(title="Doctor Lor API", version="0.1.0")
app.include_router(public_router)


@app.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        return JSONResponse(
            status_code=503, content={"status": "degraded", "db": "error"}
        )
    return {"status": "ok", "db": "ok"}
