import React, { useRef } from 'react'
import type { GetStaticProps } from 'next'
import type {
  ICategory,
  IDecorSpot,
  IOrderCycle,
  IBannerSlide,
  IBannerSlideDto,
  IProduct,
  IStep,
} from 'widgets/types'
import { Badge, Button, Float, Parallax, Reveal } from 'widgets/atoms'
import {
  BrandMarquee,
  CategoryTiles,
  DEADLINE_URGENT_HOURS,
  DeadlineCountdown,
  DecorField,
  HomeSection,
  ProductCard,
  SectionHeading,
  ShowcaseMore,
  StatusPanel,
  StepList,
} from 'widgets/molecules'
import { useCountdown } from 'widgets/hooks'
import { FaqAccordion, HomeCta, HomeHero, ProductGrid, PromoCarousel } from 'widgets/organisms'
import { HomeTemplate } from 'widgets/templates'
import { pluralize, staggerDelay, topLevelCategories } from 'widgets/utils'
import { SiteLayout } from '@/layouts/SiteLayout'
import { AddToCartButton } from '@/components/AddToCartButton'
import { DeliveryNote } from '@/components/DeliveryNote'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { WishlistButton } from '@/components/WishlistButton'
import { useActiveCycle } from '@/hooks/useActiveCycle'
import { useCycleExpiryRefresh } from '@/hooks/useCycleExpiryRefresh'
import { useTelegramWebview } from '@/hooks/useTelegramWebview'
import { CardHat, Decor, Snowfall, type DecorName } from '@/seasonal/NewYear'
import { getActiveCycleOrNull } from '@/services/endpoints/cycles'
import { listBrands, listCategories, listProducts } from '@/services/endpoints/catalog'
import { listBannerFeed } from '@/services/endpoints/banners'
import { activeCycleFallback, type ISwrFallback } from '@/services/swrFallback'
import { toBannerSlides } from '@/utils/banners'
import { INSTAGRAM_URL } from '@/utils/contacts'
import { faqLd } from '@/utils/jsonLd'
import { SITE_DESCRIPTION, SITE_TITLE } from '@/utils/seo'
import { publicConfig } from '@/сonfig'

/**
 * Главная.
 *
 * Статика с ISR, как и каталог: и сбор, и подборка меняются медленно, а
 * первый экран обязан приезжать без единого запроса из браузера.
 *
 * Отсутствие открытого сбора — **штатное** состояние витрины (`GET
 * /cycles/active` отдаёт 404), а не сбой: страница в нём рендерится целиком,
 * меняются только надзаголовок и слот таймера.
 */

const REVALIDATE_SECONDS = 60

/** Подборка на главной — одна строка сетки на широком экране. */
const FRESH_COUNT = 8

/**
 * Сколько карточек стоит в витрине героя. Ряд, а не сетка: см. `HomeHero`.
 * Столько же товаров владелец может отметить для главной
 * (`MAX_FEATURED_PRODUCTS` на бэкенде).
 */
const SHOWCASE_COUNT = 3

/**
 * Ручная лесенка страницы: сначала заголовок секции, через две ступени —
 * её содержимое. Шаг берём из общей лесенки виджетов, чтобы страница и
 * `CategoryTiles`/`FaqAccordion` шли одним ритмом.
 */
const SECTION_CONTENT_DELAY = staggerDelay(2)

/** Мини-сцену (`visual`) каждому шагу выбирает страница: виджет data-free. */
const STEPS: IStep[] = [
  {
    title: 'Соберите корзину',
    description: 'Каталог открыт всегда. Товары появляются перед каждым сбором',
    visual: 'cart',
  },
  {
    title: 'Оформите заявку',
    description: 'Заявка уходит нам и ждёт решения - на сайте ничего не списывается',
    visual: 'request',
  },
  {
    title: 'Дождитесь подтверждения',
    description: 'После закрытия сбора мы подтвердим заявку - уведомление придёт в Telegram',
    visual: 'confirm',
  },
  {
    title: 'Получите товар',
    description:
      'Когда заказ приедет, мы свяжемся с вами и обсудим варианты доставки или самовывоза',
    visual: 'handover',
  },
]

