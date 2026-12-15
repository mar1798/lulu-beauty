import type {
  IAdminBrand,
  IAdminBrandValues,
  IAdminChecklist,
  IAdminOrder,
  IAdminOrderCycle,
  IAdminOrderPage,
  IAdminProductSort,
  IAdminProductSortField,
  IAdminUser,
  IAdminUserPage,
  DiscountKind,
  ICategoryDetails,
  IChecklistExtraInput,
  IChecklistItem,
  IImportSummary,
  IOrderCycle,
  IPage,
  IProduct,
  IProductImage,
  IProductImageArrangement,
  OrderStatus,
  ISortDirection,
  Role,
  ShadeLabel,
} from 'widgets/types'
import { api } from '../api'

/**
 * Админские ручки (`require_admin` на бэке). Все идут через прокси — токен
 * подставляется из cookie на сервере Next.
 *
 * Внимание на параметры запроса: в отличие от публичного `/products`,
 * админский список объявлен с camelCase-алиасами (`inStock`, `includeDeleted`,
 * `pageSize`), а `category` так и остался фильтром по slug.
 */

// --- Категории ---

export interface ICategoryInput {
  name: string
  slug: string
  sortOrder?: number
  /** Раздел подкатегории. `null` в правке возвращает её на верхний уровень. */
  parentId?: string | null
  /** Текст страницы категории; пустая строка стирает его, `null` бэкенд отклоняет. */
  description?: string
}

/**
 * Категории вместе с текстами страниц - для админки. Публичный `GET /categories`
 * текстов не отдаёт: он уходит в HTML каждой страницы.
 */
export const listAdminCategories = (): Promise<ICategoryDetails[]> => api.get('/admin/categories')

export const createCategory = (input: ICategoryInput): Promise<ICategoryDetails> =>
  api.post('/admin/categories', { body: input })

export const updateCategory = (
  categoryId: string,
  input: Partial<ICategoryInput>
): Promise<ICategoryDetails> =>
  api.patch(`/admin/categories/${encodeURIComponent(categoryId)}`, { body: input })

export const deleteCategory = (categoryId: string): Promise<void> =>
  api.remove(`/admin/categories/${encodeURIComponent(categoryId)}`)

// --- Аккаунты и роли ---

export interface IAdminUserListParams {
  q?: string
  page?: number
  pageSize?: number
}

/**
 * Аккаунты магазина. Владельцы идут первыми — за этим список и открывают;
 * дальше по дате регистрации, новые сверху.
 */
export const listAdminUsers = (params: IAdminUserListParams = {}): Promise<IAdminUserPage> =>
  api.get('/admin/users', {
    query: { q: params.q, page: params.page, pageSize: params.pageSize },
  })

/**
 * Выдать или снять доступ в админку. Админов может быть сколько угодно:
 * уведомления бота уходят каждому из них.
 *
 * Ручка только для `SUPER_ADMIN` — остальным `super_admin_only`. Саму роль super
 * admin ни выдать (`super_admin_not_assignable`), ни снять (`super_admin_immutable`)
 * нельзя: её ставит сид при настройке магазина.
 */
export const updateUserRole = (userId: string, role: Role): Promise<IAdminUser> =>
  api.patch(`/admin/users/${encodeURIComponent(userId)}/role`, { body: { role } })

// --- Товары ---

export interface IAdminProductListParams {
  /** Slug категории — как и в публичном списке. */
  category?: string
  /**
   * Бренд — как и в публичном списке: имя, его прежнее или русское написание
   * или слаг справочника; бэкенд сам найдёт бренд.
   */
  brand?: string
  inStock?: boolean
  q?: string
  /** Товары удаляются мягко; по умолчанию удалённые скрыты. */
  includeDeleted?: boolean
  /** Только отмеченные для главной — найти, с какого снять отметку, когда их уже три. */
  featured?: boolean
  page?: number
  pageSize?: number
  /** Без него бэкенд сортирует новыми вперёд — как витрина (`ADMIN_PRODUCT_SORT_DEFAULT`). */
  sort?: IAdminProductSort
}

export const ADMIN_PRODUCT_SORT_FIELDS: readonly IAdminProductSortField[] = [
  'name',
  'price',
  'created',
]

