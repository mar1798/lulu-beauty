/**
 * Ключи `useSWR` в одном месте.
 *
 * Все — кортежи, помеченные строкой-тегом первым элементом (как `ICatalogKey`
 * в `catalog/index.tsx`). Общий ключ — единственное, что даёт двум разным
 * страницам общий кеш: если бы каждая писала строку вручную, `'admin-categories'`
 * на одной странице и `'admin-categories'` на другой совпали бы случайно (и уже
 * совпадали), а любая опечатка молча завела бы отдельный кеш. Тег ещё и
 * позволяет инвалидировать все варианты фильтров/страниц разом —
 * `mutate(key => Array.isArray(key) && key[0] === 'admin-products')`.
 */

export const meKey = ['me'] as const

/**
 * Можно ли прямо сейчас удалить свой аккаунт. С `userId`, как корзина: ответ
 * про конкретного человека, и после смены аккаунта в одной вкладке он не должен
 * достаться следующему из кеша.
 */
export const accountDeletionKey = (userId: string) => ['account-deletion', userId] as const

export const cartKey = (userId: string) => ['cart', userId] as const

/**
 * Корзина гостя (`utils/guestStorage`). Тот же тег `cart`, что и у вошедшего, —
 * поэтому `isCartKey` и `isLiveStateKey` перечитывают и её: закрывшийся сбор гостю
 * нужно показать так же, как и покупателю. С id не пересекается: id — это UUID.
 *
 * В ключе — объёмы **с количествами**: от них зависят акции (порог суммы или штук
 * пересекается нажатием «+»), поэтому предпросмотр читается заново на каждое
 * изменение. Строки и итог при этом считаются на месте, не дожидаясь ответа
 * (`keepPreviousData`), а блок акций обновляется, когда ответ придёт.
 */
export const guestCartKey = (variantIds: string) => ['cart', 'guest', variantIds] as const

/** С `userId`, как и корзина: чужое избранное не должно достаться из кеша после смены аккаунта. */
export const wishlistKey = (userId: string) => ['wishlist', userId] as const

/** Избранное гостя — тем же тегом, что и у вошедшего (см. `guestCartKey`). */
export const guestWishlistKey = (productIds: string) => ['wishlist', 'guest', productIds] as const

export const categoriesKey = ['categories'] as const

/** Категории с текстами страниц - список админки (`GET /admin/categories`). */
export const adminCategoriesKey = ['admin-categories'] as const

export const brandsKey = ['brands'] as const

export const ADMIN_BRANDS_TAG = 'admin-brands'

/**
 * Админский список брендов зависит от того, показаны ли удалённые товары:
 * с ними в наборе появляются бренды, которых в живом каталоге уже нет.
 */
export const adminBrandsKey = (includeDeleted: boolean) =>
  [ADMIN_BRANDS_TAG, includeDeleted] as const

/**
 * Инвалидация обоих вариантов разом. Нужна после сохранения товара: вписанный
 * там бренд обязан появиться в подсказках и в фильтре списка, а с какими
 * `includeDeleted` они закешированы — дело страницы, а не сохраняющего.
 */
export const isAdminBrandsKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_BRANDS_TAG

/** Справочник брендов для админки — с написаниями и числом товаров. */
export const brandDirectoryKey = ['admin-brand-directory'] as const

export const cyclesKey = ['cycles'] as const

export const activeCycleKey = ['active-cycle'] as const

/** Корзина текущего пользователя — какой бы он ни был. */
export const isCartKey = (key: unknown): boolean => Array.isArray(key) && key[0] === 'cart'

/**
 * То, что меняется без участия вкладки: корзина (сбор закрылся — планировщик
 * перенёс её в избранное), избранное и сам сбор. Перечитывается, когда человек
 * возвращается в давно открытую вкладку (`useRefreshOnReturn`).
 */
export const isLiveStateKey = (key: unknown): boolean =>
  Array.isArray(key) && (key[0] === 'cart' || key[0] === 'wishlist' || key[0] === activeCycleKey[0])

export const ORDERS_TAG = 'orders'

