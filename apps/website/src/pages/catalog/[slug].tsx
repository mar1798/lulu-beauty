import React, { useState } from 'react'
import { useRouter } from 'next/router'
import type { GetStaticPaths, GetStaticProps } from 'next'
import type { ICategory, IProduct } from 'widgets/types'
import { Text } from 'widgets/atoms'
import { Breadcrumbs, PurchaseFacts } from 'widgets/molecules'
import { productImageAlt } from 'widgets/utils'
import { ProductDetails, ProductShelf } from 'widgets/organisms'
import { ProductTemplate } from 'widgets/templates'
import { useCart } from '@/contexts/CartContext'
import { SiteLayout } from '@/layouts/SiteLayout'
import { AddToCartButton } from '@/components/AddToCartButton'
import { CertificateProductPage } from '@/components/CertificateProductPage'
import { CartQuantityStepper } from '@/components/CartQuantityStepper'
import { ClosedCycleNotice } from '@/components/ClosedCycleNotice'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { WishlistButton } from '@/components/WishlistButton'
import { isApiError } from '@/services/apiErrors'
import { getProduct, listProducts, movedProductSlug } from '@/services/endpoints/catalog'
import { sharedActiveCycle, sharedCategories } from '@/services/staticData'
import { activeCycleFallback, type ISwrFallback } from '@/services/swrFallback'
import { brandPath } from '@/utils/brandPages'
import { categoryPath, categorySection } from '@/utils/categoryPages'
import { isCertificate } from '@/utils/certificatePages'
import { breadcrumbsLd, productLd } from '@/utils/jsonLd'
import {
  pickRelatedProducts,
  productBreadcrumbs,
  productPath,
  RELATED_FETCH_SIZE,
  shelfProduct,
} from '@/utils/productPages'
import { productSummary } from '@/utils/productSummary'
import { productDescription, productTitle } from '@/utils/seo'
import { PURCHASE_FACTS } from '@/utils/shopFacts'
import * as styles from '@/styles/product.css'

/**
 * Страница товара.
 *
 * `fallback: 'blocking'`, а не `true`: холодный адрес рендерится на сервере и
 * приезжает готовым — либо товаром, либо честным 404. Каркас в HTML не
 * попадает вовсе.
 *
 * Раньше здесь стоял `fallback: true` с расчётом на то, что каркас — редкость:
 * `getStaticPaths` пререндерит весь каталог, и холодным остаётся только товар,
 * добавленный импортом после сборки. **В проде этого расчёта не существует.**
 * Образ собирается без доступа к API (так задумано, см. `apps/website/Dockerfile`),
 * `getStaticPaths` уходит в свой `catch` и отдаёт пустой список — то есть
 * холодная генерация на проде не исключение, а единственный способ, которым
 * вообще появляется страница товара.
 *
 * А на холодном пути `fallback: true` на проде **зависал**: несуществующий
 * слаг не отдавал ни 404, ни каркас — соединение висело минутами (проверено на
 * `sululu.store`, 09.2026). Краулеру, впрочем, везло: для бота Next и так
 * рендерит блокирующе, и Googlebot получал свой 404 за 0,3 с — то есть рабочим
 * на проде был ровно тот путь, на который эта страница теперь переведена
 * целиком.
 *
 * Цена — ожидание сервера у первого посетителя холодного товара (сотни
 * миллисекунд). Дальше страница живёт в кеше ISR, а протухшую версию
 * `revalidate` отдаёт сразу и обновляет в фоне.
 */

const REVALIDATE_SECONDS = 60

/** Потолок публичной ручки списка (`page_size` в `catalog/router.py`). */
const PATHS_PAGE_SIZE = 100

/**
 * Предохранитель на случай, если каталог однажды вырастет до неприличного:
 * сборка не должна упираться в бесконечную пагинацию. Остальные товары
 * соберутся по первому заходу.
 */
const MAX_PREBUILT_PAGES = 20

const NOT_FOUND = 404

/**
 * Товар снят с продажи. Отдельный код от 404 не для красоты: адрес каталогу
 * знаком, и отвечать на него «ничего нет» — значит выбросить всё, что этот
 * URL успел накопить в поиске.
 */
const GONE = 410