export const SORT_DIRECTIONS: readonly ISortDirection[] = ['asc', 'desc']

export const ADMIN_PRODUCT_SORT_DEFAULT: IAdminProductSort = {
  field: 'created',
  direction: 'desc',
}

/**
 * Бренды для админского фильтра.
 *
 * Отдельная от публичной ручка ради `includeDeleted`: с включённым показом
 * удалённых в списке должны быть и бренды, оставшиеся только на удалённых
 * товарах, иначе такую выборку нечем набрать.
 */
export const listAdminBrands = (includeDeleted = false): Promise<string[]> =>
  api.get('/admin/brands', { query: { includeDeleted } })

/**
 * Справочник брендов с тем, что правит админка: написания и число товаров.
 * Отдельно от `listAdminBrands` — тот остаётся списком имён для формы товара
 * и фильтра.
 */
export const listBrandDirectory = (): Promise<IAdminBrand[]> => api.get('/admin/brands/directory')

/**
 * Правка бренда. Переименование само оставляет старое имя в прежних
 * написаниях и переписывает бренд у всех его товаров. Занятое другим брендом
 * написание — 409 `brand_name_taken`, занятый адрес — 409 `brand_slug_taken`.
 */
export const updateBrand = (brandId: string, values: IAdminBrandValues): Promise<IAdminBrand> =>
  api.patch(`/admin/brands/${encodeURIComponent(brandId)}`, { body: values })

/** Слить бренд `sourceId` в `targetId`; ответ — бренд, который остался. */
export const mergeBrand = (sourceId: string, targetId: string): Promise<IAdminBrand> =>
  api.post(`/admin/brands/${encodeURIComponent(sourceId)}/merge`, { body: { targetId } })

/** Один вариант товара в запросе: список заменяет варианты целиком. */
export interface IProductVariantInput {
  /**
   * Вариант, из которого строка формы загружена; `null` — новый. По нему
   * бэкенд узнаёт строку с переименованным тоном и оставляет её тем же вариантом.
   */
  id?: string | null
  /** Миллилитры; `null` — товару нечего измерять (патчи, тканевые маски). */
  volumeMl: number | null
  /** Тон; `null` — товар без тонов. */
  shade?: string | null
  priceCents: number
  inStock: boolean
  /**
   * Штрихкод, только цифры. Не передан — у варианта остаётся прежний; `null`
   * стирает. Неверный бэкенд отвергает с `gtin_invalid`.
   */
  gtin?: string | null
}

export interface IProductInput {
  name: string
  slug: string
  /**
   * HTML из редактора описания; `null` — описания нет. Простой текст
   * (`IProduct.description`) бэкенд выводит из него сам, поэтому отдельно он
   * не отправляется.
   */
  descriptionHtml?: string | null
  /** Обязателен: бэкенд не примет ни создание, ни изменение товара без бренда. */
  brand: string
  /** Короткое название для заголовка в поиске; `null` стирает его. */
  searchName?: string | null
  /** «Как ещё называют» — список целиком; пустой стирает. */
  altNames?: string[]
  /**
   * Варианты товара. Присланный список заменяет прежний целиком: форма
   * показывает все варианты сразу, и список, который умеет только расти, не
   * дал бы снять ни один. Сверяет их бэкенд по id, а без него — по объёму и
   * тону, а не по порядку, — поэтому правка цены не трогает строку, на
   * которую ссылаются чужие корзины (`ProductService._apply_specs`).
   */
  variants?: IProductVariantInput[]
  /**
   * Витринные поля товара. Бэкенд всё равно пересчитает их по `variants`;
   * `priceCents` тут потому, что схема создания товара его требует, а
   * `volumeMl`/`inStock` — чтобы запрос описывал одно и то же состояние
   * целиком, а не наполовину.
   *
   * Без `variants` они означают единственный объём товара — так ходит
   * импорт и так по-прежнему можно поправить цену обычного товара.
   */
  priceCents: number
  volumeMl?: number | null
  categoryId?: string | null
  inStock?: boolean
  /**
   * Карточка в герое главной. Сверх `MAX_FEATURED_PRODUCTS` бэкенд отвечает
   * 409 `featured_limit_reached` — какую отметку снять, решает владелец.
   */
  isFeatured?: boolean
  /** Как называть тона на странице товара: «Тон», «Цвет», «Оттенок», «Аромат». */
  shadeLabel?: ShadeLabel
}

