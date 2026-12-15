import uuid
from collections.abc import Mapping
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import CurrentUser, get_current_user, require_admin, require_live_user
from app.auth.models import User
from app.catalog.service import ProductKindMismatchError
from app.certificates.redemption import CertificateError, OrderHasCertificateError
from app.certificates.service import CertificatePartiallyUsedError
from app.common.schemas import PageResponse
from app.db import get_session
from app.orders.discounts import line_discount_cents, order_totals
from app.orders.models import Order, OrderItem, OrderStatus
from app.orders.schemas import (
    AdminOrderCreateRequest,
    AdminOrderCycleResponse,
    AdminOrderDiscountPreviewResponse,
    AdminOrderDiscountRequest,
    AdminOrderEditRequest,
    AdminOrderMessageRequest,
    AdminOrderPageResponse,
    AdminOrderResponse,
    AdminOrdersSummary,
    CheckoutRequest,
    OrderCertificateRequest,
    OrderCertificateResponse,
    OrderEditPreviewRequest,
    OrderEditPreviewResponse,
    OrderItemAddRequest,
    OrderItemQuantityRequest,
    OrderItemResponse,
    OrderNoteUpdateRequest,
    OrderPromoCodeRequest,
    OrderResponse,
    OrderStatusUpdateRequest,
)
from app.orders.service import (
    CertificateLineFrozenError,
    CustomerNotFoundError,
    DiscountChange,
    DiscountExceedsTotalError,
    DiscountRoundsToZeroError,
    EmptyCartError,
    LastOrderItemError,
    LineNotDiscountableError,
    NoActiveCycleError,
    NoCycleForOrderError,
    OrderChangedError,
    OrderCycleUnavailableError,
    OrderDiscountNoRoomError,
    OrderFlags,
    OrderHasCertificatesError,
    OrderHasReceiptError,
    OrderItemNotFoundError,
    OrderNotDiscountableError,
    OrderNotEditableError,
    OrderNotFoundError,
    OrderNotRestorableError,
    OrdersService,
    OrderWithoutCycleError,
    ProductNotFoundError,
    ProductTags,
    StatusNotAssignableError,
    StatusTransitionError,
)
from app.payments.service import PaymentsService
from app.promotions.code_errors import PromoCodeError
from app.promotions.code_schemas import (
    OrderPromoCodeResponse,
    order_owner_code_response,
    order_promo_code_response,
)
from app.promotions.codes import PAID_STATUSES, OrderCodes
from app.promotions.order_schemas import (
    PromotionRefResponse,
    order_gift_responses,
    order_promotion_responses,
)
from app.telegram import recipients
from app.telegram.client import notifications_service
from app.telegram.notify import (
    notify_certificate_discount_lost,
    notify_certificates_issued,
    notify_discount_lost,
    notify_new_order,
    notify_order_cancelled_by_customer,
    notify_order_created_for_customer,
    notify_order_deleted,
    notify_order_discount,
    notify_order_edited,
    notify_order_status,
    notify_promo_codes_issued,
)
from app.telegram.service import Delivery

router = APIRouter(tags=["orders"])


_NO_TAGS = ProductTags(brand=None, category_name=None)


def _order_item(item: OrderItem, tags: ProductTags) -> OrderItemResponse:
    return OrderItemResponse(
        id=item.id,
        product_id=item.product_id,
        variant_id=item.variant_id,
        product_name=item.product_name,
        product_slug=item.product_slug,
        product_image_url=item.product_image_url,
        product_price_cents=item.product_price_cents,
        quantity=item.quantity,
        line_total_cents=item.product_price_cents * item.quantity,
        product_brand=tags.brand,
        product_category_name=tags.category_name,
        product_volume_ml=item.product_volume_ml,
        product_shade=item.product_shade,
        product_face_value_cents=item.product_face_value_cents,
        discount_kind=item.discount_kind,
        discount_value=item.discount_value,
        discount_note=item.discount_note,
        discount_cents=line_discount_cents(item),
    )