/**
 * Новогодняя иконка шага (`StepList.renderIcon`) по порядковому номеру. Шагов
 * четыре, иконок четыре; для лишнего шага иконки нет, а не повтор.
 */
const STEP_DECOR: readonly DecorName[] = ['stocking', 'snowflake', 'tree', 'gift-box']

/**
 * Новогодний декор героя: снег на весь слой и справа ёлка с подарком (ёлка с 768 px, подарок
 * с 1024 px, ниже уступают контенту). Слой абсолютный и вне потока (`HomeHero.decor`), а
 * картинки с `loading="lazy"` меньше фотографии витрины - LCP героя они не меняют.
 * Вне сезона `Snowfall` и `Decor` отдают `null`, слот пуст и скрыт.
 */
const HERO_DECOR = (
  <>
    <Snowfall />
    <Decor name="gift-box" size={96} className="ny-hero-gift" />
    <Decor name="tree" size={140} className="ny-hero-tree" />
  </>
)

/**
 * Угол Telegram-блока: белый снег и снежинка (`HomeCta.background`). Снежинка только с 641 px:
 * на 360 px она ложится под вторую строку приписки под кнопкой (кнопку не задевает, но
 * читаемость строки хуже), поэтому на телефоне остаётся один снег.
 */
const CTA_DECOR = (
  <>
    <Snowfall tone="white" />
    <Decor name="snowflake-white" size={72} className="ny-decor--corner ny-decor--hide-mobile" />
  </>
)

/** Все ответы опираются на факты о реальном поведении сайта — без обещаний. */
const FAQ_ITEMS = [
  {
    question: 'Чем заявка отличается от заказа?',
    answer:
      'Заявка - это список того, что вы хотите взять в текущем сборе. Она уходит нам, а не в оплату: денег на сайте не списывают.',
  },
  {
    question: 'Почему нельзя оплатить на сайте?',
    answer:
      'Онлайн-оплаты нет вовсе. Мы собираем общий заказ и подтверждаем заявки после закрытия сбора - тогда бот пришлёт в Telegram сумму и реквизиты для перевода, а чек об оплате можно отправить ему же.',
  },
  {
    question: 'Что будет с ценой, если она изменится?',
    answer:
      'Пока заявка ждёт подтверждения, цена в ней идёт вслед за каталогом - если товар подорожает или подешевеет, бот пришлёт об этом уведомление. После подтверждения цены в заявке уже не меняются.',
  },
  {
    question: 'Из чего складывается цена?',
    answer:
      'Из стоимости товара на момент сбора и доставки. И то и другое меняется от сбора к сбору, поэтому одна и та же позиция может стоить по-разному.',
  },
  {
    question: 'Сколько дней обрабатывается заявка?',
    answer:
      'До 3-4 рабочих дней после закрытия сбора. За это время бот пришлёт в Telegram уведомление, что заявка подтверждена, вместе с суммой и реквизитами для оплаты.',
  },
  {
    question: 'Как я узнаю, что заявку подтвердили?',
    answer:
      'Уведомление придёт в Telegram от бота. Звонить вам никто не будет: подтверждение приходит в чат, а о выдаче договариваются уже после него.',
  },
  {
    // Сверено с `apps/api/app/orders/service.py`: правка — пока заявка PENDING
    // и сбор открыт, возврат отменённой — пока сбор открыт.
    question: 'Можно ли изменить или отменить заявку?',
    answer:
      'Пока сбор открыт и заявка ещё не подтверждена - да: в разделе «Мои заявки» можно поменять состав и отменить заявку. Отменённую, пока сбор открыт, можно вернуть обратно.',
  },
  {
    question: 'Как связаться с магазином?',
    answer:
      'Через бота в Telegram: кнопка «✍️ Написать Sululu» в меню передаст ваше сообщение магазину, и ответ придёт туда же. Писать боту можно после первого входа на сайт. Или напишите напрямую в {link}.',
    action: { label: 'Instagram магазина', link: { href: INSTAGRAM_URL, target: '_blank' } },
  },
  {
    question: 'Как войти, если у меня нет пароля?',
    answer:
      'Пароля нет ни у кого. Вы открываете вход, подтверждаете его в чате бота - и возвращаетесь на сайт уже вошедшим. Аккаунт заводится там же, когда вы делитесь контактом с ботом.',
  },
  {
    question: 'Сбора сейчас нет - что делать?',
    answer:
      'Каталог открыт всегда, но корзина работает только при открытом сборе. Добавляйте понравившееся в избранное: список сохранится, и когда откроется следующий сбор, товары из него можно будет добавить в корзину.',
  },
]