interface IProductPageProps {
  product: IProduct
  /**
   * Категория товара. У товара приходит только `categoryId` — категория
   * резолвится здесь, на сервере; `null` — категории нет или она не нашлась.
   */
  category: ICategory | null
  /** Раздел этой категории; `null` — категория сама раздел или её нет. */
  section: ICategory | null
  /**
   * Полка «Другие товары {Бренд}» (`SEO_PLAN.md`, 3.4): до четырёх товаров
   * бренда без этого. Пусто — полки нет.
   */
  brandShelf: IProduct[]
  /** Полка «Похожие товары»: та же категория, без товаров полки бренда. */
  similarShelf: IProduct[]
  /** Имена категорий для карточек полок — только тех, что на них есть. */
  shelfCategoryNames: Record<string, string>
  /** Состояние сбора для кеша SWR — см. `services/swrFallback.ts`. */
  fallback: ISwrFallback
}

/** Все slug'и каталога, страница за страницей (ручка отдаёт максимум сотню за раз). */
const collectSlugs = async (): Promise<string[]> => {
  const slugs: string[] = []

  for (let page = 1; page <= MAX_PREBUILT_PAGES; page += 1) {
    const chunk = await listProducts({ page, pageSize: PATHS_PAGE_SIZE })

    slugs.push(...chunk.items.map(product => product.slug))

    if (slugs.length >= chunk.total || chunk.items.length === 0) {
      break
    }
  }

  return slugs
}

export const getStaticPaths: GetStaticPaths = async () => {
  try {
    return {
      paths: (await collectSlugs()).map(slug => ({ params: { slug } })),
      fallback: 'blocking',
    }
  } catch {
    // API недоступен на сборке — все страницы соберутся по первому обращению.
    return { paths: [], fallback: 'blocking' }
  }
}

export const getStaticProps: GetStaticProps<IProductPageProps, { slug: string }> = async ({
  params,
}) => {
  const slug = params?.slug

  if (slug === undefined) {
    return { notFound: true }
  }

  try {
    /*
      Три запроса параллельно, а не цепочкой: имя категории и состояние сбора
      не зависят от товара, а на холодном пути их последовательное ожидание
      складывалось в задержку самой генерации страницы.
    */
    const [product, categories, cycle] = await Promise.all([
      getProduct(slug),
      // Общие на всю сборку: одинаковы для всех двух тысяч карточек — см.
      // `services/staticData.ts`.
      sharedCategories().catch(() => []),
      sharedActiveCycle().catch(() => null),
    ])

    const category = categories.find(item => item.id === product.categoryId) ?? null
    const brandSlug = product.brandInfo?.slug ?? null

    /*
      Полки под товаром (`SEO_PLAN.md`, 3.4) - два запроса публичного списка,
      параллельно друг другу и уже после товара: бренд и категорию знает только
      он. Порядок выдачи - каталожный по умолчанию (новинки первыми), из неё
      полка берёт сначала то, что в наличии (`shelfOrder`).

      Полка - не товар: упавший запрос оставляет её пустой, а страницу живой.
      ISR закеширует страницу без полки на свои 60 секунд - это дешевле, чем
      отдать вместо товара ошибку. Товар без бренда из справочника полки бренда
      не получает: ссылаться «все товары» некуда.
    */
    const [brandCandidates, categoryCandidates] = await Promise.all([
      brandSlug === null
        ? []
        : listProducts({ brand: brandSlug, pageSize: RELATED_FETCH_SIZE })
            .then(page => page.items)
            .catch(() => []),
      category === null
        ? []
        : listProducts({ category: category.slug, pageSize: RELATED_FETCH_SIZE })
            .then(page => page.items)
            .catch(() => []),
    ])

    const related = pickRelatedProducts(product.id, brandCandidates, categoryCandidates)
    const shelfCategoryIds = new Set(
      [...related.brand, ...related.similar].map(item => item.categoryId)
    )

    return {
      props: {
        product,
        category,
        section: category === null ? null : categorySection(category, categories),
        brandShelf: related.brand.map(shelfProduct),
        similarShelf: related.similar.map(shelfProduct),
        shelfCategoryNames: Object.fromEntries(
          categories.filter(item => shelfCategoryIds.has(item.id)).map(item => [item.id, item.name])
        ),
        fallback: activeCycleFallback(cycle),
      },
      revalidate: REVALIDATE_SECONDS,
    }
  } catch (error) {
    /*
      Товар переименовали: старый адрес навсегда ведёт на новый (`SEO_PLAN.md`,
      задача 8.3). Здесь постоянная переадресация уместна, в отличие от снятия:
      переименование - осознанный выбор владельца, следующий сбор его не отменит,
      а накопленное адресом в поиске переходит к новому. Вернуть товару прежний
      адрес сервер позволяет, но это редкий случай, которого лучше избегать:
      браузеры запоминают 308 и могут уйти в петлю. Next отдаёт её как 308 — для
      поисковиков то же, что 301.
    */
    const moved = movedProductSlug(error)

    if (moved !== null) {
      return {
        redirect: { destination: `/catalog/${encodeURIComponent(moved)}`, permanent: true },
        revalidate: REVALIDATE_SECONDS,
      }
    }

    /*
      Снятый товар уводит в каталог, а не упирается в 404: страница у него была,
      на неё ссылались, и обрывать эти ссылки незачем (`SEO_PLAN.md`, задача 2.4).

      Переадресация **временная**, вопреки букве плана с его 301. Снятие товара
      здесь обратимо по устройству: импорт xlsx оживляет позицию, которую встретил
      снова (`apps/api/app/catalog/import_service.py`), и админка умеет
      восстанавливать вручную. Постоянную переадресацию браузер запоминает
      надолго — вернувшийся в следующем сборе товар открывался бы каталогом у
      всех, кто застал его снятым.

      Цель у 301 в плане — категория или бренд товара. Страница бренда уже есть
      (`/brands/<slug>`, 3.2), но бренда снятого товара здесь не узнать: тела у
      410 нет, и это намеренно — цену и наличие снятого товара наружу отдавать
      нечего. Когда появятся страницы категорий (3.1), решим, куда вести.
    */
    if (isApiError(error) && error.status === GONE) {
      return {
        redirect: { destination: '/catalog', permanent: false },
        revalidate: REVALIDATE_SECONDS,
      }
    }

    // Слага не было вовсе — честный 404, как и раньше.
    if (isApiError(error) && error.status === NOT_FOUND) {
      return { notFound: true, revalidate: REVALIDATE_SECONDS }
    }

    throw error
  }
}

