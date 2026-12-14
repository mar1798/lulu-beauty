import React, { useMemo } from 'react'
import { useRouter } from 'next/router'
import type { IFooterColumn, ILinkedLabel } from 'widgets/types'
import { Footer, Header, MobileMenu } from 'widgets/organisms'
import { useDisclosure } from 'widgets/hooks'
import { IconInstagram } from 'widgets/svg'
import { BaseLayout } from 'widgets/templates'
import { CatalogSearch } from '@/components/CatalogSearch'
import { useAuth } from '@/contexts/AuthContext'
import { useCart } from '@/contexts/CartContext'
import { CartHat, HeaderGarland } from '@/seasonal/NewYear'
import { usePrefetchRoutes } from '@/hooks/usePrefetchRoutes'
import { useTelegramWebview } from '@/hooks/useTelegramWebview'
import { DeliveryNote } from '@/components/DeliveryNote'
import { INSTAGRAM_URL, telegramBotUrl } from '@/utils/contacts'
import {
  CERTIFICATES_NAME,
  CERTIFICATES_PATH,
  SHOW_CERTIFICATES_IN_NAV,
} from '@/utils/certificatePaths'
import { INFO_PAGES } from '@/utils/infoPages'
import { useLoginHref } from '@/hooks/useLoginHref'

/**
 * Каркас публичных страниц: шапка и подвал, настроенные данными сайта.
 *
 * `BaseLayout` и `Header`/`Footer` из `widgets` презентационные, поэтому
 * навигация, текущий пользователь и адреса живут здесь.
 */

const NAVIGATION: ILinkedLabel[] = [
  { label: 'Каталог', link: { href: '/catalog' } },
  { label: 'Избранное', link: { href: '/wishlist' } },
  { label: 'Мои заявки', link: { href: '/orders' } },
]

/** Виден только владельцу: покупателя `/admin/*` всё равно развернёт гейт (`useAdminGate`). */
const ADMIN_LINK: ILinkedLabel = { label: 'Админка', link: { href: '/admin' } }

const SHOP_COLUMN: IFooterColumn = {
  title: 'Магазин',
  links: [
    { label: 'Каталог', link: { href: '/catalog' } },
    // Оглавление брендов (`SEO_PLAN.md`, 3.2): в подвале, а не в шапке - шапка
    // держит три главных раздела, а бренды ищут поиском и с карточки товара.
    { label: 'Бренды', link: { href: '/brands' } },
    { label: 'Избранное', link: { href: '/wishlist' } },
    { label: 'Мои заявки', link: { href: '/orders' } },
    { label: 'Промокоды', link: { href: '/promocodes' } },
  ],
}

/**
 * Сертификаты - в «Магазине», за константой `SHOW_CERTIFICATES_IN_NAV`: пока
 * витрина выключена на API, `/certificates` отвечает 404, и ссылка вела бы в
 * никуда. Константу включают в релизе, который включает GIFT_CERTIFICATES_ON_SALE. Ставится после «Брендов»; в шапку
 * не идёт - там три главных раздела.
 */
const shopColumn = (isCertificatesShown: boolean): IFooterColumn =>
  isCertificatesShown
    ? {
        ...SHOP_COLUMN,
        links: [
          ...SHOP_COLUMN.links.slice(0, 2),
          { label: CERTIFICATES_NAME, link: { href: CERTIFICATES_PATH } },
          ...SHOP_COLUMN.links.slice(2),
        ],
      }
    : SHOP_COLUMN

const SHOP_COLUMN_SHOWN = shopColumn(SHOW_CERTIFICATES_IN_NAV)

/**
 * Справочные страницы (`SEO_PLAN.md`, фаза 5) — на каждой странице сайта:
 * «как доставляете», «откуда товар», «как связаться» ищут именно в подвале.
 * Подписи и адреса — из `INFO_PAGES`, тех же, что в крошках и карте сайта.
 */
const BUYERS_COLUMN: IFooterColumn = {
  title: 'Покупателям',
  links: INFO_PAGES.map(page => ({ label: page.name, link: { href: page.path } })),
}

/**
 * Связаться с владельцем можно только вне сайта: своего мессенджера здесь нет.
 * Публичных каналов два — Instagram и Telegram-бот; ссылки внешние, поэтому
 * открываются новой вкладкой (`rel` проставит адаптер `Link`). Бот — только
 * когда его имя задано: ссылка в никуда хуже её отсутствия.
 */
const BOT_URL = telegramBotUrl()

const CONTACTS_COLUMN: IFooterColumn = {
  title: 'Контакты',
  links: [
    {
      label: 'Instagram',
      icon: <IconInstagram />,
      link: { href: INSTAGRAM_URL, target: '_blank' },
    },
    ...(BOT_URL === null
      ? []
      : [{ label: 'Telegram-бот', link: { href: BOT_URL, target: '_blank' as const } }]),
  ],
}

/**
 * Колонка «Аккаунт» зависит от сессии: вошедшему «Вход» и «Регистрация» не
 * нужны (и сбивают с толку — выглядят как приглашение завести второй аккаунт),
 * гостю бесполезен «Профиль» — он всё равно упрётся в редирект на вход.
 */
const accountColumn = (isAuthorized: boolean, loginHref: string): IFooterColumn => ({
  title: 'Аккаунт',
  links: isAuthorized
    ? [{ label: 'Профиль', link: { href: '/account' } }]
    : // Регистрации как страницы больше нет: аккаунт заводится в боте на первом
      // же входе, поэтому «Вход» — единственная ссылка, которая гостю что-то даёт.
      [{ label: 'Вход', link: { href: loginHref } }],
})