/**
 * Фоновые декоративные пятна — PNG из `public/assets`, размеры файлов
 * настоящие (иначе CLS и `fill`-режим адаптера). `alt` пустой: пятна лежат
 * под `aria-hidden` и ничего не сообщают.
 *
 * Инварианты ревизии 2 (их проверяет приёмка, грепом): отступ от края
 * (`offsetX`) неотрицателен — за край уходит только ореол; `top` (центр
 * пятна) в диапазоне 32–68 %; размер — только ступенью `size`; не больше
 * двух пятен на секцию. Пятно теперь стоит четырёх композиторских слоёв
 * (параллакс, левитация, ореол, картинка) — третье уронило бы кадры на
 * среднем Android.
 *
 * `floatPhase` у соседних пятен разный — левитация не должна идти в такт.
 *
 * `isFlipped` здесь не используется ни у одного пятна: на этикетках баночек
 * есть надписи, и отзеркаленная — читается не как «другая баночка», а как
 * ошибка вёрстки. Флаг придуман против повтора одной картинки дважды, а на
 * странице все семь PNG разные, так что повторять нечего.
 */
const spot = (src: string, placement: Omit<IDecorSpot, 'image'>): IDecorSpot => ({
  image: { src, alt: '', width: 1024, height: 1536 },
  ...placement,
})

/*
  Пятна героя, ревизия 3. Раньше правая зона первого экрана пустовала, и туда
  вставала крупная баночка; теперь там витрина товаров, и декор ушёл в боковые
  канавы — между краем экрана и `Container`, ровно как в плотных секциях ниже.
  Оба пятна поэтому стали на ступень мельче и с маленькими отступами: чем
  больше отступ, тем глубже баночка уходит под непрозрачные карточки.

  Приоритетной загрузки здесь больше нет ни у одного пятна. LCP первого экрана
  теперь — фотография первого товара витрины (`isPriority` у `ProductCard`), и
  приоритет ушёл туда: тратить его на картинку, которая ничего не продаёт,
  незачем, а два приоритетных изображения на экран — это отсутствие приоритета.
*/
const HERO_SPOTS = [
  spot('/assets/anua.png', {
    /*
      Не `isStrong`: до `lg` витрина уезжает под текст, и на мобильном пятно
      оказывается под строками заголовка — а флаг общий на все ширины.
    */
    side: 'right',
    offsetX: 'clamp(8px, 1.5vw, 24px)',
    top: '38%',
    size: 'md',
    depth: 0.5,
    floatPhase: 0,
  }),
  spot('/assets/celimax serum.png', {
    /*
      Левая канава на высоте таймера и кнопок. Отступ маленький: баночка должна
      выглядывать из-за них краем, а не уходить под них целиком — вглубь экрана
      её тянуть некуда, кнопки стоят от левого края `Container`.
    */
    side: 'left',
    offsetX: 'clamp(8px, 4vw, 64px)',
    top: '64%',
    size: 'sm',
    depth: 0.8,
    floatPhase: 0.55,
    halo: 'accent',
  }),
]

/*
  В секциях с плотным контентом (чипы, карточки шагов) пятно живёт в боковой
  канаве между краем экрана и `Container` — отступ поэтому маленький: чем он
  больше, тем глубже баночка уходит под непрозрачные карточки.
*/
const CATALOG_SPOTS = [
  spot('/assets/manyo toner.png', {
    side: 'right',
    offsetX: 'clamp(8px, 1.5vw, 24px)',
    top: '40%',
    size: 'md',
    depth: 0.65,
    floatPhase: 0.3,
    isStrong: true,
  }),
  spot('/assets/round lab cleanser.png', {
    side: 'left',
    offsetX: 'clamp(8px, 1vw, 16px)',
    top: '66%',
    size: 'sm',
    depth: 0.3,
    floatPhase: 0.8,
    halo: 'accent',
  }),
]

