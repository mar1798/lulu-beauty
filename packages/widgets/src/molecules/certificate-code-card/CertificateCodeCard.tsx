import clsx from 'clsx'
import { type FC } from 'react'
import type {
  IBasicStyling,
  ICertificateCodeCardProps,
  MyCertificateState,
  MyCertificateUseStatus,
} from '../../types'
import { IconCopy } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { Button } from '../../atoms/button'
import { IconButton } from '../../atoms/icon-button'
import { formatShortDate } from '../../utils/datetime'
import { formatPrice } from '../../utils/money'
import * as styles from './CertificateCodeCard.css'

/**
 * Подарочный сертификат покупателя на странице «Промокоды»: тот же купон, что у
 * `PromoCodeCard` (корешок с кодом и копированием, перфорация), а в основной части -
 * номинал, остаток, срок и история списаний.
 *
 * Состояние приходит с сервера (`EXPIRED` и `SPENT` он считает на момент ответа), здесь
 * только подпись и тон. Копировать есть смысл у действующего: у истёкшего, отозванного
 * и потраченного кнопки нет, карточка приглушена. Подсказка «перешлите код» - тоже
 * только у действующего (у подарка - «введите код», и на карточке бейдж «Подарок» с текстом
 * администратора), как и «Скачать PDF» (печатная копия; кнопка только у дизайна с шаблоном, `pdfAvailable`). Строка списания ведёт к заявке, только если она своя (`isOwnOrder`) и сайт знает её адрес.
 */

const STATE_LABELS: Record<Exclude<MyCertificateState, 'ACTIVE'>, string> = {
  EXPIRED: 'Истёк',
  REVOKED: 'Отозван',
  SPENT: 'Потрачен',
}

const STATE_TONES: Record<Exclude<MyCertificateState, 'ACTIVE'>, 'neutral' | 'danger'> = {
  EXPIRED: 'neutral',
  REVOKED: 'danger',
  SPENT: 'neutral',
}

const USE_LABELS: Record<MyCertificateUseStatus, string> = {
  RESERVED: 'Зарезервировано',
  USED: 'Списано',
  RELEASED: 'Возвращено',
}

export const CertificateCodeCard: FC<ICertificateCodeCardProps & IBasicStyling> = ({
  certificate,
  onCopy,
  buildOrderHref,
  onDownloadPdf,
  isPdfBusy = false,
  className,
}) => {
  const isActive = certificate.state === 'ACTIVE'
  const termLabel = isActive
    ? 'Действует до'
    : certificate.state === 'EXPIRED'
      ? 'Действовал до'
      : 'до'
  const state = certificate.state === 'ACTIVE' ? null : certificate.state
  const sourceHref =
    certificate.sourceOrderId === null
      ? null
      : (buildOrderHref?.(certificate.sourceOrderId) ?? null)

  return (
    <article className={clsx(styles.container, !isActive && styles.inactive, className)}>
      <div className={clsx(styles.stub, !isActive && styles.stubInactive)}>
        <span className={styles.stubLabel}>Сертификат</span>

        <div className={styles.codeRow}>
          <span className={styles.code}>{certificate.code}</span>

          {onCopy !== undefined && isActive && (
            <IconButton
              icon={<IconCopy />}
              label={`Скопировать код ${certificate.code}`}
              variant="solid"
              size="lg"
              onClick={() => {
                onCopy(certificate.code)
              }}
            />
          )}
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.head}>
          {state === null ? (
            <Badge tone="success" withDot={true}>
              Действует
            </Badge>
          ) : (
            <Badge tone={STATE_TONES[state]} withDot={true}>
              {STATE_LABELS[state]}
            </Badge>
          )}

          {certificate.isGift && <Badge tone="brand">Подарок</Badge>}

          {certificate.designName !== null && (
            <span className={styles.design}>{certificate.designName}</span>
          )}
        </div>

        {certificate.isGift && certificate.giftMessage !== null && (
          <p className={styles.message}>{certificate.giftMessage}</p>
        )}

        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt className={styles.term}>Номинал</dt>
            <dd className={styles.value}>{formatPrice(certificate.faceValueCents)}</dd>
          </div>

          <div className={styles.fact}>
            <dt className={styles.term}>Остаток</dt>
            <dd className={styles.value}>{formatPrice(certificate.balanceCents)}</dd>
          </div>

          <div className={styles.fact}>
            <dt className={styles.term}>Срок</dt>
            <dd className={styles.value}>
              {termLabel} {formatShortDate(certificate.validUntil)}
            </dd>
          </div>
        </dl>

        {isActive && (
          <p className={styles.hint}>
            {certificate.isGift
              ? 'Введите код в поле промокода при оформлении заявки.'
              : 'Перешлите код получателю - его вводят в поле промокода при оформлении заявки.'}
          </p>
        )}

        {isActive && certificate.pdfAvailable && onDownloadPdf !== undefined && (
          <div className={styles.pdfRow}>
            <Button
              variant="secondary"
              size="sm"
              isLoading={isPdfBusy}
              onClick={() => {
                onDownloadPdf(certificate)
              }}
            >
              Скачать PDF
            </Button>
          </div>
        )}

        {certificate.uses.length > 0 && (
          <div className={styles.usesBlock}>
            <h3 className={styles.usesTitle}>История списаний</h3>

            <ul className={styles.uses}>
              {certificate.uses.map(use => {
                const href =
                  use.isOwnOrder && use.orderId !== null
                    ? (buildOrderHref?.(use.orderId) ?? null)
                    : null

                return (
                  <li key={`${use.orderId ?? 'foreign'}-${use.createdAt}`} className={styles.use}>
                    <span className={styles.useDate}>{formatShortDate(use.createdAt)}</span>
                    <span className={styles.useAmount}>{formatPrice(use.amountCents)}</span>
                    <span className={styles.useStatus}>{USE_LABELS[use.status]}</span>
                    {href !== null && (
                      <AppLink href={href} className={`${styles.orderLink} ${styles.useLink}`}>
                        Заявка
                      </AppLink>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {sourceHref !== null && (
          <AppLink href={sourceHref} className={styles.orderLink}>
            Куплен в заявке
          </AppLink>
        )}
      </div>
    </article>
  )
}