def _order_items(order: Order, tags: Mapping[uuid.UUID, ProductTags]) -> list[OrderItemResponse]:
    # A line whose product is gone for good (product_id NULL) has no labels, and still
    # renders off its own snapshot.
    return [
        _order_item(
            item,
            _NO_TAGS if item.product_id is None else tags.get(item.product_id, _NO_TAGS),
        )
        for item in order.items
    ]


# An order nobody may act on — the admin view, where none of these have a meaning.
_NO_ACTIONS = OrderFlags(
    is_editable=False, is_restorable=False, is_cancellable=False, pending_stage=None
)


def _used_code(
    order: Order, codes: OrderCodes | None, now: datetime
) -> OrderPromoCodeResponse | None:
    if codes is None:
        return None
    if codes.used is not None:
        return order_promo_code_response(codes.used, now)
    if codes.owner is not None:
        return order_owner_code_response(codes.owner, is_paid=order.status in PAID_STATUSES)
    return None


def _certificate(codes: OrderCodes | None) -> OrderCertificateResponse | None:
    held = codes.certificate if codes else None
    if held is None:
        return None
    return OrderCertificateResponse(code=held.code, amount_cents=held.amount_cents)


def _issued_codes(codes: OrderCodes | None, now: datetime) -> list[OrderPromoCodeResponse]:
    return [order_promo_code_response(code, now) for code in (codes.issued if codes else [])]


def _order_response(
    order: Order,
    tags: Mapping[uuid.UUID, ProductTags],
    flags: OrderFlags = _NO_ACTIONS,
    codes: OrderCodes | None = None,
) -> OrderResponse:
    totals = order_totals(order)
    now = datetime.now(UTC)
    return OrderResponse(
        id=order.id,
        cycle_id=order.cycle_id,
        status=order.status,
        total_cents=order.total_cents,
        subtotal_cents=totals.subtotal_cents,
        discount_kind=order.discount_kind,
        discount_value=order.discount_value,
        discount_note=order.discount_note,
        discount_cents=totals.order_discount_cents,
        note=order.note,
        created_at=order.created_at,
        items=_order_items(order, tags),
        is_editable=flags.is_editable,
        is_restorable=flags.is_restorable,
        is_cancellable=flags.is_cancellable,
        pending_stage=flags.pending_stage,
        paid_at=order.paid_at,
        revision=order.revision,
        promotions=order_promotion_responses(order, totals),
        gifts=order_gift_responses(order),
        promo_items_discount_cents=totals.promo_items_discount_cents,
        promo_order_discount_cents=totals.promo_order_discount_cents,
        promo_code=_used_code(order, codes, now),
        issued_promo_codes=_issued_codes(codes, now),
        certificate=_certificate(codes),
    )


async def _one_order_response(service: OrdersService, order: Order) -> OrderResponse:
    """Response for a single order, with the flags the customer's UI branches on."""
    flags = await service.customer_flags([order])
    tags = await service.load_item_tags([order])
    codes = await service.load_codes([order])
    return _order_response(order, tags, flags.get(order.id, _NO_ACTIONS), codes.get(order.id))


def _admin_order_response(
    order: Order,
    customer: User | None,
    tags: Mapping[uuid.UUID, ProductTags],
    with_receipts: set[uuid.UUID],
    creators: Mapping[uuid.UUID, User] | None = None,
    codes: OrderCodes | None = None,
) -> AdminOrderResponse:
    # `None` is the erased account, not a rarity: `load_customers` leaves it out of the map
    # so its placeholder name and filled-in phone are never read back, and the dash this
    # response already had for a missing row is exactly the right answer. The order itself
    # is unchanged — what the owner bought is still on it.
    creator = (creators or {}).get(order.created_by_id) if order.created_by_id is not None else None
    totals = order_totals(order)
    now = datetime.now(UTC)
    return AdminOrderResponse(
        id=order.id,
        cycle_id=order.cycle_id,
        status=order.status,
        total_cents=order.total_cents,
        subtotal_cents=totals.subtotal_cents,
        discount_kind=order.discount_kind,
        discount_value=order.discount_value,
        discount_note=order.discount_note,
        discount_cents=totals.order_discount_cents,
        note=order.note,
        created_at=order.created_at,
        items=_order_items(order, tags),
        customer_name=customer.name if customer is not None else "-",
        customer_phone=customer.phone if customer is not None else "-",
        customer_delivery_address=customer.delivery_address if customer is not None else None,
        customer_delivery_note=customer.delivery_note if customer is not None else None,
        paid_at=order.paid_at,
        has_receipt=order.id in with_receipts,
        can_message=customer is not None and customer.telegram_chat_id is not None,
        created_by_id=order.created_by_id,
        created_by_name=creator.name if creator is not None else None,
        revision=order.revision,
        promotions=order_promotion_responses(order, totals),
        gifts=order_gift_responses(order),
        promo_items_discount_cents=totals.promo_items_discount_cents,
        promo_order_discount_cents=totals.promo_order_discount_cents,
        promo_code=_used_code(order, codes, now),
        issued_promo_codes=_issued_codes(codes, now),
        certificate=_certificate(codes),
    )


