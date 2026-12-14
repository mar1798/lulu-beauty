import clsx from 'clsx'
import { type FC, useId } from 'react'
import type { IBasicStyling, ICertificateDetailsProps } from '../../types'
import { Badge } from '../../atoms/badge'
import { Heading } from '../../atoms/heading'
import { Price } from '../../atoms/price'
import { RichText } from '../../atoms/rich-text'
import { Text } from '../../atoms/text'
import { CartActionRow } from '../../molecules/cart-action-row'
import { FaceValuePicker } from '../../molecules/face-value-picker'
import { ProductGallery } from '../../molecules/product-gallery'
import * as styles from './CertificateDetails.css'

/**
 * Страница дизайна подарочного сертификата: галерея слева, справа название,
 * сумма выбранного номинала, описание, номиналы и действие.
 *
 * Номиналы вместо объёмов и тонов, а марки, категории и «в избранное» нет:
 * сертификат в избранное не сохраняется. Строка «в корзину» - та же
 * `CartActionRow`, что у товара: номинал в корзине - кнопка в круг, рядом количество. «В корзину» и пояснение «как это работает» приходят слотами
 * `action` и `note` - корзина и копирайт сайта, не виджета. Цена - номинал
 * выбранного варианта, а не минимум по дизайну, как у товара с объёмами.
 */
export const CertificateDetails: FC<ICertificateDetailsProps & IBasicStyling> = ({
  certificate,
  selectedId,
  onSelect,
  quantity,
  isInCart = false,
  action,
  note,
  className,
}) => {
  const titleId = useId()
  const selected = certificate.faceValues.find(faceValue => faceValue.id === selectedId) ?? null
  const priceCents = selected?.faceValueCents ?? certificate.priceCents
  const inStock = selected?.inStock ?? certificate.inStock

  return (
    <div className={clsx(styles.container, className)}>
      <ProductGallery images={certificate.images} productName={certificate.name} />

      <div className={styles.info}>
        <Heading id={titleId} level={1} size="lg">
          {certificate.name}
        </Heading>

        <div className={styles.priceRow}>
          <Price priceCents={priceCents} size="lg" />

          {inStock ? (
            <Badge tone="success" withDot={true}>
              В наличии
            </Badge>
          ) : (
            <Badge tone="neutral" withDot={true}>
              Нет в наличии
            </Badge>
          )}
        </div>

        {certificate.faceValues.length > 0 && (
          <FaceValuePicker
            faceValues={certificate.faceValues}
            selectedId={selectedId}
            onSelect={onSelect}
            labelledBy={titleId}
          />
        )}

        {certificate.descriptionHtml !== null ? (
          <RichText className={styles.descriptionRich} html={certificate.descriptionHtml} />
        ) : (
          certificate.description !== null &&
          certificate.description !== '' && (
            <Text className={styles.description} tone="secondary">
              {certificate.description}
            </Text>
          )
        )}

        {action !== undefined && action !== null && (
          <CartActionRow
            className={styles.action}
            quantity={quantity}
            isInCart={isInCart}
            action={action}
          />
        )}

        {note !== undefined && note !== null && <div className={styles.note}>{note}</div>}
      </div>
    </div>
  )
}
