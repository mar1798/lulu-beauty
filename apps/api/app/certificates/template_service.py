"""The PDF template of a design: its picture and boxes. Takes a session, never commits."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.certificates.models import GiftCertificateTemplate
from app.certificates.template import BoxesSpec, default_boxes


class TemplateNotFoundError(Exception):
    """The design has no template (yet, or any more)."""


class TemplateService:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(self, product_id: uuid.UUID) -> GiftCertificateTemplate | None:
        return (
            await self._session.execute(
                select(GiftCertificateTemplate).where(
                    GiftCertificateTemplate.product_id == product_id
                )
            )
        ).scalar_one_or_none()

    async def require(self, product_id: uuid.UUID) -> GiftCertificateTemplate:
        template = await self.get(product_id)
        if template is None:
            raise TemplateNotFoundError
        return template

    async def set_image(
        self, product_id: uuid.UUID, url: str, width_px: int, height_px: int
    ) -> tuple[GiftCertificateTemplate, str | None]:
        """Creates the template with default boxes, or swaps its picture and keeps the boxes.

        Returns the row and the url of the replaced picture, for the caller to discard
        after the commit (None for a first upload).
        """
        template = await self.get(product_id)
        if template is None:
            template = GiftCertificateTemplate(
                product_id=product_id,
                image_url=url,
                width_px=width_px,
                height_px=height_px,
                boxes=default_boxes().model_dump(mode="json", by_alias=True),
            )
            self._session.add(template)
            await self._session.flush()
            return template, None
        previous = template.image_url
        template.image_url = url
        template.width_px = width_px
        template.height_px = height_px
        await self._session.flush()
        return template, previous

    async def set_boxes(self, product_id: uuid.UUID, boxes: BoxesSpec) -> GiftCertificateTemplate:
        template = await self.require(product_id)
        # Assigned whole: the column is JSON and SQLAlchemy does not see an in-place change.
        template.boxes = boxes.model_dump(mode="json", by_alias=True)
        await self._session.flush()
        return template

    async def delete(self, product_id: uuid.UUID) -> str:
        """Drops the template and returns its picture's url to discard after the commit."""
        template = await self.require(product_id)
        url = template.image_url
        await self._session.delete(template)
        await self._session.flush()
        return url