/**
 * Картинка превью — главная фотография товара, как её выбирает и карточка
 * каталога: помеченная `isPrimary`, иначе первая по порядку. Адрес берётся из
 * API как есть: там он уже абсолютный (`PUBLIC_FILES_BASE_URL`), а `og:image`
 * другого и не принимает. Подпись — та же, что у фото на странице
 * (`productImageAlt`): марка и название, а не описание.
 */
function previewImage(product: IProduct): { url: string; alt: string } | undefined {
  const image = product.images.find(candidate => candidate.isPrimary) ?? product.images[0]

  return image === undefined ? undefined : { url: image.url, alt: productImageAlt(product, image) }
}

/**
 * Карточки полки - те же, что в каталоге: ссылка на товар, «в корзину» у
 * того, что есть в сборе, и сердце избранного.
 */
function shelfCards(
  products: IProduct[],
  categoryNames: Record<string, string>
): Pick<
  React.ComponentProps<typeof ProductShelf>,
  'products' | 'buildHref' | 'categoryNames' | 'renderAction' | 'renderMediaAction'
> {
  return {
    products,
    categoryNames,
    buildHref: item => productPath(item.slug),
    renderAction: item =>
      item.inStock ? <AddToCartButton product={item} isCompact={true} /> : null,
    renderMediaAction: item => <WishlistButton productId={item.id} productName={item.name} />,
  }
}

