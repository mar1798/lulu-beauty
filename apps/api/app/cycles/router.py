import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, require_admin
from app.cycles.models import CycleStatus, OrderCycle
from app.cycles.scheduler_service import CycleSchedulerService
from app.cycles.schemas import (
    CycleCreateRequest,
    CycleDeletionResponse,
    CycleUpdateRequest,
    OrderCycleResponse,
)
from app.cycles.service import (
    ActiveCycleExistsError,
    CycleAlreadyClosedError,
    CycleClosedRecentlyError,
    CycleHasOrdersError,
    CycleNotClosedError,
    CycleNotFoundError,
    CycleOrdersChangedError,
    CyclesService,
    PastDeadlineError,
)
from app.db import get_session
from app.telegram.notify import (
    notify_cycle_closed,
    notify_cycle_closed_in_background,
    notify_cycle_deadline_changed,
    notify_cycle_opened,
)

router = APIRouter(tags=["cycles"])


def _cycle_response(cycle: OrderCycle) -> OrderCycleResponse:
    return OrderCycleResponse(
        id=cycle.id,
        deadline_at=cycle.deadline_at,
        label=cycle.label,
        status=cycle.status,
        reminder_sent_at=cycle.reminder_sent_at,
        final_reminder_sent_at=cycle.final_reminder_sent_at,
        closed_at=cycle.closed_at,
    )


@router.get("/cycles/active", response_model=OrderCycleResponse)
async def get_active_cycle(session: AsyncSession = Depends(get_session)) -> OrderCycleResponse:
    cycle = await CyclesService(session).get_active_cycle()
    if cycle is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no_active_cycle")
    return _cycle_response(cycle)


@router.get("/admin/cycles", response_model=list[OrderCycleResponse])
async def list_cycles(
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[OrderCycleResponse]:
    cycles = await CyclesService(session).list()
    return [_cycle_response(cycle) for cycle in cycles]


@router.post(
    "/admin/cycles", response_model=OrderCycleResponse, status_code=status.HTTP_201_CREATED
)
async def create_cycle(
    body: CycleCreateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> OrderCycleResponse:
    try:
        cycle = await CyclesService(session).create(body.deadline_at, body.label)
    except PastDeadlineError as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "deadline_must_be_future"
        ) from error
    except ActiveCycleExistsError as error:
        # Not a race but a rule: one cycle collects at a time (see ActiveCycleExistsError).
        raise HTTPException(status.HTTP_409_CONFLICT, "active_cycle_exists") from error

    await session.commit()
    # In the background, and with its own session: the announcement is a throttled
    # fan-out over every linked customer, and the owner shouldn't sit through it to find
    # out whether their cycle was created.
    background_tasks.add_task(notify_cycle_opened, cycle.id)
    return _cycle_response(cycle)


@router.patch("/admin/cycles/{cycle_id}", response_model=OrderCycleResponse)
async def update_cycle(
    cycle_id: uuid.UUID,
    body: CycleUpdateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> OrderCycleResponse:
    updates = body.model_dump(exclude_unset=True)
    service = CyclesService(session)

    # Read before the update, not after: the row is about to hold the new deadline, and
    # the notification below is about the difference between the two.
    existing = await service.get(cycle_id)
    previous_deadline_at = existing.deadline_at if existing is not None else None
    was_closed = existing is not None and existing.status is CycleStatus.CLOSED

    try:
        cycle = await service.update(cycle_id, updates)
    except CycleNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "cycle_not_found") from error
    except PastDeadlineError as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "deadline_must_be_future"
        ) from error
    except ActiveCycleExistsError as error:
        # Reopening a finished cycle while another one is collecting — the same 409 (and
        # the same message) creating a second cycle gets, because it is the same rule.
        raise HTTPException(status.HTTP_409_CONFLICT, "active_cycle_exists") from error

    response = _cycle_response(cycle)
    await session.commit()

    # A reopened cycle is announced, not reported as a moved deadline: the shop at large
    # has heard nothing about it — `update()` clears `announced_at` for exactly this — and
    # "дедлайн перенесён" would reach only the handful of people already inside a cycle
    # everyone else doesn't know is collecting again. One message, not both.
    reopened = was_closed and cycle.status is not CycleStatus.CLOSED
    if reopened:
        background_tasks.add_task(notify_cycle_opened, cycle.id)
    # Only a moved deadline, and only on a cycle that is still collecting: renaming one
    # changes nothing for the customer, and a past cycle's date is bookkeeping. Same
    # background fan-out as the opening announcement, for the same reason.
    elif (
        previous_deadline_at is not None
        and cycle.deadline_at != previous_deadline_at
        and cycle.status is not CycleStatus.CLOSED
    ):
        background_tasks.add_task(notify_cycle_deadline_changed, cycle.id, previous_deadline_at)

    return response


@router.post("/admin/cycles/{cycle_id}/close", response_model=OrderCycleResponse)
async def close_cycle(
    cycle_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> OrderCycleResponse:
    """Closes a cycle early — everything the deadline would have done, on demand.

    The owner's tally goes out after the commit and *in this request*: the owner pressed
    the button and is looking at the answer, and the tally is what they pressed it for.
    The customer broadcasts are a throttled fan-out and go to the background — waiting
    on them kept the button spinning for half a minute on a phone.
    """
    service = CycleSchedulerService(session)
    try:
        closure = await service.close_now(cycle_id)
    except CycleNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "cycle_not_found") from error
    except CycleAlreadyClosedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cycle_already_closed") from error

    response = _cycle_response(closure.cycle)
    await session.commit()
    await notify_cycle_closed(
        session,
        closure.cycle,
        closure.orders_count,
        closure.total_cents,
        closure.certificates_cents,
        closure.paid_by_certificate_cents,
    )
    background_tasks.add_task(
        notify_cycle_closed_in_background, closure.cycle.id, closure.rescued_carts
    )
    return response


@router.get("/admin/cycles/{cycle_id}/deletion", response_model=CycleDeletionResponse)
async def get_cycle_deletion(
    cycle_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> CycleDeletionResponse:
    """What a delete would take: the owner's confirmation is built from this.

    Read before asking, so the dialog can name the number — and refuse outright when
    something in the cycle is still alive — instead of the delete surprising anyone.
    """
    service = CyclesService(session)
    if await service.get(cycle_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "cycle_not_found")
    deletion = await service.deletion(cycle_id)
    return CycleDeletionResponse(orders=deletion.orders, blocking_orders=deletion.blocking)


@router.delete("/admin/cycles/{cycle_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_cycle(
    cycle_id: uuid.UUID,
    expected_orders: int = Query(alias="expectedOrders", ge=0),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    """Removes a closed cycle with its leftover history — see `CyclesService.delete`.

    `expectedOrders` is the count the owner saw in the confirmation; a different count
    on the server is a 409 rather than a delete of something nobody agreed to. Nobody is
    notified: by the rules there, nothing left in the cycle is anyone's open business.
    """
    try:
        await CyclesService(session).delete(cycle_id, expected_orders=expected_orders)
    except CycleNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "cycle_not_found") from error
    except CycleNotClosedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cycle_not_closed") from error
    except CycleClosedRecentlyError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cycle_closed_recently") from error
    except CycleHasOrdersError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cycle_has_orders") from error
    except CycleOrdersChangedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cycle_orders_changed") from error

    await session.commit()