/**
 * Свои заявки — постранично, поэтому в ключе есть номер страницы, а сбрасывать
 * их нужно все разом: после оформления, отмены или правки меняется не только
 * открытая страница, но и то, как заявки разложены по остальным.
 */
export const ordersKey = (userId: string, page: number) => [ORDERS_TAG, userId, page] as const

export const isOrdersKey = (key: unknown): boolean => Array.isArray(key) && key[0] === ORDERS_TAG

export const orderKey = (userId: string, orderId: string) => ['order', userId, orderId] as const

export const ADMIN_OVERVIEW_TAG = 'admin-overview'

/** Счётчики зависят от активного сбора, поэтому ключ — с его id, а не голый тег. */
export const adminOverviewKey = (cycleId: string | null) => [ADMIN_OVERVIEW_TAG, cycleId] as const

/** Плашка «Сертификаты вне сбора» на обзоре: от сбора не зависит, но сбрасывается вместе со сводкой. */
export const adminWithoutCycleKey = [ADMIN_OVERVIEW_TAG, 'without-cycle'] as const

/** Инвалидация сводки вне зависимости от того, для какого сбора она была посчитана. */
export const isAdminOverviewKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_OVERVIEW_TAG

export const ADMIN_ORDERS_TAG = 'admin-orders'

export const adminOrdersKey = (cycleId: string, status: string, page: number) =>
  [ADMIN_ORDERS_TAG, cycleId, status, page] as const

/** Все страницы заявок разом — например, после удаления сбора вместе с ними. */
export const isAdminOrdersKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_ORDERS_TAG

export const ADMIN_PRODUCTS_TAG = 'admin-products'

export const adminProductsKey = (
  q: string,
  category: string,
  brand: string,
  includeDeleted: boolean,
  featured: boolean,
  page: number,
  sortField: string,
  sortDirection: string
) =>
  [
    ADMIN_PRODUCTS_TAG,
    q,
    category,
    brand,
    includeDeleted,
    featured,
    page,
    sortField,
    sortDirection,
  ] as const

export const adminProductKey = (id: string) => ['admin-product', id] as const

export const ADMIN_USERS_TAG = 'admin-users'

/** Аккаунты магазина: поиск и страница — как у списка товаров. */
export const adminUsersKey = (q: string, page: number) => [ADMIN_USERS_TAG, q, page] as const

/** Смена роли меняет порядок строк (владельцы идут первыми) — сбрасываются все страницы. */
export const isAdminUsersKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_USERS_TAG

/**
 * Поиск покупателя в окне «Новая заявка». Свой ключ, а не `adminUsersKey`:
 * размер выдачи другой, и общий ключ отдал бы одной странице чужую.
 */
export const adminCustomerSearchKey = (q: string) => ['admin-customer-search', q] as const

const ADMIN_ORDER_CYCLES_TAG = 'admin-order-cycles'

/** Сборы для заявки из админки — с открытыми заявками выбранного покупателя. */
export const adminOrderCyclesKey = (userId: string | null) =>
  [ADMIN_ORDER_CYCLES_TAG, userId] as const

/** Все списки сборов разом: новая заявка меняет «уже есть заявка» у своего покупателя. */
export const isAdminOrderCyclesKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_ORDER_CYCLES_TAG

/** Чек-лист закупки. Без параметров: сбор для него выбирает бэкенд. */
export const adminChecklistKey = ['admin-checklist'] as const

export const productSearchKey = (q: string, limit: number) => ['product-search', q, limit] as const

/** Подсказки поиска в шапке. Ключ — сам запрос: повтор берётся из кеша без мигания. */
export const searchSuggestKey = (q: string) => ['search-suggest', q] as const

/** Инвалидация всех вариантов фильтров/страниц списка админ-товаров разом. */
export const isAdminProductsKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_PRODUCTS_TAG

export const ADMIN_PROMOTIONS_TAG = 'admin-promotions'

/** Список акций — с архивными или без, это разные выборки. */
export const adminPromotionsKey = (includeDeleted: boolean) =>
  [ADMIN_PROMOTIONS_TAG, includeDeleted] as const

/** Оба варианта списка разом — после создания, правки, включения и удаления. */
export const isAdminPromotionsKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_PROMOTIONS_TAG

export const adminPromotionKey = (id: string) => ['admin-promotion', id] as const

export const adminPromotionParticipantsKey = (id: string, page: number) =>
  ['admin-promotion-participants', id, page] as const

/**
 * Названия товаров, на которые ссылается акция: в ней лежат только id. Ключ —
 * сами id, чтобы правка набора перечитывала названия, а повтор брался из кеша.
 */
export const adminPromotionProductLabelsKey = (ids: string) =>
  ['admin-promotion-product-labels', ids] as const

export const ADMIN_BANNERS_TAG = 'admin-banners'

/** Список баннеров карусели: акции и новости в порядке витрины. */
export const adminBannersKey = () => [ADMIN_BANNERS_TAG] as const

/** Список устарел после правки акции, новости или порядка - ключ для `mutate`. */
export const isAdminBannersKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_BANNERS_TAG

export const adminNewsBannerKey = (id: string) => ['admin-news-banner', id] as const

export const PROMO_CODES_TAG = 'promo-codes'

/** Свои промокоды: с `userId`, как корзина, - ответ про конкретного человека. */
export const promoCodesKey = (userId: string) => [PROMO_CODES_TAG, userId] as const

/**
 * Любые промокоды: после оформления и правки заявки код уходит в резерв или возвращается,
 * после оплаты выдаются новые, так что страница «Промокоды» и подсказки под полем ввода
 * устаревают разом.
 */
export const isPromoCodesKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === PROMO_CODES_TAG

export const ADMIN_PROMO_CODES_TAG = 'admin-promo-codes'

/** Список промокодов владельца - с архивными или без, это разные выборки. */
export const adminPromoCodesKey = (includeDeleted: boolean) =>
  [ADMIN_PROMO_CODES_TAG, includeDeleted] as const

/** Оба варианта списка разом - после создания, правки, включения и удаления. */
export const isAdminPromoCodesKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_PROMO_CODES_TAG

export const adminPromoCodeKey = (id: string) => ['admin-promo-code', id] as const

export const adminPromoCodeParticipantsKey = (id: string, page: number) =>
  ['admin-promo-code-participants', id, page] as const

/** Дизайны сертификатов на витрине (`GET /certificates`). */
export const certificatesKey = ['certificates'] as const

export const MY_CERTIFICATES_TAG = 'my-certificates'

/** Свои сертификаты: с `userId`, как промокоды, - ответ про конкретного человека. */
export const myCertificatesKey = (userId: string) => [MY_CERTIFICATES_TAG, userId] as const

/**
 * Любые свои сертификаты: оформление, правка, отмена и снятие сертификата с заявки
 * резервируют остаток или возвращают его, так что баланс на `/promocodes` устаревает разом.
 */
export const isMyCertificatesKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === MY_CERTIFICATES_TAG

export const ADMIN_CERTIFICATE_DESIGNS_TAG = 'admin-certificate-designs'

/** Список дизайнов владельца - с архивными или без, это разные выборки. */
export const adminCertificateDesignsKey = (includeDeleted: boolean) =>
  [ADMIN_CERTIFICATE_DESIGNS_TAG, includeDeleted] as const

/** Оба варианта списка разом - после создания, правки, архивации и возврата. */
export const isAdminCertificateDesignsKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_CERTIFICATE_DESIGNS_TAG

export const ADMIN_CERTIFICATES_TAG = 'admin-certificates'

/** Реестр выпущенных сертификатов: фильтры и страница, как у списка пользователей. */
export const adminCertificatesKey = (state: string, buyer: string, code: string, page: number) =>
  [ADMIN_CERTIFICATES_TAG, state, buyer, code, page] as const

/** Действие меняет и строку, и сводку, и порядок фильтров - сбрасываются все страницы. */
export const isAdminCertificatesKey = (key: unknown): boolean =>
  Array.isArray(key) && key[0] === ADMIN_CERTIFICATES_TAG

export const adminCertificateDesignKey = (id: string) => ['admin-certificate-design', id] as const

/** Шаблон PDF дизайна: картинка и рамки. Ответ 404 «шаблона нет» - обычное состояние. */
export const adminCertificateTemplateKey = (id: string) =>
  ['admin-certificate-template', id] as const