export const listAdminProducts = (params: IAdminProductListParams = {}): Promise<IPage<IProduct>> =>
  api.get('/admin/products', {
    query: {
      category: params.category,
      brand: params.brand,
      inStock: params.inStock,
      q: params.q,
      includeDeleted: params.includeDeleted,
      featured: params.featured,
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort?.field,
      order: params.sort?.direction,
    },
  })

/** В админке товар открывается по id, а не по slug (slug редактируемый). */
export const getAdminProduct = (productId: string): Promise<IProduct> =>
  api.get(`/admin/products/${encodeURIComponent(productId)}`)

export const createProduct = (input: IProductInput): Promise<IProduct> =>
  api.post('/admin/products', { body: input })

export const updateProduct = (
  productId: string,
  input: Partial<IProductInput>
): Promise<IProduct> =>
  api.patch(`/admin/products/${encodeURIComponent(productId)}`, { body: input })

export const deleteProduct = (productId: string): Promise<void> =>
  api.remove(`/admin/products/${encodeURIComponent(productId)}`)

export const restoreProduct = (productId: string): Promise<IProduct> =>
  api.post(`/admin/products/${encodeURIComponent(productId)}/restore`)

export interface IProductImageInput {
  file: File
  alt?: string
  /** Для каких вариантов фото; не передано или пусто — для любых. */
  volumesMl?: number[]
  shades?: string[]
  /** Фото не показывается ни для какого варианта; привязки тогда не важны. */
  hidden?: boolean
}

/**
 * multipart/form-data: поля `file`, `alt` и по полю `volumesMl` / `shades` на
 * каждую привязку — так FastAPI собирает из формы список. Скрытое фото —
 * отдельным полем `hidden`: пустой список форма не передаст, а без привязок
 * фото и так «для любых».
 *
 * Загрузка добавляет фото в конец галереи; первое фото товара становится
 * главным. Больше `MAX_PRODUCT_IMAGES` бэкенд не примет (`too_many_images`).
 */
export const uploadProductImage = (
  productId: string,
  input: IProductImageInput
): Promise<IProductImage> => {
  const body = new FormData()

  body.append('file', input.file)

  if (input.alt !== undefined) {
    body.append('alt', input.alt)
  }

  for (const volumeMl of input.volumesMl ?? []) {
    body.append('volumesMl', String(volumeMl))
  }

  for (const shade of input.shades ?? []) {
    body.append('shades', shade)
  }

  if (input.hidden === true) {
    body.append('hidden', 'true')
  }

  return api.post(`/admin/products/${encodeURIComponent(productId)}/images`, { body })
}

/**
 * Порядок галереи, привязки и описания (`alt`) всех её фото — одним запросом. Список обязан
 * быть галереей целиком: если её успели поменять в другой вкладке, бэкенд
 * ответит `product_images_mismatch`, и страницу надо перечитать.
 */
export const arrangeProductImages = (
  productId: string,
  images: IProductImageArrangement[]
): Promise<IProductImage[]> =>
  api.put(`/admin/products/${encodeURIComponent(productId)}/images`, { body: { images } })

export const deleteProductImage = (productId: string, imageId: string): Promise<void> =>
  api.remove(
    `/admin/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}`
  )

/** Импорт каталога из csv/xlsx. Ошибки строк приходят внутри ответа, а не как HTTP-ошибка. */
export const importCatalog = (file: File): Promise<IImportSummary> => {
  const body = new FormData()

  body.append('file', file)

  return api.post('/admin/catalog/import', { body })
}

// --- Сборы заказов ---

export interface ICycleInput {
  /** ISO-строка с таймзоной; бэк считает дедлайн в `CYCLE_TIMEZONE` (Asia/Bishkek). */
  deadlineAt: string
  label?: string | null
}

export const listCycles = (): Promise<IOrderCycle[]> => api.get('/admin/cycles')

export const createCycle = (input: ICycleInput): Promise<IOrderCycle> =>
  api.post('/admin/cycles', { body: input })

export const updateCycle = (cycleId: string, input: Partial<ICycleInput>): Promise<IOrderCycle> =>
  api.patch(`/admin/cycles/${encodeURIComponent(cycleId)}`, { body: input })