/**
 * Документы магазина. Отдельной колонкой, а не строкой в «Магазине»: политика —
 * не раздел витрины, и человек, которому она понадобилась, ищет её глазами
 * именно там, где её принято держать, — в подвале, под своим заголовком.
 *
 * Ссылка одна, и колонка из одной ссылки — это нормально: вторым документом
 * здесь когда-нибудь встанет оферта, а до тех пор обещать её нечем.
 */
const LEGAL_COLUMN: IFooterColumn = {
  title: 'Документы',
  links: [{ label: 'Обработка данных', link: { href: '/privacy' } }],
}

const START_YEAR = 2026

/**
 * Куда уходят из шапки чаще всего — эти маршруты подгружаются заранее, на
 * простое браузера (см. `usePrefetchRoutes`: сам Next 16 этого уже не делает).
 *
 * Оба списка — константы уровня модуля: хук сравнивает массив по ссылке.
 * Гостю незачем греть корзину и заявки — он упрётся в редирект на вход.
 */
const GUEST_PREFETCH = ['/', '/catalog', '/login'] as const
const USER_PREFETCH = ['/', '/catalog', '/orders', '/cart', '/wishlist'] as const

/**
 * Владельцу заранее греются и разделы админки: после снятия SSR-гейта они
 * статические, а значит префетчатся так же, как витрина, — и открываются
 * без ожидания.
 */
const ADMIN_PREFETCH = [
  ...USER_PREFETCH,
  '/admin',
  '/admin/products',
  '/admin/orders',
  '/admin/categories',
  '/admin/cycles',
] as const

/**
 * Раздел верхнего уровня для подсветки активного пункта: у страницы товара
 * путь `/catalog/[slug]`, и точное сравнение с `/catalog` его бы не поймало.
 */
const sectionOf = (path: string): string => {
  const [, section = ''] = path.split('?')[0].split('/')

  return `/${section}`
}

export interface ISiteLayoutProps {
  children: React.ReactNode
  /**
   * Показывать ли счётчик корзины в шапке.
   *
   * Выключается только каркасом админки: шапка витрины там та же, но считать
   * в ней нечего — владелец пришёл разбирать заявки, а не собирать свою. А
   * заодно это единственное, что заставляло админку загружать корзину: без
   * счётчика её на этих страницах не показывает никто (см. `useDemand`).
   *
   * Сама ссылка на корзину остаётся: уйти из админки на витрину надо чем-то.
   */
  isCartCountShown?: boolean
}

export const SiteLayout: React.FC<ISiteLayoutProps> = ({ children, isCartCountShown = true }) => {
  const router = useRouter()
  const { user, isAdmin } = useAuth()
  const { itemCount } = useCart(isCartCountShown)
  const menu = useDisclosure()
  const isTelegramWebview = useTelegramWebview()
  const loginHref = useLoginHref()

  usePrefetchRoutes(user === null ? GUEST_PREFETCH : isAdmin ? ADMIN_PREFETCH : USER_PREFETCH)

  const navigation = useMemo<ILinkedLabel[]>(
    () => (isAdmin ? [...NAVIGATION, ADMIN_LINK] : NAVIGATION),
    [isAdmin]
  )

  const currentHref = sectionOf(router.asPath)
  const headerUser = user === null ? null : { name: user.name, link: { href: '/account' } }

  const footerColumns = useMemo<IFooterColumn[]>(
    () => [
      SHOP_COLUMN_SHOWN,
      BUYERS_COLUMN,
      accountColumn(user !== null, loginHref),
      CONTACTS_COLUMN,
      LEGAL_COLUMN,
    ],
    [user, loginHref]
  )

  return (
    <BaseLayout
      header={
        <>
          <Header
            logo={{ label: 'Sululu', link: { href: '/' } }}
            navigation={navigation}
            cartLink={{ href: '/cart' }}
            cartCount={isCartCountShown ? itemCount : 0}
            user={headerUser}
            loginLink={{ href: loginHref }}
            currentHref={currentHref}
            search={<CatalogSearch />}
            onMenuClick={menu.open}
            isMenuOpen={menu.isOpen}
            /*
              Режим «поверх героя» — только на главной: там первый экран
              полноэкранный и начинается от края, остальным страницам шапка
              нужна обычной, sticky с фоном.
            */
            isFloating={router.pathname === '/'}
            /*
              Во встроенном браузере Telegram шапка не прилипает: там она
              прилипала бы с полосой чужого контента над собой (подробности —
              в `Header.css.ts`). Заодно отменяется и режим «поверх героя».
            */
            isPinned={!isTelegramWebview}
            decor={<HeaderGarland />}
            cartDecor={<CartHat />}
          />

          {/*
            Панель рендерится порталом в конец `body`, поэтому лежать внутри
            шапки ей ничто не мешает: `position: sticky` шапки её не обрежет.
          */}
          <MobileMenu
            isOpen={menu.isOpen}
            onClose={menu.close}
            navigation={navigation}
            user={headerUser}
            loginLink={{ href: loginHref }}
            cartLink={{ href: '/cart' }}
            cartCount={isCartCountShown ? itemCount : 0}
            currentHref={currentHref}
          />
        </>
      }
      footer={
        <Footer
          columns={footerColumns}
          copyright={`© ${START_YEAR} Sululu`}
          note={<DeliveryNote />}
        />
      }
    >
      {children}
    </BaseLayout>
  )
}