@router.post("/orders/checkout", response_model=OrderResponse, status_code=status.HTTP_201_CREATED)
async def checkout(
    body: CheckoutRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    # Not the bare token: an erased account's token lives on for up to fifteen minutes.
    current_user: CurrentUser = Depends(require_live_user),
) -> OrderResponse:
    service = OrdersService(session)
    try:
        order = await service.checkout(
            current_user.id,
            body.note,
            body.promo_code,
            certificate_code=body.certificate_code,
        )
    except (PromoCodeError, CertificateError) as error:
        raise HTTPException(error.status_code, error.code) from error
    except NoActiveCycleError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "no_active_cycle") from error
    except EmptyCartError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "cart_is_empty") from error

    response = await _one_order_response(service, order)
    await session.commit()
    background_tasks.add_task(notify_new_order, order.id)
    return response


@router.get("/orders", response_model=PageResponse[OrderResponse])
async def list_my_orders(
    page: int = Query(default=1, ge=1),
    # snake_case, like the other customer-facing listing (`GET /products`); the camelCase
    # variant belongs to the /admin/* endpoints. See the note in CLAUDE.md.
    page_size: int = Query(default=20, ge=1, le=100),
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> PageResponse[OrderResponse]:
    service = OrdersService(session)
    orders, total = await service.list_for_user(current_user.id, page, page_size)
    flags = await service.customer_flags(orders)
    tags = await service.load_item_tags(orders)
    codes = await service.load_codes(orders)
    return PageResponse(
        items=[
            _order_response(order, tags, flags.get(order.id, _NO_ACTIONS), codes.get(order.id))
            for order in orders
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/orders/{order_id}", response_model=OrderResponse)
async def get_my_order(
    order_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    service = OrdersService(session)
    try:
        order = await service.get_for_user(current_user.id, order_id)
    except OrderNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found") from error
    return await _one_order_response(service, order)


def _editing_error(error: Exception) -> HTTPException:
    """Maps the service's editing failures onto status codes the frontend branches on."""
    if isinstance(error, OrderNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found")
    if isinstance(error, OrderItemNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "order_item_not_found")
    if isinstance(error, LastOrderItemError):
        return HTTPException(status.HTTP_409_CONFLICT, "last_order_item")
    if isinstance(error, ProductNotFoundError):
        return HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found")
    if isinstance(error, ProductKindMismatchError):
        return HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch")
    if isinstance(error, OrderNotRestorableError):
        return HTTPException(status.HTTP_409_CONFLICT, "order_not_restorable")
    if isinstance(error, OrderChangedError):
        return HTTPException(status.HTTP_409_CONFLICT, "order_changed")
    return HTTPException(status.HTTP_409_CONFLICT, "order_not_editable")


@router.patch("/orders/{order_id}", response_model=OrderResponse)
async def update_my_order_note(
    order_id: uuid.UUID,
    body: OrderNoteUpdateRequest,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    service = OrdersService(session)
    try:
        order = await service.update_note(current_user.id, order_id, body.note)
    except (OrderNotFoundError, OrderNotEditableError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    return response


@router.post("/orders/{order_id}/edit-preview", response_model=OrderEditPreviewResponse)
async def preview_my_order_edit(
    order_id: uuid.UUID,
    body: OrderEditPreviewRequest,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderEditPreviewResponse:
    """What an edit would take off or bring to the order's promotions, without making it.

    The very edit, rolled back instead of committed (like the admin's discount preview): the
    site asks before the customer changes their order, next to the discount warning, so the
    arithmetic and the promotions' conditions stay on the server. The same refusals as the
    edit itself — a stale `revision`, a closed cycle, the last line.
    """
    service = OrdersService(session)
    try:
        impact = await service.preview_customer_edit(
            current_user.id,
            order_id,
            revision=body.revision,
            item_id=body.item_id,
            variant_id=body.variant_id,
            quantity=body.quantity,
            certificate_code=body.certificate_code,
        )
    except CertificateError as error:
        raise HTTPException(error.status_code, error.code) from error
    except (
        OrderNotFoundError,
        OrderNotEditableError,
        OrderChangedError,
        OrderItemNotFoundError,
        LastOrderItemError,
        ProductNotFoundError,
        ProductKindMismatchError,
    ) as error:
        raise _editing_error(error) from error
    finally:
        await session.rollback()
    return OrderEditPreviewResponse(
        lost_promotions=[PromotionRefResponse(promotion_id=i, title=t) for i, t in impact.lost],
        gained_promotions=[PromotionRefResponse(promotion_id=i, title=t) for i, t in impact.gained],
        total_cents=impact.total_cents,
        certificate_cents=impact.certificate_cents,
    )


@router.post(
    "/orders/{order_id}/items",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_my_order_item(
    order_id: uuid.UUID,
    body: OrderItemAddRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Adds a product to an order that's already been placed — not via the cart.

    The cart feeds the *next* order, so it can't be the route here: the customer who
    forgot something would otherwise have to place a second request for one item.
    """
    service = OrdersService(session)
    try:
        order, loss = await service.add_item(
            current_user.id, order_id, body.variant_id, body.quantity, revision=body.revision
        )
    except (
        OrderNotFoundError,
        OrderNotEditableError,
        OrderChangedError,
        ProductNotFoundError,
        ProductKindMismatchError,
    ) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    if loss is not None:
        background_tasks.add_task(notify_discount_lost, order.id, loss)
    return response


@router.patch("/orders/{order_id}/items/{item_id}", response_model=OrderResponse)
async def update_my_order_item(
    order_id: uuid.UUID,
    item_id: uuid.UUID,
    body: OrderItemQuantityRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    service = OrdersService(session)
    try:
        order, loss = await service.set_item_quantity(
            current_user.id, order_id, item_id, body.quantity, revision=body.revision
        )
    except (
        OrderNotFoundError,
        OrderNotEditableError,
        OrderChangedError,
        OrderItemNotFoundError,
    ) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    if loss is not None:
        background_tasks.add_task(notify_discount_lost, order.id, loss)
    return response


@router.delete("/orders/{order_id}/items/{item_id}", response_model=OrderResponse)
async def remove_my_order_item(
    order_id: uuid.UUID,
    item_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    # In the query: a DELETE carries no body. See `OrderItemQuantityRequest.revision`.
    revision: int = Query(ge=0),
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    service = OrdersService(session)
    try:
        order, loss = await service.remove_item(
            current_user.id, order_id, item_id, revision=revision
        )
    except (
        OrderNotFoundError,
        OrderNotEditableError,
        OrderChangedError,
        OrderItemNotFoundError,
        LastOrderItemError,
    ) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    if loss is not None:
        background_tasks.add_task(notify_discount_lost, order.id, loss)
    return response


@router.post("/orders/{order_id}/promo-code", response_model=OrderResponse)
async def add_my_order_promo_code(
    order_id: uuid.UUID,
    body: OrderPromoCodeRequest,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Puts a promo code on an order that's already been placed, by checkout's rules.

    Applied at once, like every edit of a placed order: there is no separate check, a
    refusal leaves the order as it was.
    """
    service = OrdersService(session)
    try:
        order = await service.add_promo_code(
            current_user.id, order_id, body.code, revision=body.revision
        )
    except PromoCodeError as error:
        raise HTTPException(error.status_code, error.code) from error
    except (OrderNotFoundError, OrderNotEditableError, OrderChangedError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    return response


@router.delete("/orders/{order_id}/promo-code", response_model=OrderResponse)
async def remove_my_order_promo_code(
    order_id: uuid.UUID,
    # In the query: a DELETE carries no body. See `OrderItemQuantityRequest.revision`.
    revision: int = Query(ge=0),
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Takes the promo code off an order; the code goes back to the customer."""
    service = OrdersService(session)
    try:
        order = await service.remove_promo_code(current_user.id, order_id, revision=revision)
    except (OrderNotFoundError, OrderNotEditableError, OrderChangedError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    return response


@router.post("/orders/{order_id}/certificate", response_model=OrderResponse)
async def add_my_order_certificate(
    order_id: uuid.UUID,
    body: OrderCertificateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Pays an order that's already been placed with a gift certificate, in whole or in part.

    Applied at once, like every edit of a placed order; a refusal leaves the order as it
    was. It takes the order's promotions and the owner's discounts off - the site asks
    first (`/edit-preview` with `certificateCode`).
    """
    service = OrdersService(session)
    try:
        order, loss = await service.add_certificate(
            current_user.id, order_id, body.code, revision=body.revision
        )
    except CertificateError as error:
        raise HTTPException(error.status_code, error.code) from error
    except (OrderNotFoundError, OrderNotEditableError, OrderChangedError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    if loss is not None:
        background_tasks.add_task(notify_certificate_discount_lost, order.id, loss)
    return response


@router.delete("/orders/{order_id}/certificate", response_model=OrderResponse)
async def remove_my_order_certificate(
    order_id: uuid.UUID,
    # In the query: a DELETE carries no body. See `OrderItemQuantityRequest.revision`.
    revision: int = Query(ge=0),
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Takes the gift certificate off an order; its balance is the code's again."""
    service = OrdersService(session)
    try:
        order = await service.remove_certificate(current_user.id, order_id, revision=revision)
    except (OrderNotFoundError, OrderNotEditableError, OrderChangedError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    return response


@router.post("/orders/{order_id}/cancel", response_model=OrderResponse)
async def cancel_my_order(
    order_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """The customer withdraws their own order; the owner is told it left the shopping list."""
    service = OrdersService(session)
    try:
        order = await service.cancel(current_user.id, order_id)
    except (OrderNotFoundError, OrderNotEditableError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    background_tasks.add_task(notify_order_cancelled_by_customer, order.id, restored=False)
    return response


@router.post("/orders/{order_id}/restore", response_model=OrderResponse)
async def restore_my_order(
    order_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    current_user: CurrentUser = Depends(get_current_user),
) -> OrderResponse:
    """Undoes the customer's own cancellation, in the window cancelling itself has.

    Cancelling by mistake used to be final — the only way back was placing the whole
    request again. Nothing is bought against a cancelled order, so for as long as the
    owner has not answered it there's nothing to undo but a status. The window closes
    only where `cancel`'s does: a cycle so far behind that the order was plainly never
    taken into a purchase (`PendingStage.UNFULFILLED`), which comes back as
    `order_not_restorable` — the deadline alone no longer shuts this endpoint.

    Announced to the owner like the cancellation itself: they were told the order was
    off, and without this the shopping list grows back without a word.
    """
    service = OrdersService(session)
    try:
        order = await service.restore(current_user.id, order_id)
    except (OrderNotFoundError, OrderNotRestorableError) as error:
        raise _editing_error(error) from error

    response = await _one_order_response(service, order)
    await session.commit()
    background_tasks.add_task(notify_order_cancelled_by_customer, order.id, restored=True)
    return response


@router.get("/admin/orders", response_model=AdminOrderPageResponse)
async def list_orders_admin(
    cycle_id: uuid.UUID | None = Query(default=None, alias="cycleId"),
    without_cycle: bool = Query(default=False, alias="withoutCycle"),
    order_status: OrderStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100, alias="pageSize"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminOrderPageResponse:
    if without_cycle and cycle_id is not None:
        # "In this cycle" and "in none" can't both hold; say so instead of an empty page.
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "cycle_filter_conflict")
    service = OrdersService(session)
    orders, total = await service.list_admin_page(
        cycle_id, order_status, page, page_size, without_cycle=without_cycle
    )
    item_count, total_cents = await service.admin_summary(
        cycle_id, order_status, without_cycle=without_cycle
    )
    customers = await service.load_customers(orders)
    creators = await service.load_creators(orders)
    tags = await service.load_item_tags(orders)
    codes = await service.load_codes(orders)
    with_receipts = await PaymentsService(session).orders_with_receipts(o.id for o in orders)
    return AdminOrderPageResponse(
        items=[
            _admin_order_response(
                order,
                customers.get(order.user_id),
                tags,
                with_receipts,
                creators,
                codes.get(order.id),
            )
            for order in orders
        ],
        total=total,
        page=page,
        page_size=page_size,
        summary=AdminOrdersSummary(item_count=item_count, total_cents=total_cents),
    )


@router.patch("/admin/orders/{order_id}/status", response_model=AdminOrderResponse)
async def update_order_status(
    order_id: uuid.UUID,
    body: OrderStatusUpdateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminOrderResponse:
    service = OrdersService(session)
    try:
        order, changed = await service.update_status(order_id, body.status)
    except OrderNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found") from error
    except StatusNotAssignableError as error:
        # "Отменена покупателем" is the customer's own act; the owner cancels as themselves.
        raise HTTPException(status.HTTP_409_CONFLICT, "order_status_not_assignable") from error
    except StatusTransitionError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_status_transition_invalid") from error
    except CertificatePartiallyUsedError as error:
        # Revoking the remainder is the owner's explicit act, in the certificates register.
        raise HTTPException(status.HTTP_409_CONFLICT, "certificate_partially_used") from error

    customers = await service.load_customers([order])
    creators = await service.load_creators([order])
    tags = await service.load_item_tags([order])
    codes = await service.load_codes([order])
    with_receipts = await PaymentsService(session).orders_with_receipts([order.id])
    # Ids taken before the commit expires the rows: the customer is told about the codes
    # this payment earned once the transaction that issued them is durable.
    issued_code_ids = [code.id for code in service.issued_codes]
    issued_certificate_ids = [certificate.id for certificate in service.issued_certificates]
    await session.commit()
    if changed:
        background_tasks.add_task(
            notify_order_status,
            order.id,
            paid=service.paid_now,
            by_certificate=service.paid_by_certificate,
        )
    if issued_code_ids:
        background_tasks.add_task(notify_promo_codes_issued, issued_code_ids)
    if issued_certificate_ids:
        # Queued after the status notice: the codes follow «оплата получена».
        background_tasks.add_task(notify_certificates_issued, issued_certificate_ids)
    return _admin_order_response(
        order, customers.get(order.user_id), tags, with_receipts, creators, codes.get(order.id)
    )


@router.get("/admin/orders/cycles", response_model=list[AdminOrderCycleResponse])
async def list_admin_order_cycles(
    user_id: uuid.UUID | None = Query(default=None, alias="userId"),
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> list[AdminOrderCycleResponse]:
    """Where an order placed from the panel may go, the default first; empty when nowhere.

    With `userId`, each cycle also names that customer's open orders already in it.
    """
    targets = await OrdersService(session).admin_order_cycles(user_id)
    return [
        AdminOrderCycleResponse(
            id=target.cycle.id,
            label=target.cycle.label,
            deadline_at=target.cycle.deadline_at,
            closed_at=target.cycle.closed_at,
            is_open=target.is_open,
            customer_order_ids=target.customer_order_ids,
        )
        for target in targets
    ]


@router.post(
    "/admin/orders", response_model=AdminOrderResponse, status_code=status.HTTP_201_CREATED
)
async def create_order_admin(
    body: AdminOrderCreateRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    admin: CurrentUser = Depends(require_admin),
) -> AdminOrderResponse:
    """The owner places an order for a customer — open cycle or one that just closed.

    Announced to both sides after the commit: to every admin the way a checkout is, so
    the others learn where it came from, and to the customer, who did not press anything
    and would otherwise first hear of it with the bill. A repeat of the same `requestId`
    returns that order again and announces nothing.
    """
    service = OrdersService(session)
    try:
        order, created = await service.create_for_customer(
            admin.id,
            body.request_id,
            body.user_id,
            body.cycle_id,
            [(line.variant_id, line.quantity) for line in body.items],
            body.note,
        )
    except CustomerNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_found") from error
    except NoCycleForOrderError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "no_cycle_for_order") from error
    except OrderCycleUnavailableError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_cycle_unavailable") from error
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error

    customers = await service.load_customers([order])
    creators = await service.load_creators([order])
    tags = await service.load_item_tags([order])
    codes = await service.load_codes([order])
    with_receipts = (
        set() if created else await PaymentsService(session).orders_with_receipts([order.id])
    )
    response = _admin_order_response(
        order, customers.get(order.user_id), tags, with_receipts, creators, codes.get(order.id)
    )
    await session.commit()
    if created:
        background_tasks.add_task(notify_new_order, order.id)
        background_tasks.add_task(notify_order_created_for_customer, order.id)
    return response


@router.put("/admin/orders/{order_id}/items", response_model=AdminOrderResponse)
async def edit_order_admin(
    order_id: uuid.UUID,
    body: AdminOrderEditRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminOrderResponse:
    """The owner rewrites an order's composition — awaiting confirmation, payment, or paid.

    The status stays where it is and nothing is asked of the customer: after the commit
    they are sent the new composition, the sum and the discounts the edit took off, and
    that is all. A save that changed nothing sends nothing.
    """
    service = OrdersService(session)
    try:
        order, edit = await service.edit_by_admin(
            order_id,
            body.revision,
            {line.item_id: line.quantity for line in body.items},
            [(line.variant_id, line.quantity) for line in body.added],
        )
    except OrderNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found") from error
    except OrderNotEditableError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_not_editable") from error
    except OrderChangedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_changed") from error
    except OrderItemNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_item_not_found") from error
    except LastOrderItemError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "last_order_item") from error
    except ProductNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "product_not_found") from error
    except ProductKindMismatchError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "product_kind_mismatch") from error
    except CertificateLineFrozenError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "certificate_line_frozen") from error
    except OrderWithoutCycleError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_without_cycle") from error

    customers = await service.load_customers([order])
    creators = await service.load_creators([order])
    tags = await service.load_item_tags([order])
    codes = await service.load_codes([order])
    with_receipts = await PaymentsService(session).orders_with_receipts([order.id])
    response = _admin_order_response(
        order, customers.get(order.user_id), tags, with_receipts, creators, codes.get(order.id)
    )
    await session.commit()
    if edit is not None:
        background_tasks.add_task(notify_order_edited, order.id, edit.lost_discounts)
    return response


async def _set_discount(
    service: OrdersService, order_id: uuid.UUID, body: AdminOrderDiscountRequest
) -> tuple[Order, DiscountChange | None]:
    """`OrdersService.set_discount` with its refusals as the codes the panel branches on."""
    discount = body.discount
    try:
        return await service.set_discount(
            order_id,
            body.revision,
            body.item_id,
            None if discount is None else (discount.kind, discount.value),
            None if discount is None else discount.note,
        )
    except OrderNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found") from error
    except OrderNotDiscountableError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_not_discountable") from error
    except OrderChangedError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_changed") from error
    except OrderItemNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_item_not_found") from error
    except OrderHasReceiptError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_has_receipt") from error
    except DiscountExceedsTotalError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "discount_exceeds_total") from error
    except OrderDiscountNoRoomError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_discount_no_room") from error
    except DiscountRoundsToZeroError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "discount_rounds_to_zero") from error
    except LineNotDiscountableError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "line_not_discountable") from error
    except OrderHasCertificateError as error:
        raise HTTPException(error.status_code, error.code) from error


@router.put("/admin/orders/{order_id}/discount", response_model=AdminOrderResponse)
async def set_order_discount_admin(
    order_id: uuid.UUID,
    body: AdminOrderDiscountRequest,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminOrderResponse:
    """An admin gives a discount on a line or the whole order, or takes it back.

    Before the payment only, and not while a receipt for the bill waits for a verdict.
    The status does not move; after the commit the customer is told the discount, its
    reason and the new sum. Setting what is already there sends nothing.
    """
    service = OrdersService(session)
    order, change = await _set_discount(service, order_id, body)

    customers = await service.load_customers([order])
    creators = await service.load_creators([order])
    tags = await service.load_item_tags([order])
    codes = await service.load_codes([order])
    with_receipts = await PaymentsService(session).orders_with_receipts([order.id])
    response = _admin_order_response(
        order, customers.get(order.user_id), tags, with_receipts, creators, codes.get(order.id)
    )
    await session.commit()
    if change is not None:
        background_tasks.add_task(notify_order_discount, order.id, body.item_id, change)
    return response


@router.post(
    "/admin/orders/{order_id}/discount/preview",
    response_model=AdminOrderDiscountPreviewResponse,
)
async def preview_order_discount_admin(
    order_id: uuid.UUID,
    body: AdminOrderDiscountRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> AdminOrderDiscountPreviewResponse:
    """What `PUT .../discount` with this body would make the order come to, or why it refuses.

    The very same call, rolled back instead of committed: the discount dialog shows the new
    sum and the refusal while the admin types, and the arithmetic stays in one place
    (`app/orders/discounts.py`) instead of being copied into the website. Nothing is sent.
    """
    service = OrdersService(session)
    try:
        order, _ = await _set_discount(service, order_id, body)
        return AdminOrderDiscountPreviewResponse(total_cents=order.total_cents)
    finally:
        await session.rollback()


@router.post("/admin/orders/{order_id}/message", status_code=status.HTTP_204_NO_CONTENT)
async def message_customer(
    order_id: uuid.UUID,
    body: AdminOrderMessageRequest,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    """The owner writes to the order's customer through the bot.

    For the customer the owner cannot reach by phone: Telegram hides an account from
    search by number unless its owner allows it, while the bot holds the chat itself.

    Sent inside the request rather than as a background task, unlike every notification:
    nothing was committed that the send could contradict, and the owner is waiting to
    learn whether it got through. Each way it can fail is its own code, because each
    means a different next step — ask in Instagram, try later, or nothing to be done.
    """
    order = await session.get(Order, order_id)
    if order is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found")
    customers = await OrdersService(session).load_customers([order])
    customer = customers.get(order.user_id)
    if customer is None or customer.telegram_chat_id is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "customer_not_in_bot")

    chat_id = customer.telegram_chat_id
    # Nothing was written; ending the read transaction hands the connection back
    # instead of holding it idle for the length of a Telegram round-trip.
    await session.commit()
    outcome = await notifications_service.send_owner_message(customer, order.id, body.text)
    if outcome is Delivery.SENT:
        return
    if outcome is Delivery.BLOCKED:
        # Telegram has just said the binding is dead; dropping it is what every broadcast
        # does with the same answer, and it hides the button until the customer re-links.
        await recipients.clear_stale_bindings(session, [chat_id])
        await session.commit()
        raise HTTPException(status.HTTP_409_CONFLICT, "customer_blocked_bot")
    raise HTTPException(status.HTTP_502_BAD_GATEWAY, "telegram_send_failed")


@router.delete("/admin/orders/{order_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_order_admin(
    order_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    _admin: CurrentUser = Depends(require_admin),
) -> None:
    """Owner-side removal — unlike the customer's cancel, this really deletes the order.

    The customer is told, unless the order was already COMPLETED or CANCELLED: for those
    two the row was history, and for everything else it silently disappears from "Мои
    заявки" while they're still waiting for it (`messages.order_deleted` holds the rule).
    """
    try:
        deleted = await OrdersService(session).delete(order_id)
    except OrderNotFoundError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "order_not_found") from error
    except OrderHasCertificatesError as error:
        raise HTTPException(status.HTTP_409_CONFLICT, "order_has_certificates") from error

    await session.commit()
    background_tasks.add_task(
        notify_order_deleted, deleted.user_id, deleted.order_id, deleted.status
    )
