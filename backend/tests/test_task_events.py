import asyncio

from backend.app.tasks.events import TaskEventBroker


def test_task_event_broker_delivers_only_to_the_target_user() -> None:
    async def run() -> None:
        broker = TaskEventBroker()
        async with (
            broker.subscribe(10) as target_queue,
            broker.subscribe(20) as other_queue,
        ):
            published = broker.publish("receipt_job.updated", user_id=10, payload={"job_id": 7})
            delivered = await asyncio.wait_for(target_queue.get(), timeout=1)

            assert delivered == published
            assert other_queue.empty()

    asyncio.run(run())


def test_task_event_broker_replays_events_after_last_event_id() -> None:
    async def run() -> None:
        broker = TaskEventBroker()
        first = broker.publish("receipt_job.updated", user_id=10, payload={"job_id": 1})
        second = broker.publish("receipt_job.updated", user_id=10, payload={"job_id": 2})
        broker.publish("receipt_job.updated", user_id=20, payload={"job_id": 3})

        async with broker.subscribe(10, last_event_id=first.id) as queue:
            assert await asyncio.wait_for(queue.get(), timeout=1) == second
            assert queue.empty()

    asyncio.run(run())
