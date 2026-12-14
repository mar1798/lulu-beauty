import React from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import type { IAdminNavItem } from 'widgets/types'
import { Spinner } from 'widgets/atoms'
import {
  IconBox,
  IconCalendar,
  IconGift,
  IconChart,
  IconChecklist,
  IconImage,
  IconPercent,
  IconStar,
  IconTicket,
  IconTags,
  IconUpload,
  IconCart,
  IconUser,
} from 'widgets/svg'
import { AdminLayout } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { useAdminGate } from '@/hooks/useAdminGate'
import * as styles from '@/styles/admin.css'

/**
 * Каркас страниц админки: шапка сайта плюс раскладка `AdminLayout` с
 * разделами. Навигация живёт здесь, а не в виджете, — адреса это знание
 * приложения.
 *
 * Здесь же стоит гейт раздела (см. `useAdminGate`): пока сессия не проверена
 * или пришёл не владелец, вместо разделов и содержимого показывается только
 * спиннер — каркас чужого раздела покупателю видеть незачем.
 *
 * `noindex` на всех страницах раздела: смотреть поисковику тут не на что.
 *
 * Счётчик корзины в шапке здесь выключен (`isCartCountShown`): в разделе он
 * ничего не значит, а его отсутствие снимает с каждой страницы админки запрос
 * корзины — вместе с избранным это была вторая волна после `/api/auth/me`.
 */

const NAVIGATION: IAdminNavItem[] = [
  { label: 'Обзор', link: { href: '/admin' }, icon: <IconChart /> },
  { label: 'Товары', link: { href: '/admin/products' }, icon: <IconBox /> },
  { label: 'Категории', link: { href: '/admin/categories' }, icon: <IconTags /> },
  { label: 'Бренды', link: { href: '/admin/brands' }, icon: <IconStar /> },
  { label: 'Импорт', link: { href: '/admin/import' }, icon: <IconUpload /> },
  { label: 'Сборы', link: { href: '/admin/cycles' }, icon: <IconCalendar /> },
  { label: 'Акции', link: { href: '/admin/promotions' }, icon: <IconPercent /> },
  { label: 'Промокоды', link: { href: '/admin/promo-codes' }, icon: <IconTicket /> },
  { label: 'Сертификаты', link: { href: '/admin/certificates' }, icon: <IconGift /> },
  { label: 'Баннеры', link: { href: '/admin/banners' }, icon: <IconImage /> },
  { label: 'Заявки', link: { href: '/admin/orders' }, icon: <IconCart /> },
  { label: 'Чек-лист', link: { href: '/admin/checklist' }, icon: <IconChecklist /> },
  { label: 'Доступ', link: { href: '/admin/users' }, icon: <IconUser /> },
]

/**
 * Подсветка раздела по префиксу пути: страница товара живёт на
 * `/admin/products/<id>`, и точное сравнение с `/admin/products` её бы не
 * поймало. Обзор сравнивается точно — иначе он подсветился бы везде.
 */
const currentSection = (path: string): string => {
  const clean = path.split('?')[0]
  const match = NAVIGATION.find(
    item => item.link.href !== '/admin' && clean.startsWith(item.link.href)
  )

  return match?.link.href ?? '/admin'
}

export interface IAdminShellProps {
  title: string
  summary?: string
  actions?: React.ReactNode
  /** Фильтры раздела — уходят в левую колонку под разделы. */
  sidebar?: React.ReactNode
  children: React.ReactNode
}

export const AdminShell: React.FC<IAdminShellProps> = ({
  title,
  summary,
  actions,
  sidebar,
  children,
}) => {
  const router = useRouter()
  const access = useAdminGate()

  if (access !== 'granted') {
    return (
      <SiteLayout isCartCountShown={false}>
        <Head>
          <title>Админка Sululu</title>
          <meta name="robots" content="noindex" />
        </Head>

        {/* `denied` тоже показывает спиннер: редирект уже запущен эффектом. */}
        <div className={styles.gate}>
          <Spinner size="lg" />
        </div>
      </SiteLayout>
    )
  }

  return (
    <SiteLayout isCartCountShown={false}>
      <Head>
        <title>{`${title} - админка Sululu`}</title>
        <meta name="robots" content="noindex" />
      </Head>

      <AdminLayout
        title={title}
        summary={summary}
        navigation={NAVIGATION}
        currentHref={currentSection(router.asPath)}
        actions={actions}
        sidebar={sidebar}
      >
        {children}
      </AdminLayout>
    </SiteLayout>
  )
}
