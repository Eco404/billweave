from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import RLock
from typing import Any


@dataclass(frozen=True)
class TaskEvent:
    id: int
    event_type: str
    user_id: int
    payload: dict[str, Any]
    created_at: datetime

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.event_type,
            "created_at": self.created_at.isoformat().replace("+00:00", "Z"),
            "payload": self.payload,
        }


@dataclass(frozen=True)
class _Subscriber:
    user_id: int
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[TaskEvent]


class TaskEventBroker:
    def __init__(self, *, history_size: int = 200, subscriber_queue_size: int = 100) -> None:
        self._events: deque[TaskEvent] = deque(maxlen=history_size)
        self._subscriber_queue_size = subscriber_queue_size
        self._subscribers: dict[int, _Subscriber] = {}
        self._next_event_id = 1
        self._next_subscriber_id = 1
        self._lock = RLock()

    def publish(self, event_type: str, *, user_id: int, payload: dict[str, Any]) -> TaskEvent:
        with self._lock:
            event = TaskEvent(
                id=self._next_event_id,
                event_type=event_type,
                user_id=user_id,
                payload=dict(payload),
                created_at=datetime.now(timezone.utc),
            )
            self._next_event_id += 1
            self._events.append(event)
            subscribers = tuple(
                subscriber
                for subscriber in self._subscribers.values()
                if subscriber.user_id == user_id
            )

        for subscriber in subscribers:
            try:
                subscriber.loop.call_soon_threadsafe(self._enqueue, subscriber.queue, event)
            except RuntimeError:
                continue
        return event

    @asynccontextmanager
    async def subscribe(
        self,
        user_id: int,
        *,
        last_event_id: int | None = None,
    ) -> AsyncIterator[asyncio.Queue[TaskEvent]]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[TaskEvent] = asyncio.Queue(maxsize=self._subscriber_queue_size)
        with self._lock:
            subscriber_id = self._next_subscriber_id
            self._next_subscriber_id += 1
            self._subscribers[subscriber_id] = _Subscriber(user_id=user_id, loop=loop, queue=queue)
            replay_events = (
                tuple(event for event in self._events if event.user_id == user_id and event.id > last_event_id)
                if last_event_id is not None
                else ()
            )

        for event in replay_events:
            self._enqueue(queue, event)

        try:
            yield queue
        finally:
            with self._lock:
                self._subscribers.pop(subscriber_id, None)

    @staticmethod
    def _enqueue(queue: asyncio.Queue[TaskEvent], event: TaskEvent) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        queue.put_nowait(event)


task_event_broker = TaskEventBroker()