const STEPS_SPOTS = [
  spot('/assets/centella oil.png', {
    side: 'left',
    offsetX: 'clamp(8px, 1vw, 16px)',
    top: '38%',
    size: 'md',
    depth: 0.5,
    floatPhase: 0.2,
  }),
  spot('/assets/medicube toner.png', {
    side: 'right',
    offsetX: 'clamp(8px, 1.5vw, 24px)',
    top: '54%',
    size: 'lg',
    depth: 0.85,
    floatPhase: 0.65,
    isStrong: true,
  }),
]

/*
  FAQ — единственная секция без своего пятна, и на ней страница перед плашкой
  CTA заметно пустеет. Пятно одно и справа: аккордеон занимает всю ширину
  `Container`, поэтому баночка живёт в боковой канаве — отступ такой же
  маленький, как у остальных плотных секций, иначе она уйдёт под строки
  вопросов. `md`, а не `lg`: секция растёт по числу открытых ответов, и
  ступень подобрана под её минимальную высоту.
*/
const FAQ_SPOTS = [
  spot('/assets/dr.alteya cream.png', {
    side: 'right',
    offsetX: 'clamp(8px, 1.5vw, 24px)',
    top: '46%',
    size: 'md',
    depth: 0.45,
    floatPhase: 0.45,
    halo: 'accent',
  }),
]

interface IHomePageProps {
  /** `null` — открытого сбора нет либо API был недоступен на сборке. */
  cycle: IOrderCycle | null
  /** Свежая подборка: новые товары в наличии. */
  fresh: IProduct[]
  /**
   * Карточки героя: сперва отмеченные владельцем (`isFeatured`), а свободные
   * места — свежими товарами из подборки. Отметок может не быть вовсе или
   * быть меньше трёх, и полупустой ряд на первом экране читался бы как поломка.
   */
  showcase: IProduct[]
  /**
   * Сколько товаров в каталоге — для строки доверия под кнопками и подписи
   * замыкающей плитки витрины. Не `fresh.length`: тот ограничен `FRESH_COUNT`
   * и сообщил бы «8 товаров» про каталог из двух сотен.
   *
   * Все товары, без фильтров, а не только в наличии: ссылка ведёт в каталог,
   * и там «Найдено товаров» должно совпасть с обещанным здесь числом.
   */
  productCount: number
  categories: ICategory[]
  brands: string[]
  /**
   * Лента карусели под блоком «Заявка вместо оплаты»: идущие акции с баннером и
   * новости владельца в его порядке (`GET /banners`). Пусто и при недоступном
   * API: карусель - украшение, главная из-за неё не падает.
   */
  slides: IBannerSlide[]
  /** Тот же сбор, но для кеша SWR: его читают кнопки «в корзину» в подборке. */
  fallback: ISwrFallback
}

export const getStaticProps: GetStaticProps<IHomePageProps> = async () => {
  /*
    Каждый запрос со своим `catch`: недоступный на сборке API не должен ронять
    `next build`, а пустая подборка не повод прятать сбор (и наоборот).
  */
  const [cycle, page, all, picked, categories, brands, feed] = await Promise.all([
    getActiveCycleOrNull().catch(() => null),
    listProducts({ pageSize: FRESH_COUNT, inStock: true }).catch((): { items: IProduct[] } => ({
      items: [],
    })),
    /*
      Счётчик — отдельным запросом: подборка набирается только из товаров в
      наличии, а число должно совпасть с каталогом, где показаны все.
    */
    listProducts({ pageSize: 1 }).catch(() => ({ total: 0 })),
    /*
      Без `inStock`: отметку ставит владелец, и молча прятать выбранный им
      товар, когда он кончился, значило бы спорить с его выбором. Снять
      отметку — его же решение.
    */
    listProducts({ featured: true, pageSize: SHOWCASE_COUNT }).catch((): { items: IProduct[] } => ({
      items: [],
    })),
    listCategories().catch((): ICategory[] => []),
    listBrands().catch((): string[] => []),
    listBannerFeed().catch((): IBannerSlideDto[] => []),
  ])

  const pickedIds = new Set(picked.items.map(product => product.id))
  const showcase = [
    ...picked.items,
    ...page.items.filter(product => !pickedIds.has(product.id)),
  ].slice(0, SHOWCASE_COUNT)

  return {
    props: {
      cycle,
      fresh: page.items,
      showcase,
      productCount: all.total,
      categories,
      brands,
      slides: toBannerSlides(feed),
      fallback: activeCycleFallback(cycle),
    },
    revalidate: REVALIDATE_SECONDS,
  }
}

