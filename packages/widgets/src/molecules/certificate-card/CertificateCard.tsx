import clsx from 'clsx'
import { type FC, useId } from 'react'
import type { IBasicStyling, ICertificateCardProps } from '../../types'
import { IconBox } from '../../svg/icons'
import { AppImage } from '../../atoms/app-image'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { Heading } from '../../atoms/heading'
import { RichText } from '../../atoms/rich-text'
import { Text } from '../../atoms/text'
import { FaceValuePicker } from '../face-value-picker'
import { primaryImage } from '../product-card'
import * as styles from './CertificateCard.css'

/** Сетка страницы: одна колонка до `md`, две с `md`, три с `lg`. */
const DEFAULT_SIZES = { fb: '100vw', md: '50vw', lg: '33vw' } as const

/**
 * Карточка дизайна подарочного сертификата: фото, название-ссылка, описание,
 * переключатель номинала и слот под «В корзину».
 *
 * Без фото - та же заглушка, что у `ProductCard`. Номинал выбирает
 * `FaceValuePicker` (радиогруппа, общая со страницей дизайна). Знать про
 * корзину карточке незачем: кнопку кладёт `action`.
 */
export const CertificateCard: FC<ICertificateCardProps & IBasicStyling> = ({
  certificate,
  href,
  selectedId,
  onSelect,
  action,
  sizes = DEFAULT_SIZES,
  isPriority,
  className,
}) => {
  const id = useId()
  const image = primaryImage(certificate.images)
  return (
    <article className={clsx(styles.container, className)}>
      <span className={styles.media}>
        {image === null ? (
          <span className={styles.placeholder}>
            <IconBox />
          </span>
        ) : (
          <AppImage
            image={{ src: image.url, alt: image.alt ?? certificate.name }}
            sizes={sizes}
            fill={true}
            priority={isPriority}
          />
        )}
      </span>

      <div className={styles.body}>
        <AppLink href={href} className={styles.title}>
          <Heading id={`${id}-title`} level={2} size="sm">
            {certificate.name}
          </Heading>
        </AppLink>

        {certificate.descriptionHtml !== null ? (
          <RichText html={certificate.descriptionHtml} headingLevel={3} />
        ) : (
          certificate.description !== null &&
          certificate.description !== '' && <Text tone="secondary">{certificate.description}</Text>
        )}

        <FaceValuePicker
          faceValues={certificate.faceValues}
          selectedId={selectedId}
          onSelect={onSelect}
          labelledBy={`${id}-title`}
        />

        <div className={styles.footer}>
          {!certificate.inStock && <Badge tone="neutral">Нет в наличии</Badge>}
          {action !== undefined && action !== null && (
            <span className={styles.action}>{action}</span>
          )}
        </div>
      </div>
    </article>
  )
}
