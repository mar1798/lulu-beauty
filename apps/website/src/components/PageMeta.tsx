import Head from 'next/head'
import React from 'react'
import { absoluteUrl, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE } from '@/utils/seo'

/**
 * Превью ссылки: `og:*` и то, что к ним прилагается.
 *
 * Разделено на две части намеренно. `SiteMeta` — постоянная, её рисует `_app`
 * один раз на все страницы, включая приватные (корзину, вход, аккаунт): те
 * своего описания не заслуживают, но и голой ссылкой в мессенджере выглядеть
 * не должны. `PageMeta` — сменная, её ставит публичная страница поверх.
 *
 * Перекрытие держится на `key`: `next/head` схлопывает одноимённые теги,
 * оставляя **последний** — а Head страницы рисуется после Head из `_app`.
 * Без `key` дедупликации не будет вовсе: по атрибуту `property` она не
 * работает, только по `name`/`http-equiv`/`charSet` и явному ключу.
 */

/**
 * Витрина сайта для превью: та же сцена, что на главной, с подписью марки.
 * Лежит в `public`; размеры нигде не объявляются — страница товара подменяет
 * картинку своей, а её размеров API не отдаёт, и одно объявление на две разные
 * картинки соврало бы. Скрапер измеряет файл сам.
 */
const SITE_IMAGE = {
  path: '/og-image.png',
  alt: 'Sululu - косметика и уход по выгодным ценам',
} as const

/** Постоянная часть превью. Только для `_app`. */
export const SiteMeta: React.FC = () => (
  <Head>
    {/*
      Свой viewport вместо умолчания Next — ради `interactive-widget`: с
      `resizes-content` экранная клавиатура на Android ужимает саму страницу, и
      `100dvh`-панели (поиск) не уходят под неё. iOS атрибут игнорирует — там
      высоту считает `visualViewport` (см. `HeaderSearch`).
    */}
    <meta
      key="viewport"
      name="viewport"
      content="width=device-width, initial-scale=1, interactive-widget=resizes-content"
    />
    <meta key="og:site_name" property="og:site_name" content={SITE_NAME} />
    <meta key="og:type" property="og:type" content="website" />
    <meta key="og:locale" property="og:locale" content="ru_RU" />
    <meta key="og:title" property="og:title" content={SITE_TITLE} />
    <meta key="og:description" property="og:description" content={SITE_DESCRIPTION} />
    <meta key="og:image" property="og:image" content={absoluteUrl(SITE_IMAGE.path)} />
    <meta key="og:image:alt" property="og:image:alt" content={SITE_IMAGE.alt} />
    {/* Карточка во всю ширину — иначе X покажет картинку квадратной миниатюрой сбоку. */}
    <meta key="twitter:card" name="twitter:card" content="summary_large_image" />
  </Head>
)

interface IPageMetaProps {
  /** Заголовок вкладки, он же заголовок превью. */
  title: string
  /** Без него страница наследует описание сайта — это лучше пустого превью. */
  description?: string
  /**
   * Путь страницы со слэша (`/catalog`); отсюда собираются абсолютные `og:url`
   * и `canonical`. Именно **путь**, без query-параметров: у каталога вид
   * задаётся ими (`?brand=`, `?page=`), но статика под всеми ними одна и та
   * же, и канонический адрес у них общий — сам `/catalog`. Чистый
   * `?category=<slug>` сюда не доходит: его переадресует на страницу категории
   * `proxy.ts` (`utils/categoryPages.ts`).
   */
  path: string
  /** Абсолютный адрес своей картинки — фотография товара вместо общей витрины. */
  image?: { url: string; alt: string }
  /**
   * Не индексировать страницу, но ходить по её ссылкам (`noindex, follow`):
   * публичная страница, которой пока нечего сказать поисковику, — страница
   * бренда без текста владельца (`utils/brandPages.ts`). `canonical` остаётся.
   */
  isNoindex?: boolean
}

/** Сменная часть превью. Для публичных страниц — приватным хватает `SiteMeta`. */
export const PageMeta: React.FC<IPageMetaProps> = ({
  title,
  description,
  path,
  image,
  isNoindex = false,
}) => (
  <Head>
    <title>{title}</title>
    {isNoindex && <meta key="robots" name="robots" content="noindex, follow" />}
    <link key="canonical" rel="canonical" href={absoluteUrl(path)} />
    <meta key="og:title" property="og:title" content={title} />
    <meta key="og:url" property="og:url" content={absoluteUrl(path)} />

    {description !== undefined && (
      <>
        <meta name="description" content={description} />
        <meta key="og:description" property="og:description" content={description} />
      </>
    )}

    {image !== undefined && (
      <>
        <meta key="og:image" property="og:image" content={image.url} />
        <meta key="og:image:alt" property="og:image:alt" content={image.alt} />
      </>
    )}
  </Head>
)