/**
 * Левитация карточек витрины: у каждой своя.
 *
 * Фазы не по возрастанию намеренно — соседние по ряду карточки должны
 * расходиться сильнее, чем крайние между собой, иначе кластер качается волной
 * слева направо. Амплитуды разные по той же причине: при равном ходе три
 * карточки идут по одной дуге, просто вразнобой, и кластер всё ещё читается
 * как один качающийся объект. Ход у всех маленький — под слоем живой текст и
 * кликабельная ссылка, а не приглушённая картинка.
 */
const SHOWCASE_FLOAT = [
  { phase: 0, distance: 5 },
  { phase: 0.62, distance: 2 },
  { phase: 0.28, distance: 4 },
]

/**
 * Ширина карточки витрины: лента до `lg`, треть правой колонки после.
 *
 * Ступень `xl` — не лишняя точность, а потолок. `Container` перестаёт расти на
 * 1200px, то есть с ~1240px карточка кластера стоит фиксированные ~180px, а
 * доля экрана продолжала бы расти: на 2560px `15vw` просит 384px — вдвое
 * больше нужного, и это притом что первая карточка идёт приоритетной и её
 * тянет `<link rel=preload>` ещё до раскладки. Ниже `xl` доля считает верно
 * (на 1024px это 154px против нужных ~145).
 */
const SHOWCASE_SIZES = { fb: '44vw', lg: '15vw', xl: 180 } as const

/**
 * Герой целиком — отдельным компонентом, а не куском `HomePage`.
 *
 * Дело в таймере: `useCountdown` тикает раз в секунду, и в `HomePage` этот тик
 * перерисовывал бы всю главную — четыре `DecorField`, сетку подборки с
 * кнопками, ленту брендов, аккордеон. Здесь он перерисовывает только героя, а
 * тяжёлые слоты (фон и карточки витрины) приходят сюда пропсами: элементы
 * созданы снаружи, между тиками это одни и те же ссылки, и React пропускает их
 * поддеревья целиком.
 *
 * Состояние сбора считает страница, а не виджет: сбор — данные сайта, герою
 * про заявки знать не положено. Порог «меньше суток» берём тот же, которым
 * живёт таймер (`DEADLINE_URGENT_HOURS`), — правило одно, а не два.
 */
