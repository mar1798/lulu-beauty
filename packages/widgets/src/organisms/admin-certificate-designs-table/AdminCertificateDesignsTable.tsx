import clsx from 'clsx'
import { type FC } from 'react'
import type {
  IAdminCertificateDesignsTableProps,
  IBasicStyling,
  ICertificateDesign,
} from '../../types'
import { IconBox, IconPencil, IconRestore, IconTrash } from '../../svg/icons'
import { AppImage } from '../../atoms/app-image'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { Skeleton } from '../../atoms/skeleton'
import { ActionMenu } from '../../molecules/action-menu'
import { primaryImage } from '../../molecules/product-card'
import { formatAmount } from '../../utils/money'
import * as styles from './AdminCertificateDesignsTable.css'

/**
 * Список дизайнов подарочных сертификатов в админке: фото и название со ссылкой
 * на правку, номиналы («3 000 / 5 000 сом»), наличие и меню «⋯».
 *
 * Устроен как `AdminProductsTable`: настоящая `<table>`, ниже `xl` строки
 * раскладываются в карточки. Архивный дизайн остаётся в списке (его показывает
 * страница по фильтру), помечен бейджем и вместо «В архив» предлагает
 * «Восстановить». Архивный дизайн открывается только на просмотр (карточка
 * сама показывает «В архиве»), поэтому у него ссылка и «Открыть» вместо «Изменить».
 * Архивирует и восстанавливает страница: виджет про API не знает.
 */

const DEFAULT_SKELETON_ROWS = 4
const COLUMN_COUNT = 4
const THUMB_SIZES = { fb: '56px' } as const

const isArchived = (design: ICertificateDesign): boolean => design.deletedAt !== null

/** «3 000 / 5 000 сом»: суммы по возрастанию, валюта один раз в конце. */
export const describeFaceValues = (design: ICertificateDesign): string => {
  if (design.faceValues.length === 0) {
    return 'Номиналов нет'
  }

  const amounts = [...design.faceValues]
    .sort((left, right) => left.faceValueCents - right.faceValueCents)
    .map(value => formatAmount(value.faceValueCents))

  return `${amounts.join(' / ')} сом`
}

export const AdminCertificateDesignsTable: FC<
  IAdminCertificateDesignsTableProps & IBasicStyling
> = ({
  designs,
  buildEditHref,
  onArchive,
  onRestore,
  isLoading = false,
  skeletonRows = DEFAULT_SKELETON_ROWS,
  busyId = null,
  emptyState,
  className,
}) => {
  if (!isLoading && designs.length === 0) {
    return <>{emptyState}</>
  }

  return (
    <div className={clsx(styles.wrap, className)}>
      <table className={styles.table} role="table">
        <thead className={styles.head} role="rowgroup">
          <tr className={styles.row} role="row">
            <th className={styles.headCell} scope="col" role="columnheader">
              Дизайн
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Номиналы
            </th>
            <th className={styles.headCell} scope="col" role="columnheader">
              Наличие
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
                    <Skeleton height={56} shape="block" />
                  </td>
                </tr>
              ))
            : designs.map(design => {
                const image = primaryImage(design.images)
                const archived = isArchived(design)
                const isBusy = busyId === design.id

                return (
                  <tr
                    key={design.id}
                    role="row"
                    className={clsx(styles.row, archived && styles.archivedRow)}
                  >
                    <td className={styles.cell} role="cell">
                      <div className={styles.design}>
                        <span className={styles.thumb}>
                          {image === null ? (
                            <IconBox className={styles.thumbIcon} />
                          ) : (
                            <AppImage
                              className={styles.thumbImage}
                              image={{ src: image.url, alt: image.alt ?? design.name }}
                              sizes={THUMB_SIZES}
                              fill={true}
                            />
                          )}
                        </span>

                        <span className={styles.text}>
                          <AppLink
                            href={buildEditHref(design)}
                            className={styles.name}
                            title={design.name}
                          >
                            {design.name}
                          </AppLink>
                          <span className={styles.slug}>{design.slug}</span>
                        </span>
                      </div>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Номиналы">
                      <span className={styles.faceValues}>{describeFaceValues(design)}</span>
                    </td>

                    <td className={styles.cell} role="cell" data-label="Наличие">
                      {/* Слово и точка, а не один цвет: состояние не должно читаться только по оттенку. */}
                      <div className={styles.statuses}>
                        {archived ? (
                          <Badge tone="neutral">В архиве</Badge>
                        ) : (
                          <Badge tone={design.inStock ? 'success' : 'warning'} withDot={true}>
                            {design.inStock ? 'В наличии' : 'Нет в наличии'}
                          </Badge>
                        )}
                      </div>
                    </td>

                    <td className={styles.actionsCell} role="cell">
                      <ActionMenu
                        label={`Действия «${design.name}»`}
                        items={[
                          {
                            label: archived ? 'Открыть' : 'Изменить',
                            icon: <IconPencil />,
                            link: { href: buildEditHref(design) },
                          },
                          archived
                            ? {
                                label: 'Восстановить',
                                icon: <IconRestore />,
                                disabled: isBusy,
                                onSelect: () => {
                                  onRestore(design)
                                },
                              }
                            : {
                                label: 'В архив',
                                icon: <IconTrash />,
                                tone: 'danger' as const,
                                disabled: isBusy,
                                onSelect: () => {
                                  onArchive(design)
                                },
                              },
                        ]}
                      />
                    </td>
                  </tr>
                )
              })}
        </tbody>
      </table>
    </div>
  )
}
