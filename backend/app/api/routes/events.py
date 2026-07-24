from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from backend.app.api.deps import CurrentUser
from backend.app.tasks.events import TaskEvent, task_event_broker


router = APIRouter()
HEARTBEAT_SECONDS = 20


def _parse_last_event_id(value: str | None) -> int | None:
    if not value:
        return None
    try:
        parsed = int(value)
    except ValueError:
        return None
    return parsed if parsed >= 0 else None


def _format_sse_event(event: TaskEvent) -> str:
    payload = json.dumps(event.to_public_dict(), ensure_ascii=False, separators=(",", ":"))
    return f"id: {event.id}\nevent: {event.event_type}\ndata: {payload}\n\n"


@router.get("/events")
async def stream_task_events(request: Request, current_user: CurrentUser) -> StreamingResponse:
    last_event_id = _parse_last_event_id(request.headers.get("last-event-id"))

    async def event_stream():  # type: ignore[no-untyped-def]
        async with task_event_broker.subscribe(current_user.id, last_event_id=last_event_id) as queue:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=HEARTBEAT_SECONDS)
                except TimeoutError:
                    yield ": heartbeat\n\n"
                    continue
                yield _format_sse_event(event)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )
