import clsx from 'clsx'
import { type FC } from 'react'
import type {
  IActionMenuItem,
  IAdminCertificate,
  IAdminIssuedCertificatesTableProps,
  IBasicStyling,
  MyCertificateState,
} from '../../types'
import { IconCalendar, IconClose, IconCopy } from '../../svg/icons'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { IconButton } from '../../atoms/icon-button'
import { Skeleton } from '../../atoms/skeleton'
import { ActionMenu } from '../../molecules/action-menu'
import { formatShortDate } from '../../utils/datetime'
import { formatPrice } from '../../utils/money'
import { adminOrderNumber } from '../admin-orders-table'
import * as styles from './AdminIssuedCertificatesTable.css'

/**
 * Реестр выпущенных сертификатов в админке: код с кнопкой «Скопировать»,
 * дизайн, клиент, номинал, остаток, срок, состояние, заявка и меню «⋯». У подарка
 * вместо заявки - «Выдан администратором», кто выдал и заметка.
 *
 * Устроен как `AdminCertificateDesignsTable`: настоящая `<table>`, ниже `xl`
 * строки раскладываются в карточки. Состояние приходит с сервера (`EXPIRED` и
 * `SPENT` он считает на момент ответа) - здесь только подпись и тон, всегда
 * словом, а не одним цветом.
 *
 * Действия по состоянию: «Продлить» - у действующего и истёкшего, «Отозвать» -
 * тоже у действующего и истёкшего. У отозванного и потраченного меню нет: менять нечего.
 * Продлевает и отзывает страница, виджет про API не знает.
 */

const DEFAULT_SKELETON_ROWS = 4
const COLUMN_COUNT = 8

const STATE_LABELS: Record<MyCertificateState, string> = {
  ACTIVE: 'Действует',
  EXPIRED: 'Истёк',
  REVOKED: 'Отозван',
  SPENT: 'Потрачен',
}

const STATE_TONES: Record<MyCertificateState, 'success' | 'neutral' | 'danger'> = {
  ACTIVE: 'success',
  EXPIRED: 'neutral',
  REVOKED: 'danger',
  SPENT: 'neutral',
}

/** Действия, доступные сертификату в этом состоянии. */
export const certificateActions = (
  state: MyCertificateState
): { canExtend: boolean; canRevoke: boolean } => ({
  canExtend: state === 'ACTIVE' || state === 'EXPIRED',
  canRevoke: state === 'ACTIVE' || state === 'EXPIRED',
})

export const AdminIssuedCertificatesTable: FC<
  IAdminIssuedCertificatesTableProps & IBasicStyling
> = ({
  certificates,
  buildOrderHref,
  onCopy,
  onExtend,
  onRevoke,
  isLoading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  busyId = null,
  emptyState,
  className,
}) => {
  if (!isLoading && certificates.length === 0) {
    return <>{emptyState}</>
  }

  const menuItems = (certificate: IAdminCertificate): IActionMenuItem[] => {
    const { canExtend, canRevoke } = certificateActions(certificate.state)
    const isBusy = busyId === certificate.id
    const items: IActionMenuItem[] = []

    if (canExtend) {
      items.push({
        label: 'Продлить',
        icon: <IconCalendar />,
        disabled: isBusy,
        onSelect: () => {
          onExtend(certificate)
        },
      })
    }

    if (canRevoke) {
      items.push({
        label: 'Отозвать',
        icon: <IconClose />,
        tone: 'danger',
        disabled: isBusy,
        onSelect: () => {
          onRevoke(certificate)
        },
      })
    }

    return items
  }

  return (
    <div className={clsx(styles.wrap, className)}>
      <table className={styles.table} role="table">
        <thead className={styles.head} role="rowgroup">
          <tr className={styles.row} role="row">
            <th className={styles.headCell} scope="col" role="columnheader">
              Код
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Клиент
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Номинал
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Остаток
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Действует до
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Состояние
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Заявка
            </th>
            <th className={styles.headActionsCell} scope="col" role="columnheader">
              Действия
            </th>
          </tr>
        </thead>

        <tbody className={styles.body} role="rowgroup" aria-busy={isLoading}>
          {isLoading
            ? Array.from({ length: skeletonRows }, (_, index) => (
                // eslint-disable-next-line react/no-array-index-key
                <tr key={index} className={styles.row} role="row">
                  <td className={styles.cell} role="cell" colSpan={COLUMN_COUNT}>
                    <Skeleton height={48} shape="block" />
                  </td>
                </tr>
              ))
            : certificates.map(certificate => {
                const isActive = certificate.state === 'ACTIVE'
                const items = menuItems(certificate)
                const orderHref =
                  certificate.sourceOrderId === null
                    ? null
                    : buildOrderHref(certificate.sourceOrderId)

                return (
                  <tr
                    key={certificate.id}
                    role="row"
                    className={clsx(styles.row, !isActive && styles.inactiveRow)}
                  >
                    <td className={styles.cell} role="cell">
                      <div className={styles.text}>
                        <span className={styles.codeRow}>
                          <span className={styles.code}>{certificate.code}</span>
                          <IconButton
                            icon={<IconCopy />}
                            label={`Скопировать код ${certificate.code}`}
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              onCopy(certificate)
                            }}
                          />
                        </span>
                        {certificate.designName !== null && (
                          <span className={styles.secondary}>{certificate.designName}</span>
                        )}
                      </div>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Клиент">
                      {certificate.buyer === null ? (
                        <span className={styles.secondary}>Аккаунт удалён</span>
                      ) : (
                        <div className={styles.text}>
                          <span className={styles.primary}>{certificate.buyer.name}</span>
                          <span className={styles.secondary}>{certificate.buyer.phone}</span>
                        </div>
                      )}
                    </td>

                    <td className={styles.cell} role="cell" data-label="Номинал">
                      <span className={styles.amount}>
                        {formatPrice(certificate.faceValueCents)}
                      </span>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Остаток">
                      <span className={styles.amount}>{formatPrice(certificate.balanceCents)}</span>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Действует до">
                      <span className={styles.amount}>
                        {formatShortDate(certificate.validUntil)}
                      </span>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Состояние">
                      {/* Слово и точка, а не один цвет: состояние не должно читаться только по оттенку. */}
                      <div className={styles.statuses}>
                        <Badge tone={STATE_TONES[certificate.state]} withDot={true}>
                          {STATE_LABELS[certificate.state]}
                        </Badge>
                      </div>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Заявка">
                      {certificate.isGift ? (
                        <div className={styles.text}>
                          <span className={styles.giftText}>Выдан администратором</span>
                          {certificate.grantedBy !== null && (
                            <span className={styles.granter}>{certificate.grantedBy.name}</span>
                          )}
                          {certificate.grantNote !== null && (
                            <span className={styles.note}>{certificate.grantNote}</span>
                          )}
                        </div>
                      ) : certificate.sourceOrderId === null ? (
                        <span className={styles.secondary}>Заявку удалили</span>
                      ) : orderHref === null ? (
                        <span className={styles.amount}>
                          № {adminOrderNumber(certificate.sourceOrderId)}
                        </span>
                      ) : (
                        <AppLink href={orderHref} className={styles.orderLink}>
                          № {adminOrderNumber(certificate.sourceOrderId)}
                        </AppLink>
                      )}
                    </td>

                    <td className={styles.actionsCell} role="cell">
                      {items.length > 0 && (
                        <ActionMenu label={`Действия «${certificate.code}»`} items={items} />
                      )}
                    </td>
                  </tr>
                )
              })}
        </tbody>
      </table>
    </div>
  )
}