const HeroCycle: React.FC<{
  cycle: IOrderCycle | null
  note?: string
  background: React.ReactNode
  showcase?: React.ReactNode
  showcaseMore?: React.ReactNode
}> = ({ cycle, note, background, showcase, showcaseMore }) => {
  const { days, hours, isExpired, isReady } = useCountdown(cycle?.deadlineAt ?? null)
  const isTelegramWebview = useTelegramWebview()

  /*
    Приведение ниже чинит только героя, а витрина подборки с кнопками «в
    корзину» осталась бы при устаревшем сборе. Поэтому на нуле таймера сбор
    ещё и перепроверяется — тогда страница целиком узнаёт о закрытии, а не
    один блок на ней.
  */
  useCycleExpiryRefresh(cycle?.deadlineAt ?? null)

  /*
    Истёкший дедлайн приводится к «сбора нет»: страница статическая с
    `revalidate: 60`, а сбор закрывает планировщик API со своим интервалом, так
    что минуту-другую после дедлайна `cycle` ещё приезжает открытым. Без этой
    ветки метка показывала бы живую пульсирующую точку и «сбор открыт» над
    нулевым таймером — три взаимоисключающих сигнала разом.

    Открытый сбор — это сам `cycle`, а не флаг рядом с ним: так у панели с
    таймером дедлайн виден типам, и `deadlineAt` не приходится подпирать
    пустой строкой.
  */
  const openCycle = isReady && isExpired ? null : cycle
  const isUrgent = openCycle !== null && isReady && days === 0 && hours < DEADLINE_URGENT_HOURS

  return (
    <HomeHero
      title={['Косметика', 'по выгодным ценам']}
      /*
        Во встроенном браузере Telegram шапка стоит в потоке (`isPinned` в
        `SiteLayout`), и отступ под неё над заголовком был бы пустотой.
      */
      hasOverlayHeader={!isTelegramWebview}
      description="Заказываем общим объёмом и напрямую - поэтому и цены выгодные. Оплаты на сайте нет: вы оставляете заявку, а решение по ней присылает бот."
      background={background}
      decor={HERO_DECOR}
      badge={
        openCycle !== null ? (
          <Badge tone="brand" withDot={true}>
            Сбор открыт
          </Badge>
        ) : (
          <Badge tone="neutral">Сбора сейчас нет</Badge>
        )
      }
      status={
        openCycle !== null ? (
          <StatusPanel label="До закрытия сбора" isLive={true} tone={isUrgent ? 'urgent' : 'brand'}>
            <DeadlineCountdown
              deadlineAt={openCycle.deadlineAt}
              variant="blocks"
              isLabelHidden={true}
            />
          </StatusPanel>
        ) : (
          <StatusPanel label="Следующий сбор откроется - бот сообщит" tone="muted">
            Каталог открыт всегда. Сохраняйте понравившееся в избранное - список дождётся следующего
            сбора.
          </StatusPanel>
        )
      }
      actions={
        <>
          {/*
            Одно действие, а не два равноправных: главная кнопка акцентная,
            вторая — `secondary`. На телефоне обе во всю ширину: там кнопки
            стоят друг под другом, и вторая вполовину уже первой читается как
            обрезанная, а не как более тихая.
          */}
          <Button
            link={{ href: openCycle !== null ? '/catalog' : '/wishlist' }}
            isFullWidth="mobile"
          >
            {openCycle !== null ? 'Смотреть каталог' : 'Собрать избранное'}
          </Button>

          <Button
            link={{ href: openCycle !== null ? '/orders' : '/catalog' }}
            variant="secondary"
            isFullWidth="mobile"
          >
            {openCycle !== null ? 'Мои заявки' : 'Смотреть каталог'}
          </Button>
        </>
      }
      note={note}
      showcase={showcase}
      showcaseMore={showcaseMore}
    />
  )
}

const HomePage: React.FC<IHomePageProps> = ({
  cycle,
  fresh,
  showcase,
  productCount,
  categories,
  brands,
  slides,
}) => {
  /*
    Приписка под кнопками — только объём каталога, счётчиками. Считаем все
    товары, как и каталог, куда ведёт кнопка. Каждый пустой
    счётчик опускается: «0 товаров» — не честность, а поломка. Не осталось
    ничего — приписки нет вовсе, пустой строкой место под ней не занимаем.
  */
  const heroNote =
    [
      productCount > 0 ? pluralize(productCount, ['товар', 'товара', 'товаров']) : null,
      brands.length > 0 ? pluralize(brands.length, ['бренд', 'бренда', 'брендов']) : null,
    ]
      .filter(part => part !== null)
      .join(' · ') || undefined

  /*
    Ссылки секций — цели `useScroll` в `DecorField`. Герою нужна обёртка:
    свой DOM-узел он наружу не отдаёт.
  */
  const heroRef = useRef<HTMLDivElement | null>(null)
  const catalogRef = useRef<HTMLElement | null>(null)
  const stepsRef = useRef<HTMLElement | null>(null)
  const faqRef = useRef<HTMLElement | null>(null)
  const ctaRef = useRef<HTMLElement | null>(null)

  const botUsername = publicConfig('telegramBotUsername')

  /*
    Сбор героя — из общего кеша, а не пропс как есть: пропс замер вместе с
    ISR-копией страницы, а та бывает многодневной, и герой говорил «сбора нет»
    при открытом сборе. Кеш начинается с того же значения (`fallback`) и
    перечитывается, если страница несвежая (`useActiveCycle`). Пока ответа нет —
    статика.
  */
  const { cycle: liveCycle, isLoading: isCycleLoading } = useActiveCycle()
  const currentCycle = isCycleLoading ? cycle : liveCycle

  return (
    <SiteLayout>
      <PageMeta title={SITE_TITLE} description={SITE_DESCRIPTION} path="/" />

      {/* Разметка секции «Что обычно спрашивают» — из того же массива, что и сама секция. */}
      <JsonLd data={faqLd(FAQ_ITEMS)} />

      <HomeTemplate
        hero={
          <div ref={heroRef}>
            <HeroCycle
              cycle={currentCycle}
              note={heroNote}
              background={<DecorField spots={HERO_SPOTS} containerRef={heroRef} />}
              /*
                Витрина прячется целиком, когда товаров нет: три пустые
                карточки на первом экране читаются как поломка, а герой без
                `showcase` штатно раскладывается в одну колонку.
              */
              showcase={
                showcase.length > 0
                  ? showcase.map((product, index) => (
                      <Float
                        key={product.id}
                        phase={SHOWCASE_FLOAT[index]?.phase ?? 0}
                        distance={SHOWCASE_FLOAT[index]?.distance}
                      >
                        <ProductCard
                          product={product}
                          href={`/catalog/${product.slug}`}
                          sizes={SHOWCASE_SIZES}
                          /*
                            LCP первого экрана на десктопе: там витрина стоит
                            справа от заголовка, фотография крупнее него, и
                            ленивой браузер узнаёт о ней только после раскладки.
                            До `lg` витрина уезжает под текст и приоритет уже не
                            про LCP — но предзагрузка идёт по `sizes` (44vw),
                            то есть тянет ту же маленькую карточку, а не
                            десктопный размер.
                          */
                          isPriority={index === 0}
                          mediaAction={
                            <WishlistButton productId={product.id} productName={product.name} />
                          }
                        />
                      </Float>
                    ))
                  : undefined
              }
              /*
                Замыкает ленту на узком экране: последняя карточка там уезжает
                за край, и без плитки конец списка читается как обрыв. В
                кластере на десктопе герой прячет её сам.
              */
              showcaseMore={
                showcase.length > 0 ? (
                  <ShowcaseMore
                    label="Смотреть каталог"
                    hint={
                      productCount > 0
                        ? pluralize(productCount, ['товар', 'товара', 'товаров'])
                        : undefined
                    }
                    link={{ href: '/catalog' }}
                  />
                ) : undefined
              }
            />
          </div>
        }
      >
        <HomeSection
          sectionRef={stepsRef}
          background={<DecorField spots={STEPS_SPOTS} containerRef={stepsRef} />}
        >
          <Reveal>
            <SectionHeading
              eyebrow="Как это работает"
              title="Заявка вместо оплаты"
              description="Онлайн-оплаты нет: всё, что нужно, - успеть до закрытия сбора"
            />
          </Reveal>

          <StepList
            steps={STEPS}
            /* Абсолютом в углу карточки: после гидратации раскладку не двигает. */
            renderIcon={index => {
              const name = STEP_DECOR[index]
              return name !== undefined ? <Decor name={name} size={56} /> : null
            }}
          />
        </HomeSection>

        {/*
          Акции и новости - сразу под блоком «Заявка вместо оплаты». Состав и порядок
          те же, что в каталоге: их решает бэкенд (`GET /banners`). Нечего показать -
          нет и секции.
        */}
        {slides.length > 0 && (
          <HomeSection density="compact">
            <PromoCarousel slides={slides} />
          </HomeSection>
        )}

        {/*
          Подборку прячем целиком, если товаров нет: пустая сетка с «ничего не
          нашлось» на главной читается как поломка, хотя это ровно то же
          состояние, что каталог показывает честно и с объяснением.
        */}
        {fresh.length > 0 && (
          <HomeSection>
            <Reveal>
              <SectionHeading
                eyebrow="Свежая подборка"
                title="Что можно взять прямо сейчас"
                description="Товары в наличии - состав каталога меняется перед каждым сбором"
                action={
                  <Button link={{ href: '/catalog' }} variant="secondary" size="sm">
                    Смотреть каталог
                  </Button>
                }
              />
            </Reveal>

            {/* Лесенка здесь по карточке, а не по блоку целиком — см. §7.3 контракта. */}
            <ProductGrid
              products={fresh}
              isStaggered={true}
              /* Шапочка на товарах в наличии; в сезон row-gap 32 px, чтобы она не легла на ряд выше. */
              className="ny-catalog-grid"
              renderCardDecor={(product, index) =>
                product.inStock ? <CardHat index={index} /> : null
              }
              buildHref={product => `/catalog/${product.slug}`}
              renderAction={product =>
                product.inStock ? <AddToCartButton product={product} isCompact={true} /> : null
              }
              renderMediaAction={product => (
                <WishlistButton productId={product.id} productName={product.name} />
              )}
            />
          </HomeSection>
        )}

        {/* Пустые категории и бренды прячут каждый свой блок; пусто и там и там — секции нет. */}
        {(categories.length > 0 || brands.length > 0) && (
          <HomeSection
            sectionRef={catalogRef}
            /* Оглавление, а не витрина: плотный ритм, чтобы не забирать пол-экрана. */
            density="compact"
            background={<DecorField spots={CATALOG_SPOTS} containerRef={catalogRef} />}
          >
            <Reveal>
              <SectionHeading
                eyebrow="Ассортимент"
                title="С чего начать"
                description="Разделы каталога и бренды, которые в нём уже есть"
                titleDecor={<Decor name="candy-cane" size={48} className="ny-decor--hide-xs" />}
              />
            </Reveal>

            {categories.length > 0 && (
              <CategoryTiles
                /* Только разделы: подкатегории видны в фильтре каталога под ними. */
                categories={topLevelCategories(categories)}
                buildHref={category => `/catalog?category=${encodeURIComponent(category.slug)}`}
              />
            )}

            {brands.length > 0 && (
              <Reveal delay={SECTION_CONTENT_DELAY}>
                {/*
                  Лёгкий горизонтальный параллакс поверх собственной
                  CSS-анимации ленты — сама лента не тронута, она утверждена.
                */}
                <Parallax axis="x" strength={40} containerRef={catalogRef}>
                  <BrandMarquee
                    brands={brands}
                    buildHref={brand => `/catalog?brand=${encodeURIComponent(brand)}`}
                  />
                </Parallax>
              </Reveal>
            )}
          </HomeSection>
        )}

        <HomeSection
          sectionRef={faqRef}
          background={<DecorField spots={FAQ_SPOTS} containerRef={faqRef} />}
        >
          <Reveal>
            <SectionHeading
              eyebrow="Вопросы"
              title="Что обычно спрашивают"
              titleDecor={<Decor name="candy-cane" size={48} className="ny-decor--hide-xs" />}
            />
          </Reveal>

          <FaqAccordion items={FAQ_ITEMS} />
        </HomeSection>

        <HomeSection sectionRef={ctaRef}>
          <Reveal>
            <Parallax strength={24} containerRef={ctaRef}>
              <HomeCta
                background={CTA_DECOR}
                title="Вход и подтверждение - в Telegram"
                description="Бот заводит аккаунт, подтверждает вход, присылает счёт по заявке и принимает чек. Через него же можно написать магазину."
                note={<DeliveryNote />}
                actions={
                  /*
                    Чистая ссылка на бота, без `?start=`. Без настроенного имени
                    бота кнопке вести некуда, и она не рендерится.
                  */
                  botUsername !== '' && (
                    <Button
                      link={{ href: `https://t.me/${botUsername}`, target: '_blank' }}
                      isFullWidth="mobile"
                    >
                      Открыть бота
                    </Button>
                  )
                }
              />
            </Parallax>
          </Reveal>
        </HomeSection>
      </HomeTemplate>
    </SiteLayout>
  )
}

export default HomePage
