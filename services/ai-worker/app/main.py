from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException

from app.config import Settings
from app.worker import AiWorkerService

settings = Settings()  # type: ignore[call-arg]
logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("tenderly.ai_worker.api")
worker_service = AiWorkerService(settings)


async def _poll_loop(stop_event: asyncio.Event) -> None:
    logger.info(
        "Started Python AI worker loop (%s, ai_mode=%s, model=%s)",
        worker_service.worker_id,
        settings.ai_mode,
        settings.openai_model,
    )
    while not stop_event.is_set():
        try:
            await asyncio.to_thread(worker_service.process_next_batch)
        except Exception as exc:
            logger.warning("AI worker polling cycle error: %s", type(exc).__name__)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=settings.worker_poll_interval_seconds)
        except TimeoutError:
            continue


@asynccontextmanager
async def lifespan(_app: FastAPI):
    stop_event = asyncio.Event()
    task: asyncio.Task[None] | None = None
    if settings.worker_enabled:
        task = asyncio.create_task(_poll_loop(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        if task is not None:
            await task


app = FastAPI(
    title="Tenderly AI Worker (Internal)",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok", "workerId": worker_service.worker_id}


@app.get("/health/ready")
def health_ready() -> dict[str, str]:
    try:
        return worker_service.check_readiness()
    except Exception as exc:
        raise HTTPException(
            status_code=503, detail=f"Dependency not ready: {type(exc).__name__}"
        ) from exc


@app.get("/metrics")
def metrics() -> dict[str, object]:
    return worker_service.get_metrics()
