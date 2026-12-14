import React from 'react'
import type { ILinkedLabel } from 'widgets/types'
import { AdminTabs } from 'widgets/molecules'

/**
 * Вкладки раздела «Сертификаты»: «Дизайны» (что продаётся) и «Выпущенные»
 * (реестр кодов). Новая вкладка - ещё один пункт; «Дизайны» остаются первой.
 */
const TABS: ILinkedLabel[] = [
  { label: 'Дизайны', link: { href: '/admin/certificates' } },
  { label: 'Выпущенные', link: { href: '/admin/certificates/issued' } },
]

export interface IAdminCertificatesTabsProps {
  /** Адрес текущей вкладки из `TABS`. */
  currentHref: string
}

export const AdminCertificatesTabs: React.FC<IAdminCertificatesTabsProps> = ({ currentHref }) => (
  <AdminTabs items={TABS} currentHref={currentHref} label="Вкладки раздела «Сертификаты»" />
)