/*
  Пропсы всегда полные: `fallback: 'blocking'` не отдаёт кадр без данных —
  страница либо отрендерена с товаром, либо это уже 404.
*/
const ProductPage: React.FC<IProductPageProps> = ({
  product,
  category,
  section,
  brandShelf,
  similarShelf,
  shelfCategoryNames,
}) => {
  const path = productPath(product.slug)
  /*
    Та же категория с разделом впереди — «Уход за лицом > Умывашки», в JSON-LD.
    Для категории верхнего уровня - просто её имя.
  */
  const categoryTrail =
    category === null
      ? null
      : section === null
        ? category.name
        : `${section.name} > ${category.name}`
  const { cart } = useCart()

  /*
    Выбранный объём. Состояние страницы, а не виджета: от него зависит и цена
    в `ProductDetails`, и то, что положит «в корзину», — держать это решение
    в двух местах значит рано или поздно разойтись.

    В состоянии лежит только явный выбор человека, а не «текущий объём»:
    выбранный вычисляется из него и товара. Поэтому сбрасывать ничего не надо
    при переходе на другой товар клиентской навигацией — чужой id просто не
    найдётся среди его объёмов, — и не нужен эффект, который на первом кадре
    показывал бы цену не того объёма.

    По умолчанию — первый объём в наличии, иначе просто первый: открывать
    страницу на кончившихся 30 мл, когда рядом есть 50, значит показывать
    товар недоступным, хотя он продаётся.
  */
  const [chosenVariantId, setChosenVariantId] = useState<string | null>(null)
  /*
    Вариант из адреса (`?variant=<id>`). Микроразметка даёт каждому варианту
    свой адрес (`variantUrl` в `utils/jsonLd.ts`), и страница обязана по нему
    открываться сразу на этом объёме и тоне — с его ценой, наличием и фото:
    без этого Google не принимает варианты одной страницы. Страница
    статическая, параметр виден только после гидратации (`router.query`
    пустой на сервере), поэтому первый кадр - вариант по умолчанию, а не
    расхождение разметки. Явный выбор человека важнее адреса.
  */
  const router = useRouter()
  const queryVariantId = typeof router.query.variant === 'string' ? router.query.variant : null
  const selected =
    product.variants.find(variant => variant.id === chosenVariantId) ??
    product.variants.find(variant => variant.id === queryVariantId) ??
    product.variants.find(variant => variant.inStock) ??
    product.variants[0] ??
    null
  const selectedVariantId = selected?.id ?? null

  /*
    Выбор варианта попадает и в адрес — `replace`, без новой записи в истории
    и без перезапроса данных (`shallow`): ссылка, которой поделились, открывает
    тот же тон. Канонический адрес страницы от этого не меняется.
  */
  const selectVariant = (variantId: string): void => {
    setChosenVariantId(variantId)
    void router.replace(
      { pathname: router.pathname, query: { ...router.query, variant: variantId } },
      undefined,
      { shallow: true, scroll: false }
    )
  }

  /*
    Наличие выбранного объёма. `product.inStock` — запасной ответ для товара
    без объёмов вовсе: у него самого есть и цена, и остаток.
  */
  const isAvailable = selected?.inStock ?? product.inStock

  /*
    Выбранный объём уже в заявке. Знать об этом должна страница, а не одна
    кнопка: от этого зависит вся строка действий — и кнопка, и выезжающее
    рядом количество.
  */
  const isInCart =
    selectedVariantId !== null &&
    cart?.items.some(item => item.variantId === selectedVariantId) === true

  /*
    Одна цепочка на видимые крошки и на разметку: список в `BreadcrumbList`
    обязан совпадать с нарисованным звено в звено, а два отдельных массива
    рано или поздно разъезжаются. Звенья категорий ведут на их страницы;
    бренда в цепочке нет намеренно - см. `productBreadcrumbs`.
  */
  const breadcrumbs = productBreadcrumbs(product, category, section)
  const brandHref =
    product.brandInfo === undefined || product.brandInfo === null
      ? undefined
      : brandPath(product.brandInfo.slug)

  return (
    <SiteLayout>
      <PageMeta
        title={productTitle(product)}
        description={productDescription(product)}
        path={path}
        image={previewImage(product)}
      />

      <JsonLd data={productLd(product, categoryTrail)} />
      <JsonLd data={breadcrumbsLd(breadcrumbs)} />

      <ProductTemplate
        breadcrumbs={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={product.name}
          />
        }
      >
        <ClosedCycleNotice />

        <ProductDetails
          product={product}
          categoryName={category?.name ?? null}
          /*
            Метка категории - явная ссылка на её страницу (`SEO_PLAN.md`, 3.4),
            рядом с названием; крошки выше ведут туда же и ещё к разделу.
          */
          categoryHref={category === null ? undefined : categoryPath(category.slug)}
          /*
            Метка бренда ведёт на страницу бренда (`SEO_PLAN.md`, 3.2) - адрес
            из справочника. Товар, сохранённый прошлым релизом без бренда из
            справочника, остаётся с меткой без ссылки.
          */
          brandHref={brandHref}
          /*
            Предложение-факт под описанием (`SEO_PLAN.md`, 9.3): что за
            товар, цена, куда доставят - одной фразой, которую можно
            процитировать. Собрано из полей товара, а не из выбранного
            варианта: оно в HTML с сервера и обязано совпадать с разметкой,
            а выбор варианта появляется только после гидратации.
          */
          summary={productSummary(
            product,
            category === null ? null : { name: category.name, parentId: category.parentId }
          )}
          selectedVariantId={selectedVariantId}
          onSelectVariant={selectVariant}
          /*
            Объём в корзине — не товар: у товара с несколькими объёмами один
            может лежать в заявке, а показанный сейчас — нет, и строка
            действий обязана говорить про выбранный.
          */
          isInCart={isInCart}
          quantity={
            <CartQuantityStepper variantId={selectedVariantId} productName={product.name} />
          }
          action={
            /*
              Наличие — свойство выбранного объёма, а не товара: у товара
              `inStock` значит «хоть один объём есть», и на кончившихся 30 мл
              кнопка обещала бы то, чего сейчас не купить.

              Кнопка при этом остаётся на месте погашенной, а не подменяется
              текстом: переключатель объёма выше даёт выбрать и кончившийся
              размер, и человек должен видеть, что именно поменялось от его
              выбора, — а исчезающее и возвращающееся действие читается как
              сломавшаяся страница.
            */
            <AddToCartButton
              product={product}
              variantId={selectedVariantId}
              size="lg"
              /*
                Во всю ширину слота: на узком экране кнопка занимает строку за
                вычетом сердца, на десктопе слот сам сжат по содержимому.
              */
              isFullWidth={true}
              disabled={!isAvailable}
            />
          }
          secondaryAction={
            <WishlistButton
              productId={product.id}
              productName={product.name}
              withTooltip={true}
              size="lg"
            />
          }
          note={
            /*
              Не «нет в наличии», а «нет в сборе»: товар не кончился на складе,
              его просто нет в текущем заказе — так устроен магазин, и человеку
              честнее сказать это словами модели.

              Вторая фраза — не обещание, а описание того, что и так работает:
              открытие сбора бот объявляет всем, кто с ним связан
              (`notify_cycle_opened`), а избранное к этому моменту ждёт рядом.
              Отдельной кнопки «сообщить, когда появится» из плана нет
              намеренно: подписки на товар в бэкенде не существует, и рисовать
              кнопку под несуществующее уведомление — врать интерфейсом.
            */
            isAvailable ? undefined : (
              <Text tone="muted" size="sm">
                Сейчас товара нет в сборе. Добавьте в избранное - бот напишет, когда откроется
                следующий.
              </Text>
            )
          }
        />

        {/*
          Полки под товаром (`SEO_PLAN.md`, 3.4): ссылки на соседние товары,
          бренд и категорию - в HTML с сервера, их видит и поисковик. Пустая
          полка не рисуется (`ProductShelf`).
        */}
        {product.brandInfo !== undefined && product.brandInfo !== null && (
          <ProductShelf
            title={`Другие товары ${product.brandInfo.name}`}
            link={
              brandHref === undefined
                ? undefined
                : { label: `Все товары ${product.brandInfo.name}`, href: brandHref }
            }
            {...shelfCards(brandShelf, shelfCategoryNames)}
          />
        )}

        {category !== null && (
          <ProductShelf
            title="Похожие товары"
            link={{
              label: `Все товары категории «${category.name}»`,
              href: categoryPath(category.slug),
            }}
            {...shelfCards(similarShelf, shelfCategoryNames)}
          />
        )}

        {/*
          «Коротко о покупке» (`SEO_PLAN.md`, 8.5): доставка, оплата, как
          заказать - одинаково для всех товаров, из `utils/shopFacts.ts`.
          Стоит последним, под «Похожими товарами»: карточка и полки - то, ради
          чего пришли, а справка о покупке - для тех, кто дочитал. Рендерится
          вместе со страницей (ISR), то есть лежит в HTML: его читают и
          поисковик, и тот, кто пришёл из поиска по фото.
        */}
        <div className={styles.facts}>
          <PurchaseFacts facts={PURCHASE_FACTS} />
        </div>
      </ProductTemplate>
    </SiteLayout>
  )
}

/**
 * Дизайн подарочного сертификата живёт по тому же адресу, что и товар, но
 * страница у него своя (`CertificateProductPage`). Развилка снаружи, а не
 * `if` внутри `ProductPage`: хуки товарной страницы нельзя пропустить, а
 * сертификату они не нужны. Полки и «Коротко о покупке» он не получает.
 */
const ProductOrCertificatePage: React.FC<IProductPageProps> = props =>
  isCertificate(props.product) ? (
    <CertificateProductPage product={props.product} />
  ) : (
    <ProductPage {...props} />
  )

export default ProductOrCertificatePage