/**
 * Досрочное закрытие сбора. Делает ровно то же, что дедлайн: перестаёт принимать
 * заявки, переносит неоформленные корзины в избранное и шлёт владельцу итог, —
 * поэтому и живёт отдельной ручкой, а не `PATCH` со статусом.
 */
export const closeCycle = (cycleId: string): Promise<IOrderCycle> =>
  api.post(`/admin/cycles/${encodeURIComponent(cycleId)}/close`)

/** Что заберёт с собой удаление сбора — из этого строится подтверждение. */
export interface ICycleDeletion {
  /** Все заявки сбора: столько удалится вместе с ним. */
  orders: number
  /** Заявки в работе, с оплатой или с чеком: пока они есть, бэкенд сбор не удалит. */
  blockingOrders: number
}

export const getCycleDeletion = (cycleId: string): Promise<ICycleDeletion> =>
  api.get(`/admin/cycles/${encodeURIComponent(cycleId)}/deletion`)

/**
 * Удаляет закрытый сбор вместе с оставшимися в нём заявками. `expectedOrders` —
 * число из подтверждения: если на бэкенде их окажется другое число, он ответит
 * `cycle_orders_changed` и ничего не удалит.
 */
export const deleteCycle = (cycleId: string, expectedOrders: number): Promise<void> =>
  api.remove(`/admin/cycles/${encodeURIComponent(cycleId)}`, { query: { expectedOrders } })

// --- Заказы ---

export interface IAdminOrderListParams {
  cycleId?: string
  /** Только заявки вне сбора (сертификаты, оформленные при закрытом сборе); вместе с `cycleId` - 422. */
  withoutCycle?: boolean
  status?: OrderStatus
  page?: number
  pageSize?: number
}

export const listAdminOrders = (params: IAdminOrderListParams = {}): Promise<IAdminOrderPage> =>
  api.get('/admin/orders', {
    query: {
      cycleId: params.cycleId,
      withoutCycle: params.withoutCycle === true ? true : undefined,
      status: params.status,
      page: params.page,
      pageSize: params.pageSize,
    },
  })

/**
 * Сборы, в которые админ может положить заявку за покупателя: открытый и
 * закрытые не больше трёх дней назад, сбор по умолчанию — первым. С `userId`
 * у каждого сбора приходят открытые заявки этого покупателя в нём.
 */
export const listAdminOrderCycles = (userId?: string): Promise<IAdminOrderCycle[]> =>
  api.get('/admin/orders/cycles', { query: { userId } })

export interface IAdminOrderInput {
  /**
   * Один на черновик: повтор с тем же ключом (двойной клик, ответ потерялся)
   * возвращает уже созданную заявку, а не вторую.
   */
  requestId: string
  userId: string
  /** Без него бэкенд берёт сбор по умолчанию — первый из `listAdminOrderCycles`. */
  cycleId?: string
  items: { variantId: string; quantity: number }[]
  note?: string
}

/**
 * Заявка за покупателя из админки. Уходит «Ожидает подтверждения», по текущим
 * ценам каталога; бот сообщает о ней и покупателю, и всем админам. Снятый с
 * продажи или кончившийся товар отклоняет заявку целиком (`product_not_found`).
 */
export const createAdminOrder = (input: IAdminOrderInput): Promise<IAdminOrder> =>
  api.post('/admin/orders', { body: input })

export interface IAdminOrderEditInput {
  /** `revision` заявки, с которой открыли окно: состав успели поменять — `order_changed`. */
  revision: number
  /** Строки заявки, которые остаются; не названные здесь убираются. */
  items: { itemId: string; quantity: number }[]
  /** Объёмы из каталога, которых в заявке не было. */
  added: { variantId: string; quantity: number }[]
}

/**
 * Новый состав заявки целиком — в «Ожидает подтверждения», «Ожидает оплаты»
 * и «Подтверждена». Статус не меняется; бот присылает покупателю новый состав
 * и сумму. Бывшие строки держат цену снимка, новые встают по цене каталога.
 */
export const editAdminOrder = (
  orderId: string,
  input: IAdminOrderEditInput
): Promise<IAdminOrder> =>
  api.put(`/admin/orders/${encodeURIComponent(orderId)}/items`, { body: input })

export interface IAdminOrderDiscountRequest {
  /** `revision` заявки, с которой открыли окно: состав успели поменять — `order_changed`. */
  revision: number
  /** Строка заявки; `null` — скидка на всю заявку. */
  itemId: string | null
  /** `null` снимает скидку, которая стоит у цели. */
  discount: { kind: DiscountKind; value: number; note: string | null } | null
}

/**
 * Скидка на строку или на всю заявку — или её снятие. Только до оплаты;
 * статус не меняется, покупатель получает в боте скидку, причину и новую сумму.
 */
export const setAdminOrderDiscount = (
  orderId: string,
  input: IAdminOrderDiscountRequest
): Promise<IAdminOrder> =>
  api.put(`/admin/orders/${encodeURIComponent(orderId)}/discount`, { body: input })

/**
 * Та же скидка без сохранения: во что обойдётся заявка или почему бэкенд
 * откажет (те же коды, что у `setAdminOrderDiscount`). Ничего не меняет и
 * никому не пишет. Сумму скидки фронтенд сам не считает — только так.
 */
export const previewAdminOrderDiscount = (
  orderId: string,
  input: IAdminOrderDiscountRequest
): Promise<{ totalCents: number }> =>
  api.post(`/admin/orders/${encodeURIComponent(orderId)}/discount/preview`, { body: input })

export const updateOrderStatus = (orderId: string, status: OrderStatus): Promise<IAdminOrder> =>
  api.patch(`/admin/orders/${encodeURIComponent(orderId)}/status`, { body: { status } })

/**
 * Предел длины сообщения покупателю — `MAX_OWNER_MESSAGE_LENGTH` на бэке.
 * Ниже телеграмных 4096: бот добавляет к тексту шапку с номером заявки и строку
 * про Instagram, и всё это должно уйти одним сообщением.
 */
export const OWNER_MESSAGE_MAX_LENGTH = 3500

/**
 * Сообщение покупателю через бота — для того, кого по номеру в Telegram не
 * найти. Отправка синхронная: успех значит, что Telegram сообщение принял.
 */
export const messageCustomer = (orderId: string, text: string): Promise<void> =>
  api.post(`/admin/orders/${encodeURIComponent(orderId)}/message`, { body: { text } })

/**
 * Удаление заявки владельцем — настоящее, в отличие от покупательской отмены
 * (`POST /orders/{id}/cancel`): заявка уходит из базы вместе с позициями и
 * пропадает из выгрузок за прошлые сборы.
 */
export const deleteOrder = (orderId: string): Promise<void> =>
  api.remove(`/admin/orders/${encodeURIComponent(orderId)}`)

// --- Чек-лист закупки ---

/**
 * Что купить по открытому сбору, а если открытого нет — по последнему
 * закрытому: сбор выбирает бэкенд. Строки те же, что в xlsx-выгрузке с
 * ценами, без отменённых заявок.
 */
export const getAdminChecklist = (): Promise<IAdminChecklist> => api.get('/admin/checklist')

/**
 * Пункт, который владелец добавляет в чек-лист сам, — то, чего нет в заявках.
 * Привязан к сбору, который сейчас на экране. Отвечает готовой строкой списка
 * (с `extraId`), но страница всё равно перечитывает список целиком.
 */
export const addChecklistExtra = (
  cycleId: string,
  input: IChecklistExtraInput
): Promise<Omit<IChecklistItem, 'key'>> =>
  api.post('/admin/checklist/extras', { body: { cycleId, ...input } })

export const deleteChecklistExtra = (extraId: string): Promise<void> =>
  api.remove(`/admin/checklist/extras/${encodeURIComponent(extraId)}`)

/**
 * Отметка «куплено» — на сервере, общая для всех админов. Повтор безвреден:
 * отметить отмеченное и снять снятое — не ошибка.
 */
export const setChecklistMark = (cycleId: string, key: string, checked: boolean): Promise<void> =>
  api.put('/admin/checklist/marks', { body: { cycleId, key, checked } })

/** «Снять отметки» — все отметки сбора, у всех админов сразу. */
export const clearChecklistMarks = (cycleId: string): Promise<void> =>
  api.remove('/admin/checklist/marks', { query: { cycleId } })
