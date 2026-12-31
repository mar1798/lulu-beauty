import type { ISizes } from './utils'
import type React from 'react'
import type { ReactNode } from 'react'

export interface IWrapperComponent {
  children?: React.ReactNode
}

export interface ILink {
  href: string
  target?: React.HTMLAttributeAnchorTarget
  /** Для внешней ссылки в новой вкладке: `noopener noreferrer`. */
  rel?: string
  ['aria-label']?: string
  /** Подсказка по наведению — для ссылок, чей текст обрезается многоточием. */
  title?: string
  legacy?: boolean
  /**
   * Переход остаётся переходом — обработчик нужен тому, что должно закрыться
   * вместе с ним (мобильное меню). Навигацию он не подменяет и не отменяет.
   */
  onClick?: () => void
  /** Роль ссылки там, где она пункт меню (`ActionMenu`), а не просто ссылка. */
  role?: React.AriaRole
  tabIndex?: number
}
export interface ILinkedLabel {
  label: string
  link: ILink
}

export interface IBasicStyling {
  className?: string
}

/**
 * Картинка. `width`/`height` необязательны: у картинок товара их нет —
 * API отдаёт только `url`/`alt`, поэтому такие картинки рендерятся
 * в режиме `fill` внутри бокса с заданным `aspect-ratio`.
 */
export interface IImage {
  src: string | StaticImageData
  alt: string
  title?: string
  width?: number
  height?: number
}

export interface StaticImageData {
  src: string
  height: number
  width: number
  blurDataURL?: string
  blurWidth?: number
  blurHeight?: number
}

export interface IImageComponentProps {
  image: IImage
  sizes: ISizes
  priority?: boolean
  /**
   * Вписать картинку в родителя (`object-fit: contain`) вместо собственных
   * размеров. Родитель обязан быть `position: relative` с заданной высотой
   * или `aspect-ratio`.
   *
   * Именно `contain`: в этом режиме здесь всегда фотография товара, а её
   * пропорции — не наша забота (что прислали, то и показываем). `cover`
   * обрезал высокие флаконы и растягивал широкие коробки.
   */
  fill?: boolean
  /**
   * Файл не отдался. Нужен там, где адрес картинки — снапшот и может
   * «повиснуть»: позиция заявки хранит `productImageUrl` на момент
   * оформления, а сам файл владелец волен удалить вместе с товаром.
   */
  onError?: () => void
}

/* ------------------------------------------------------------------ *
 * DTO бэкенда (`apps/api`).
 *
 * Все поля — camelCase, ровно как отдаёт `CamelModel`. Enum — строковые
 * union-типы, а не TS enum (union сериализуется как есть и не требует
 * рантайм-объекта). Идентификаторы — UUID-строки, даты — ISO-строки.
 * ------------------------------------------------------------------ */

export type OrderStatus =
  | 'PENDING'
  /** Владелец принял заявку и выставил счёт, оплаты ещё нет. */
  | 'AWAITING_PAYMENT'
  /** Оплачена: владелец принял чек в боте или отметил оплату в админке. */
  | 'CONFIRMED'
  | 'READY'
  | 'COMPLETED'
  /** Покупатель передумал сам (`POST /orders/{id}/cancel`). */
  | 'CANCELLED_BY_CUSTOMER'
  /** Владелец отменил — руками или сняв с продажи последний товар заявки. */
  | 'CANCELLED_BY_OWNER'
/**
 * Где стоит заявка в статусе `PENDING` относительно часов сбора. Не статус и в
 * базе не хранится — бэкенд выводит его из сбора (`PendingStage` в
 * `apps/api/app/orders/models.py`), поэтому он движется сам собой.
 *
 * Нужен потому, что «Ожидает подтверждения» означало две разные вещи: заявку в
 * идущем сборе, которую ещё можно переписать, и заявку из сбора, закрывшегося
 * месяц назад, про которую страница молчала. Разветвляется по нему только текст —
 * что покупателю можно, по-прежнему решают `isEditable`, `isCancellable` и
 * `isRestorable`. У остальных статусов приходит `null`.
 */
export type PendingStage =
  /** Сбор идёт: состав ещё в руках покупателя. */
  | 'COLLECTING'
  /** Сбор закрыт, владелец закупает — обычно несколько дней. */
  | 'PURCHASING'
  /** Окно закупки прошло, ответа нет. Ещё не потеряна, но магазин уже должен слово. */
  | 'DELAYED'
  /** Прошло столько, что заявку в закупку явно не взяли. */
  | 'UNFULFILLED'
export type CycleStatus = 'UPCOMING' | 'ACTIVE' | 'CLOSED'
/**
 * Роль аккаунта. `SUPER_ADMIN` — сам магазин: единственный, кто выдаёт и снимает
 * `ADMIN`, и единственный, чью роль не меняет никто, включая его самого. Заводится
 * при настройке магазина (сид из `OWNER_*`), в админке не выдаётся.
 *
 * В интерфейсе роли так и называются — «Super admin» и «Admin»: слово «владелец»
 * в копии сайта занято человеком, который ведёт магазин, а не уровнем доступа.
 */
export type Role = 'CUSTOMER' | 'ADMIN' | 'SUPER_ADMIN'
/**
 * Как товар называет свои тона: «Тон» у тоналки, «Цвет» у помады, «Аромат» у
 * парфюма. Закрытый список, а не свободный текст: слово склоняется везде, где
 * встаёт в фразу («Выбрать цвет», «Для всех оттенков»), и формы каждого лежат
 * в `SHADE_LABEL_FORMS`. Тот же список — `ShadeLabel` в `app/catalog/shades.py`.
 */
export type ShadeLabel = 'TONE' | 'COLOR' | 'SHADE' | 'SCENT'

/** Конверт пагинации: `GET /products`, `GET /admin/products`, `GET /admin/orders`. */
export interface IPage<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ICategory {
  id: string
  name: string
  slug: string
  sortOrder: number
  /**
   * Раздел, в котором стоит подкатегория («Умывашки» в «Уходе за лицом»); `null` —
   * верхний уровень. Вложенность одна: у раздела своего раздела нет. Фильтр по
   * разделу бэкенд расширяет на его подкатегории сам.
   */
  parentId: string | null
}

/**
 * Категория с текстом владельца - для её страницы и админки. В общем списке
 * категорий текста нет: этот список уходит в HTML каждой страницы, а текст
 * нужен одной.
 */
export interface ICategoryDetails extends ICategory {
  /**
   * Текст для страницы категории - простые абзацы через пустую строку; `null` -
   * текста нет.
   */
  description: string | null
}

export interface IProductImage {
  id: string
  url: string
  alt: string | null
  sortOrder: number
  isPrimary: boolean
  /**
   * Какие варианты на фото: объёмы и тона. Пустой список — «любой»: фото без
   * меток относится ко всему товару, а с тонами «01 Nude» и «05 Rose» — к этим
   * двум тонам в любом объёме. Как их выбирают — `imagesForVariant`.
   */
  volumesMl?: number[]
  shades?: string[]
  /**
   * Фото не показывается ни для одного варианта — владелец его скрыл.
   * Такие фото приходят только в админку: витрине API их не отдаёт.
   */
  hidden?: boolean
}

/**
 * Один вариант товара — объём, тон или оба сразу: то, что покупатель на самом
 * деле выбирает и кладёт в корзину. Своё наличие — 30 мл могут кончиться, пока
 * 50 мл лежат, — и своя цена, общая для всех тонов одного объёма.
 */
export interface IProductVariant {
  id: string
  /** Миллилитры; `null` — товару нечего измерять (патчи, тканевые маски). */
  volumeMl: number | null
  /**
   * Тон, как его пишет марка («05 Rose»); `null` — товар без тонов. Либо тон
   * есть у всех вариантов товара, либо ни у одного.
   */
  shade?: string | null
  priceCents: number
  inStock: boolean
  /**
   * Штрихкод с упаковки (EAN-13 и родня), только цифры; `null` — не заполнен.
   * У каждого объёма и тона свой. Виден только в админке и в микроразметке.
   */
  gtin?: string | null
  /**
   * Номинал варианта подарочного сертификата, в копейках (равен `priceCents`);
   * `null` у обычного товара.
   */
  faceValueCents?: number | null
}

/**
 * Бренд товара из справочника брендов: имя, адрес страницы бренда и
 * русские написания, по которым его ищут («Б Лаб», «Би Лаб»).
 */
export interface IBrandSummary {
  name: string
  slug: string
  /** Русские написания бренда. Видны во фразе под описанием товара и уходят в `alternateName`. */
  altNames: string[]
}

export interface IProduct {
  id: string
  name: string
  slug: string
  /**
   * Описание простым текстом, по строке на абзац. Его читают всё, что показывает
   * описание не на странице товара: `<meta name="description">`, JSON-LD.
   */
  description: string | null
  /**
   * То же описание с оформлением, как его написали в редакторе админки.
   * `null` — описание в редактор не попадало (завели импортом или до
   * редактора), и страница товара показывает `description` с его переносами.
   * HTML уже очищен бэкендом, а `RichText` ещё раз пропускает только свои теги.
   */
  descriptionHtml: string | null
  /** Имя бренда строкой — то же, что `brandInfo.name`; оставлено для старых мест. */
  brand: string | null
  /**
   * Бренд из справочника. `null` — у товара нет бренда (или его сохранил
   * прошлый релиз, не знавший справочника). Необязателен, чтобы ответы и
   * фикстуры, собранные до справочника, читались как «без справочника».
   */
  brandInfo?: IBrandSummary | null
  /**
   * «Как ещё называют» — до трёх коротких русских названий товара («тонер
   * 9:1»). Видны во фразе под описанием вместе с написаниями бренда и уходят
   * в `alternateName` разметки. Пусто у большинства товаров.
   */
  altNames?: string[]
  /**
   * Короткое название для поиска («Тонер B:Lab 9:1 Perfect Balance») — голова
   * `<title>` страницы товара, чтобы после него поместилась цена. `null` —
   * заголовок собирается из марки и названия. Больше нигде не показывается.
   */
  searchName: string | null
  /**
   * Цена самого дешёвого объёма. У товара с несколькими это «от», а не цена:
   * поле производное от `variants`, и витрина подписывает его соответственно.
   */
  priceCents: number
  /**
   * Объём в миллилитрах; `null` — либо товару нечего измерять (патчи, тканевые
   * маски), либо объёмов несколько и одним числом товар не описать. Отличить
   * одно от другого можно по длине `variants`.
   */
  volumeMl: number | null
  /** Публичный `GET /products?category=` фильтрует по **слагу**, а не по id — маппинг держит фронт. */
  categoryId: string | null
  inStock: boolean
  /**
   * Вид товара: `GIFT_CERTIFICATE` - дизайн подарочного сертификата, у чьих
   * вариантов есть `faceValueCents` вместо объёма и тона. Нет в ответе -
   * обычный товар (`PRODUCT`).
   */
  kind?: 'PRODUCT' | 'GIFT_CERTIFICATE'
  /**
   * Отмечен владельцем для героя главной — не больше трёх товаров сразу
   * (сверх того бэкенд отвечает `featured_limit_reached`).
   */
  isFeatured: boolean
  /** Как на странице называются тона вариантов. Есть и у товара без тонов — там его не видно. */
  shadeLabel: ShadeLabel
  images: IProductImage[]
  /**
   * Объёмы, в которых товар продаётся, в порядке, заданном владельцем. Пустым
   * не бывает: у товара всегда есть хотя бы один вариант, и товар «без
   * объёма» — это ровно один вариант с `volumeMl: null`. Именно поэтому
   * витрине хватает длины массива, чтобы решить, показывать ли переключатель.
   */
  variants: IProductVariant[]
  /**
   * Метка мягкого удаления. В публичных списках всегда `null` — удалённые
   * товары туда не попадают; в админском листинге с `includeDeleted=true`
   * это единственный способ отличить удалённую строку от живой.
   */
  deletedAt: string | null
  /**
   * Когда товар появился в каталоге, ISO-8601. По нему сортируют «Новинки»,
   * и его же показывает админская таблица, чтобы этот порядок было видно.
   */
  createdAt: string
  /** Время последней правки строки, ISO-8601. Карта сайта пишет его как `<lastmod>`. */
  updatedAt: string
}

/**
 * То, что нужно карточке позиции (`ItemRow`), чтобы себя нарисовать.
 *
 * Общий знаменатель корзины и заявки: строка у них одна и та же, и различаются
 * они не тем, как позиция выглядит, а тем, чем она адресуется — товаром в
 * корзине и собственным `id` в заявке.
 */
export interface IItemRowItem {
  productName: string
  productImageUrl: string | null
  productPriceCents: number
  quantity: number
  lineTotalCents: number
  /**
   * Метки товара — марка, категория, объём. Читаются из живого каталога, а не
   * из снапшота позиции, поэтому у позиции удалённого товара все три `null`.
   */
  productBrand: string | null
  productCategoryName: string | null
  productVolumeMl: number | null
  /** Тон — снимок, как и объём: это то, что покупатель выбрал. */
  productShade?: string | null
  /** Номинал сертификата - снимок, как и тон; у обычного товара `null`. */
  productFaceValueCents?: number | null
}

/**
 * Позиция корзины. Своего `id` у неё нет: и `PATCH`, и `DELETE`
 * в `/cart/items/{variantId}` адресуются идентификатором объёма.
 */
export interface ICartItem extends IItemRowItem {
  /**
   * Объём, а не товар: строка корзины адресуется вариантом
   * (`PATCH /cart/items/{variantId}`), и двух объёмов одного товара в корзине
   * теперь может быть две штуки — с разными ценами и количествами.
   */
  variantId: string
  productId: string
  productSlug: string
}

/**
 * Корзина. `cycleId`/`cycleDeadlineAt` — `null`, когда активного цикла нет:
 * это штатное состояние витрины, а не ошибка.
 */
export interface ICart {
  cycleId: string | null
  cycleDeadlineAt: string | null
  items: ICartItem[]
  /** Цена × количество, без акций; сколько заплатить с ними - `promotions.payableCents`. */
  totalCents: number
  /** Что оформление дало бы этой корзине: акции, скидки, подарки, подсказки до порога. */
  promotions: ICartPromotions
}

/**
 * Позиция избранного — целый товар, а не снимок полей, как в корзине.
 *
 * Обещания она не фиксирует: ни цены, ни количества, — а рисуется той же
 * карточкой каталога, которой нужен `IProduct` целиком.
 */
export interface IWishlistItem {
  product: IProduct
  addedAt: string
}

/** Избранное целиком: от сбора не зависит и живёт между сборами. */
export interface IWishlist {
  items: IWishlistItem[]
}

/** Как читается значение скидки: процент (1–100) или сумма в тыйынах. */
export type DiscountKind = 'PERCENT' | 'AMOUNT'

/**
 * Скидка, которую дал админ, — на строку заявки или на всю заявку. Хранится так,
 * как её задали (вид и значение), а в деньгах считается бэкендом заново при
 * каждом пересчёте: правки покупателя и каталога её только уменьшают, а
 * действие админа заново привязывает к текущему составу. Причину видит и
 * покупатель. Без скидки первые три — `null`, а `discountCents` — 0.
 */
export interface IDiscountFields {
  discountKind: DiscountKind | null
  discountValue: number | null
  discountNote: string | null
  /** Во что скидка обходится сейчас, в тыйынах. */
  discountCents: number
}

/**
 * Позиция заявки — снапшот на момент чекаута, а не текущее состояние товара.
 * `productId` — `null`, если товар с тех пор удалён. `lineTotalCents` — цена ×
 * количество без скидки; строка со скидкой стоит `lineTotalCents - discountCents`.
 */
export interface IOrderItem extends IItemRowItem, IDiscountFields {
  /** Идентификатор строки заявки: правка и удаление адресуются им, а не товаром. */
  id: string
  productId: string | null
  /** Объём, который заказали; `null`, если вариант с тех пор удалён насовсем. */
  variantId: string | null
  productSlug: string
}

/**
 * Поля скидки здесь — скидка на всю заявку (не сумма скидок строк): она
 * вычитается из того, что осталось после скидок строк.
 */
export interface IOrder extends IDiscountFields {
  id: string
  /** `null` - заявка вне сбора: так оформляется подарочный сертификат, когда сбор закрыт. */
  cycleId: string | null
  status: OrderStatus
  /** Сколько платит покупатель — все скидки уже вычтены. */
  totalCents: number
  /** Цена × количество по всем строкам, до скидок. Без скидок равна `totalCents`. */
  subtotalCents: number
  note: string | null
  createdAt: string
  items: IOrderItem[]
  /**
   * Покупатель ещё может править эту заявку: статус `PENDING` и сбор не закрыт.
   * Считает бэкенд — дедлайн лежит на сборе, а не на заявке, и правило должно
   * быть одно на API и на UI.
   */
  isEditable: boolean
  /**
   * Обратная сторона тех же часов: покупатель отменил заявку сам и вправе свою
   * отмену отозвать. Окно у возврата ровно то же, что у отмены, — иначе промах
   * мышью превращался бы в тупик на шаг дальше; закрывается оно там же, где
   * закрывается отмена: на `UNFULFILLED`. Отмена владельца
   * сюда не попадает: «не смогла достать» — его решение, и снимает его он же, из
   * админки. Вместе с `isEditable` истинным не бывает: заявка либо в работе,
   * либо отменена.
   */
  isRestorable: boolean
  /**
   * Заявку ещё можно отозвать. Это не то же самое, что `isEditable`: правка
   * замирает вместе со списком закупки на дедлайне, а отмена переживает
   * закрытие сбора — против неподтверждённой заявки ничего не куплено. Пока
   * флаг был один, закрытый сбор забирал и то и другое, и у старой заявки не
   * оставалось ни одного действия.
   *
   * На `UNFULFILLED` становится `false`: мимо такой заявки закупка уже прошла,
   * и отмена записала бы молчание магазина как решение покупателя. Дальше
   * отвечает магазин — владельцу об этом напоминает бот.
   */
  isCancellable: boolean
  /** Стадия ожидания — только для `PENDING`, только ради текста. */
  pendingStage: PendingStage | null
  /**
   * Когда заявка перешла из «Ожидает оплаты» в «Подтверждена»: владелец принял
   * чек в боте или отметил оплату в админке. Оплачена ли заявка, говорит статус;
   * здесь — только когда.
   */
  paidAt: string | null
  /**
   * Версия заявки: растёт с каждой правкой состава и скидок. Уходит обратно с
   * правкой — и покупателя, и админа: если заявку успели поменять, бэкенд
   * откажет `order_changed`, а не применит правку поверх того, чего не видели
   * (например, скидку, о снятии которой правка не предупредила).
   */
  revision: number
  /** Подарочный сертификат, которым оплачена заявка (в резерве или уже потрачен); иначе `null`. */
  certificate: IOrderCertificate | null
  /** Акции, в которых заявка участвует (живые участия), и подарки к ней. */
  promotions: IOrderPromotion[]
  gifts: IOrderGift[]
  /** Скидки акций на строки и на всю заявку, в тыйынах (уже вычтены из `totalCents`). */
  promoItemsDiscountCents: number
  promoOrderDiscountCents: number
  /** Промокод (выданный или владельца), который заявка держит или потратила; `null` — без кода. */
  promoCode: IOrderPromoCode | null
  /** Коды, выданные за эту заявку, — в том числе отозванные. */
  issuedPromoCodes: IOrderPromoCode[]
}

/**
 * Заявка глазами админки: то же тело плюс покупатель.
 * Покупательские `GET /orders`, `GET /orders/{id}` и `POST /orders/checkout`
 * отдают `IOrder` — **без** этих полей.
 */
export interface IAdminOrder extends IOrder {
  customerName: string
  customerPhone: string
  /**
   * Адрес и комментарий к получению из профиля покупателя — текущие, а не на
   * момент заявки: о выдаче договариваются после оплаты, и важен адрес на тот
   * день. `null` — не заполнено или аккаунт стёрт.
   */
  customerDeliveryAddress: string | null
  customerDeliveryNote: string | null
  /** Покупатель прислал чек, и он ещё не отклонён. */
  hasReceipt: boolean
  /**
   * Чат покупателя привязан к боту — написать ему через бота есть куда. Ложь и у
   * стёртого аккаунта: привязка ушла вместе с ним.
   */
  canMessage: boolean
  /** Заявку оформил админ за покупателя; `null` — покупатель сам. */
  createdById: string | null
  /** Имя того админа. `null` и при заявке из админки, если его аккаунта больше нет. */
  createdByName: string | null
}

/**
 * Сбор, в который админ может положить заявку за покупателя: открытый или
 * закрытый не больше трёх дней назад. Отбирает и сортирует их бэкенд
 * (`GET /admin/orders/cycles`) — первый в списке и есть сбор по умолчанию.
 */
export interface IAdminOrderCycle {
  id: string
  label: string | null
  deadlineAt: string
  closedAt: string | null
  isOpen: boolean
  /** Открытые заявки выбранного покупателя в этом сборе, старые первыми. */
  customerOrderIds: string[]
}

/**
 * Покупатель в выборе «для кого заявка». Узкий срез `IAdminUser`: ровно то,
 * что показывается в строке, — сам `IAdminUser` подходит сюда как есть.
 */
export interface ICustomerOption {
  id: string
  name: string
  phone: string
  /** Чат с ботом привязан — уведомление о заявке дойдёт. */
  telegramLinked: boolean
}

/**
 * Позиция черновика заявки, пока та собирается в окне и на сервер ещё не
 * ушла. Цена — текущая каталожная: снимок заявка получит при создании.
 */
export interface IAdminOrderDraftLine {
  variantId: string
  productName: string
  productSlug: string
  productImageUrl: string | null
  productBrand: string | null
  productVolumeMl: number | null
  productShade?: string | null
  /** Номинал сертификата - снимок, как и тон; у обычного товара `null`. */
  productFaceValueCents?: number | null
  priceCents: number
  quantity: number
}

/**
 * Итоги по всем заявкам под фильтрами, а не по странице на экране. Товары
 * считаются в штуках, как в колонке «Состав», а не строками состава.
 */
export interface IAdminOrdersSummary {
  itemCount: number
  totalCents: number
}

/** Страница заявок владельца: число заявок — это `total` самой страницы. */
export interface IAdminOrderPage extends IPage<IAdminOrder> {
  summary: IAdminOrdersSummary
}

export interface IOrderCycle {
  id: string
  deadlineAt: string
  label: string | null
  status: CycleStatus
  /** Напоминание за сутки до дедлайна. */
  reminderSentAt: string | null
  /** Последнее напоминание, за несколько часов до дедлайна. */
  finalReminderSentAt: string | null
  closedAt: string | null
}

/**
 * Текущий пользователь. Подтверждённости телефона тут нет и не может быть:
 * аккаунт заводит бот из контакта, за который ручается сам Telegram, — то есть
 * неподтверждённым он не бывает (`apps/api/app/auth/models.py`).
 */
export interface IAuthUser {
  id: string
  phone: string
  name: string
  role: Role
  telegramLinked: boolean
  /** Telegram-id привязанного аккаунта — Mini App сверяет с ним того, кто открыл окно. */
  telegramUserId: number | null
  /** Адрес доставки из профиля, свободным текстом. `null` — не заполнен. */
  deliveryAddress: string | null
  /** Как удобнее получить: самовывоз, доставка, время. `null` — не заполнен. */
  deliveryNote: string | null
}

/** То, что правится в профиле. Пустая строка — «очистить поле», бэкенд хранит её как `null`. */
export interface IProfileValues {
  name: string
  deliveryAddress: string
  deliveryNote: string
}

/** Строка импорта xlsx/csv, которую бэк не смог разобрать. */
export interface IImportRowError {
  row: number
  message: string
}

export interface IImportSummary {
  created: number
  updated: number
  errors: IImportRowError[]
}

/* ------------------------------------------------------------------ *
 * Пропсы компонентов. Шаблон генератора (`tools/templates/react/component`)
 * импортирует `I__name__Props` отсюда, поэтому интерфейс пропсов каждого
 * нового компонента добавляется в этот файл.
 * ------------------------------------------------------------------ */

/** Размерная шкала, общая для кнопок и полей. */
export type IControlSize = 'sm' | 'md' | 'lg'

export type ITone = 'primary' | 'secondary' | 'muted' | 'inverse' | 'brand' | 'danger' | 'success'

export interface IButtonProps {
  children: ReactNode
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: IControlSize
  type?: 'button' | 'submit' | 'reset'
  isLoading?: boolean
  disabled?: boolean
  /**
   * Растянуть на всю ширину контейнера. `'mobile'` — только до `sm`: на
   * телефоне главное действие экрана обязано быть во всю ширину, а на
   * планшете и дальше кнопка по содержимому смотрится аккуратнее.
   */
  isFullWidth?: boolean | 'mobile'
  iconStart?: ReactNode
  iconEnd?: ReactNode
  /** Ссылочный режим: кнопка рендерится через `AppLink`, сохраняя внешность. */
  link?: ILink
  onClick?: () => void
  /**
   * Действие недоступно, и почему — текстом.
   *
   * Отличается от `disabled` тем, что кнопка **остаётся в табуляции**:
   * настоящий `disabled` не отдаёт ни `focus`, ни `mouseenter`, и подсказка
   * над ним не всплыла бы ни с клавиатуры, ни (в части браузеров) мышью —
   * причина оказалась бы недостижимой ровно там, где она нужна. Клик при этом
   * не проходит, а сама причина уходит в скрытую подпись, поэтому скринридер
   * читает её вместе с названием кнопки.
   */
  unavailableReason?: string | null
}

export interface IIconButtonProps {
  icon: ReactNode
  /** Обязателен: иконка без подписи для скринридера пуста. */
  label: string
  variant?: 'ghost' | 'solid' | 'danger' | 'dangerSoft' | 'primary'
  size?: IControlSize
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  /** Запрос в работе: иконка меняется на спиннер, кнопка блокируется. */
  isLoading?: boolean
  /** Ссылочный режим — см. `IButtonProps['link']`. */
  link?: ILink
  onClick?: () => void
  /** Недоступно с объяснением — см. `IButtonProps['unavailableReason']`. */
  unavailableReason?: string | null
  /** Кнопка открывает панель: открыта ли она сейчас (`aria-expanded`). */
  isExpanded?: boolean
  /** Что именно открывает кнопка (`aria-haspopup`). */
  hasPopup?: 'menu' | 'dialog' | 'listbox'
}

/** Пункт `ActionMenu`: либо переход (`link`), либо действие (`onSelect`). */
export interface IActionMenuItem {
  label: string
  icon?: ReactNode
  /** `danger` - разрушительное действие: удалить, в архив. */
  tone?: 'default' | 'danger'
  link?: ILink
  onSelect?: () => void
  disabled?: boolean
}

export interface IActionMenuProps {
  /** Имя кнопки «⋯» для скринридера - с объектом: «Действия «LETO2026»». */
  label: string
  items: IActionMenuItem[]
}

export interface ITooltipProps {
  /** Текст пузыря. Он же обязан попадать в доступное имя триггера. */
  content: ReactNode
  /** Триггер: подсказка всплывает на его наведении и фокусе. */
  children: ReactNode
  placement?: 'top' | 'bottom'
  /**
   * Обёртка занимает всю ширину. Нужна кнопке с `isFullWidth`: обёртка по
   * умолчанию `inline-flex` и ужала бы её до содержимого.
   */
  isBlock?: boolean
}

export interface IInputProps {
  value: string
  onChange: (value: string) => void
  id?: string
  name?: string
  label?: string
  /** Имя поля для скринридера, когда видимой подписи нет. Игнорируется при `label`. */
  ariaLabel?: string
  hint?: string
  /** Непустая строка включает состояние ошибки и `aria-invalid`. */
  error?: string | null
  type?: 'text' | 'tel' | 'email' | 'password' | 'number' | 'search' | 'time' | 'date'
  placeholder?: string
  autoComplete?: string
  inputMode?: 'text' | 'tel' | 'email' | 'numeric' | 'decimal' | 'search' | 'url'
  /** Подпись клавиши ввода на экранной клавиатуре. */
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send'
  maxLength?: number
  /** Границы для `type="date"` и `number`: `YYYY-MM-DD` у даты. */
  min?: string
  max?: string
  disabled?: boolean
  required?: boolean
  readOnly?: boolean
  prefix?: ReactNode
  suffix?: ReactNode
  onBlur?: React.FocusEventHandler<HTMLInputElement>
  onFocus?: React.FocusEventHandler<HTMLInputElement>
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
}

/** Префикс занят кодом страны, тип — `tel`. */
export interface IPhoneInputProps extends Omit<
  IInputProps,
  'type' | 'prefix' | 'suffix' | 'inputMode' | 'autoComplete'
> {
  /** Код страны без `+`. Значение наружу всегда уходит в E.164. */
  dialCode?: string
}

export interface ITextareaProps {
  value: string
  onChange: (value: string) => void
  id?: string
  name?: string
  label?: string
  /** Имя поля для скринридера, когда видимой подписи нет. Игнорируется при `label`. */
  ariaLabel?: string
  hint?: string
  error?: string | null
  placeholder?: string
  /** Подсказка браузеру, чем заполнить поле: `street-address` у адреса доставки. */
  autoComplete?: string
  rows?: number
  /** Включает счётчик символов под полем. */
  maxLength?: number
  disabled?: boolean
  required?: boolean
  onBlur?: React.FocusEventHandler<HTMLTextAreaElement>
}

export interface IRichTextProps {
  /** HTML описания товара из `IProduct.descriptionHtml`. */
  html: string
  /**
   * Уровень, в который превращается подзаголовок `h2` из описания. По
   * умолчанию 2; карточка, где свой заголовок уже `h2`, ставит 3.
   */
  headingLevel?: 2 | 3 | 4
}

export interface IRichTextEditorProps {
  /** HTML — то, что уходит в `descriptionHtml` товара. */
  value: string
  onChange: (value: string) => void
  id?: string
  label?: string
  hint?: string
  /** Непустая строка включает состояние ошибки и `aria-invalid`. */
  error?: string | null
  /**
   * Потолок видимого текста — без разметки и без переносов между абзацами,
   * ровно как считает бэкенд (`MAX_DESCRIPTION_LENGTH`). Включает счётчик.
   */
  maxLength?: number
  disabled?: boolean
}

export interface ISelectOption {
  value: string
  label: string
  disabled?: boolean
  /**
   * Строка на ступень глубже соседей — подкатегория под своим разделом. Отступ
   * только в списке: в самом поле выбранное пишется без него.
   */
  isNested?: boolean
  /**
   * Раздел дерева — строка верхнего уровня в списке, где есть подкатегории.
   * Выбирается как обычная строка, но в списке рисуется заголовком группы и
   * прилипает к верху при прокрутке: иначе, стоит ему уехать за край, уже не
   * понять, чьи подкатегории на экране.
   */
  isSection?: boolean
  /**
   * Миниатюра слева от подписи — в списке и в самом поле: товары в списке
   * узнают по фото быстрее, чем по названию. `null` — у товара фото нет (или
   * файл не отдался), на его месте заглушка; ключа нет — строка без миниатюры.
   * На тач-экранах список системный, и миниатюр там нет — только подпись.
   */
  imageUrl?: string | null
}

export interface ISelectProps {
  value: string
  onChange: (value: string) => void
  options: ISelectOption[]
  id?: string
  name?: string
  label?: string
  /**
   * Подпись для скринридера там, где видимой подписи нет: в строке таблицы её
   * роль играет заголовок колонки, и дублировать её у каждого поля незачем.
   */
  ariaLabel?: string
  hint?: string
  error?: string | null
  placeholder?: string
  disabled?: boolean
  required?: boolean
}

/**
 * Поле со свободным вводом и подсказками из уже введённых значений.
 *
 * В отличие от `ISelectProps` значение не обязано быть одним из `options`:
 * список только подсказывает, а не ограничивает.
 */
export interface IComboboxProps {
  value: string
  onChange: (value: string) => void
  /**
   * Подсказки. Совпадение ищется без учёта регистра, и им же значение
   * приводится к уже известному написанию: набранное «round lab» при
   * подсказке «Round Lab» — это она и есть, а не новое значение.
   */
  options: string[]
  id?: string
  name?: string
  label?: string
  /** Имя поля для скринридера, когда видимой подписи нет. Игнорируется при `label`. */
  ariaLabel?: string
  hint?: string
  error?: string | null
  placeholder?: string
  maxLength?: number
  disabled?: boolean
  required?: boolean
  /** Подпись, когда под набранное ничего не нашлось. */
  emptyLabel?: string
}

export interface ICheckboxProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  hint?: ReactNode
  id?: string
  name?: string
  disabled?: boolean
}

export interface ISwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  id?: string
  name?: string
  disabled?: boolean
}

export interface IBadgeProps {
  children: ReactNode
  tone?: 'neutral' | 'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'info'
  /** Точка-индикатор: статус не должен читаться только по цвету. */
  withDot?: boolean
}

export interface IPriceProps {
  /** Копейки, ровно как отдаёт бэкенд. */
  priceCents: number
  currency?: string
  size?: IControlSize
  /**
   * Подписать «от»: цена — минимальная из нескольких, а не цена товара.
   * Нужна карточке товара, продающегося в разных объёмах: без «от» витрина
   * обещает число, по которому продаётся только меньший из них.
   */
  isFrom?: boolean
}

export interface ISpinnerProps {
  size?: IControlSize
  /** `null` гасит подпись — когда «загрузку» уже объявил родитель. */
  label?: string | null
}

export interface ISkeletonProps {
  width?: number | string
  height?: number | string
  shape?: 'text' | 'block' | 'circle'
  /** `brand` — розовый пульс для витринных мест (сетка каталога, подборщик). */
  tone?: 'neutral' | 'brand'
}

export type IHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

export interface IHeadingProps {
  children: ReactNode
  /** Структура документа; на внешность не влияет. */
  level?: IHeadingLevel
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  tone?: 'primary' | 'brand' | 'inverse'
  id?: string
}

export interface ITextProps {
  children: ReactNode
  as?: 'p' | 'span' | 'div'
  size?: 'xs' | 'sm' | 'md' | 'lg'
  weight?: 'regular' | 'medium' | 'semibold'
  tone?: ITone
  /** Обрезка в N строк — названия товаров в карточках. */
  clamp?: 1 | 2 | 3
  /** Чтобы на текст можно было сослаться из `aria-labelledby`. */
  id?: string
}

export interface IChipProps {
  label: string
  isSelected?: boolean
  count?: number
  disabled?: boolean
  /**
   * Растянуть на всю ширину и разрешить перенос подписи. Для узкой колонки:
   * обычный чип не переносится (`white-space: nowrap`) и длинное название
   * вылезает за её край.
   */
  isBlock?: boolean
  onToggle: (isSelected: boolean) => void
}

export interface IAppearProps {
  children: ReactNode
  /**
   * Смена ключа проигрывает появление заново. Нужна там, где содержимое
   * подменяется без размонтирования — страница каталога, список заявок.
   */
  appearKey?: string
  /** Задержка в секундах: блоки одной страницы можно пустить лесенкой. */
  delay?: number
}

export interface IAlertProps {
  children: ReactNode
  title?: string
  tone?: 'info' | 'success' | 'warning' | 'danger'
  /**
   * Действие внутри сообщения: «повторить» у неудачной загрузки. Стоит под
   * текстом, а не сбоку — иначе на узком экране кнопка сжимает сам текст.
   */
  action?: ReactNode
  onClose?: () => void
}

export interface IFileInputProps {
  onSelect: (files: File[]) => void
  /** MIME-типы или расширения, ровно как их ограничивает бэкенд. */
  accept?: string
  multiple?: boolean
  label?: string
  hint?: string
  error?: string | null
  buttonLabel?: string
  disabled?: boolean
}

export interface IContainerProps {
  children: ReactNode
  as?: 'div' | 'section' | 'main' | 'header' | 'footer' | 'article'
  width?: 'narrow' | 'medium' | 'wide'
  isPadded?: boolean
}

export interface IDividerProps {
  orientation?: 'horizontal' | 'vertical'
  /** По умолчанию линия декоративная и скринридером не объявляется. */
  isSemantic?: boolean
}

export interface IVisuallyHiddenProps {
  children: ReactNode
}

export interface IPortalProps {
  children: ReactNode
  /** По умолчанию `document.body`. */
  container?: Element | null
}

export interface IHeaderUser {
  name: string
  link: ILink
}

/**
 * Строка выпадающего поиска: то, куда из шапки можно уйти одним движением.
 *
 * Адрес приходит готовым (`link`), а не собирается здесь: виджет не знает ни
 * маршрутов сайта, ни того, что бренд фильтруется полным названием, а
 * категория — слагом (см. `IProductListParams` в `apps/website`).
 */
export interface ISearchSuggestItem {
  /** Уникален в пределах всего списка: им адресуется активная строка. */
  id: string
  label: string
  link: ILink
  /** Вторая строка под названием — у товара это его бренд. */
  hint?: string
  image?: IImage
  /** Копейки, как отдаёт бэкенд. Есть только у товарных строк. */
  priceCents?: number
  /**
   * Цена — минимальная из нескольких объёмов, и подписывается «от». Ровно то
   * же, что карточка в каталоге говорит про тот же товар: без подписи строка
   * обещала бы цену, по которой продаётся только меньший из объёмов.
   */
  isPriceFrom?: boolean
  /** Товара нет в наличии: строка помечается, но остаётся рабочей ссылкой. */
  isUnavailable?: boolean
}

export interface ISearchSuggestGroup {
  title: string
  items: ISearchSuggestItem[]
}

export interface IHeaderSearchProps {
  value: string
  onChange: (value: string) => void
  /**
   * Группы подсказок под текущий запрос. `null` — их ещё не спрашивали
   * (слишком короткий запрос или первый ответ не пришёл): это не то же самое,
   * что пустой массив, который означает «искали и не нашли».
   */
  groups: ISearchSuggestGroup[] | null
  /** Последняя строка списка — «показать всё» на странице каталога. */
  allResults?: ILinkedLabel
  /** Идёт запрос: спиннер встаёт в поле вместо лупы. */
  isBusy?: boolean
  /**
   * Enter, когда ни одна строка не выделена: уйти на страницу каталога с
   * набранным запросом. Навигацию делает сайт — виджет только сообщает.
   */
  onSubmit?: () => void
  /**
   * Enter по выделенной строке. Мышью строка открывается сама (это ссылка),
   * с клавиатуры перейти может только тот, кто владеет роутером.
   */
  onSelect?: (item: ISearchSuggestItem) => void
  placeholder?: string
  /** Подпись кнопки-лупы, которая открывает панель поиска на узком экране. */
  expandLabel?: string
  /** Предел длины запроса; по умолчанию 255 — столько принимает API. */
  maxLength?: number
  /**
   * Куда написать, когда поиск ничего не нашёл: строка появляется под
   * «ничего не нашлось» и ведёт наружу. Адрес знает сайт, не виджет.
   */
  contact?: ILinkedLabel
  /**
   * Блок под «ничего не нашлось» - форма пожелания к следующему сбору
   * (`WantedProductForm`). Слот, а не готовая форма: отправлять её в API умеет
   * только сайт.
   *
   * Внутри слота фокус ведёт себя иначе, чем в остальном списке: список
   * удерживает его в поле, чтобы клик по строке успел дойти до ссылки, а в
   * форму иначе нельзя было бы напечатать.
   */
  emptyAction?: ReactNode
}

/**
 * Что покупатель написал в форме пожелания. Только текст: контакт для ответа
 * бэкенд берёт с аккаунта.
 */
export interface IWantedProductValues {
  message: string
}

export interface IWantedProductFormProps {
  title?: string
  description?: string
  /**
   * Покупатель вошёл. Пожелание оставляют только вошедшие: гостю вместо поля
   * показывается кнопка входа.
   */
  isSignedIn?: boolean
  /** Кнопка входа у гостя. Куда вести - решает сайт. */
  onSignIn?: () => void
  /** Прямой контакт магазина - гостю предлагается рядом со входом. */
  contact?: ILinkedLabel
  onSubmit: (values: IWantedProductValues) => void
  isSubmitting?: boolean
  error?: string | null
  /** Пожелание ушло: форма сменяется благодарностью. */
  isSent?: boolean
  /** Форма стоит в выпадающем списке поиска, а не на странице: без своей карточки. */
  isCompact?: boolean
}

export interface IHeaderProps {
  logo: ILinkedLabel
  /**
   * Мелкая подпись у логотипа (сезонное поздравление и т. п.). Вне ссылки
   * логотипа: на главную ведёт только само название. Обёртка логотипа —
   * точка отсчёта, так что подпись может встать и над ним (`absolute`), не
   * раздвигая шапку.
   */
  logoNote?: ReactNode
  navigation: ILinkedLabel[]
  cartLink: ILink
  cartCount?: number
  /** `null` — гость: вместо профиля показывается ссылка на вход. */
  user?: IHeaderUser | null
  loginLink: ILink
  /** Текущий путь — для `aria-current` в навигации. */
  currentHref?: string
  /**
   * Поиск по каталогу. Слот, а не готовое поле: подсказки ходят в API, а
   * шапка — часть `widgets`, где данных не бывает (`HeaderSearch` живёт здесь,
   * но наполняет его сайт).
   */
  search?: ReactNode
  /** Полоса под шапкой: дедлайн текущего сбора. */
  notice?: ReactNode
  /** Кнопка мобильного меню появляется только когда обработчик задан. */
  onMenuClick?: () => void
  /** Открыто ли мобильное меню — для `aria-expanded` у его кнопки. */
  isMenuOpen?: boolean
  /**
   * Режим «поверх героя» (главная): шапка лежит fixed поверх контента и
   * стартует без фона и границы, а после прокрутки на высоту шапки
   * возвращает обычный вид. Остальные страницы режим не включают.
   */
  isFloating?: boolean
  /**
   * Прилипает ли шапка к верху экрана. Выключается только там, где браузер
   * не даёт прилипнуть без изъяна, — см. `unpinned` в `Header.css.ts`.
   * Выключенная липкость отменяет и `isFloating`.
   */
  isPinned?: boolean
  /**
   * Декор шапки (сезонная гирлянда и т. п.). Последний ребёнок `<header>`: шапка
   * в любом режиме `relative`/`sticky`/`fixed`, так что `absolute` внутри
   * привязывается к ней и свисает под нижнюю границу. Виджет ничего про сам
   * декор не знает и событий ему не отдаёт: рисовать его надо с
   * `pointer-events: none`.
   */
  decor?: ReactNode
  /**
   * Декор на иконке корзины (шапочка и т. п.). Первый ребёнок ссылки, до иконки
   * и счётчика: ссылка `relative`, так что `absolute` ложится на неё, а счётчик
   * идёт в порядке документа после и остаётся поверх. Ссылка уже подписана
   * `aria-label`, поэтому декор должен быть `aria-hidden`.
   */
  cartDecor?: ReactNode
}

export interface IMobileMenuProps {
  isOpen: boolean
  onClose: () => void
  navigation: ILinkedLabel[]
  /** `null` — гость: вместо профиля показывается вход и регистрация. */
  user?: IHeaderUser | null
  loginLink: ILink
  registerLink?: ILink
  cartLink: ILink
  cartCount?: number
  /** Текущий путь — тот же `aria-current`, что и в шапке. */
  currentHref?: string
  /** Слот под выход из аккаунта: сама панель ничего про сессию не знает. */
  footer?: ReactNode
}

export interface IFooterLink extends ILinkedLabel {
  /** Знак перед подписью — у внешних ссылок это логотип сети. */
  icon?: ReactNode
}

export interface IFooterColumn {
  title: string
  links: IFooterLink[]
}

export interface IFooterProps {
  columns: IFooterColumn[]
  copyright: string
  /** Служебная строка у копирайта. Может нести ссылку (`AppLink`) - она подчёркнута. */
  note?: ReactNode
  /**
   * Сезонный декор подвала (ёлки и т. п.). Слой `absolute` на весь подвал, под
   * содержимым, без кликов и с `overflow: hidden`: места в потоке не занимает и
   * горизонтальной прокрутки не создаёт. Положение рисунков внутри слоя задаёт тот,
   * кто их передал; слот `aria-hidden`, пустой скрыт.
   */
  decor?: ReactNode
}

export interface IBaseLayoutProps {
  header: ReactNode
  footer: ReactNode
  children: ReactNode
}

/* --- Главная --- */

export interface ISectionHeadingProps {
  /** Надзаголовок капителью: «Свежая подборка», «Как это работает». */
  eyebrow?: string
  title: string
  description?: string
  /** Уровень для структуры документа; на внешность не влияет. */
  level?: IHeadingLevel
  /** Ссылка вбок: «весь каталог». */
  action?: ReactNode
  /**
   * Иллюстрация сразу за последним словом заголовка (сезонный декор). Стоит в
   * потоке с нулевой шириной и высотой: строки заголовка не переносятся иначе и
   * не растут, поэтому слот не двигает раскладку, даже если наполнится после
   * гидратации. Пустой слот скрыт целиком.
   */
  titleDecor?: ReactNode
}

export interface IStep {
  title: string
  description: string
  /**
   * Какую мини-сцену (`StepScene`) рисовать над текстом. Не задано —
   * карточка остаётся текстовой, как раньше.
   */
  visual?: IStepSceneKind
}

export interface IStepListProps {
  steps: IStep[]
  /**
   * Иллюстрация шага (сезонный декор) по его порядковому номеру. Лежит абсолютом
   * в правом верхнем углу карточки и места в потоке не занимает: появление после
   * гидратации раскладку не двигает, а пустой слот скрыт.
   */
  renderIcon?: (index: number) => ReactNode
}

export interface IHomeHeroProps {
  /**
   * Заголовок. Массив — готовая разбивка на строки: маска выхода работает
   * построчно, и автоматический перенос строк для неё непригоден.
   */
  title: string | string[]
  description?: string
  /**
   * Метка состояния над заголовком: «сбор открыт», «сбора сейчас нет».
   * Отдельным слотом, потому что сбор — данные сайта, а не шаблона.
   */
  badge?: ReactNode
  /**
   * Таймер до дедлайна — или сообщение, что открытого сбора нет. Стоит под
   * описанием, внутри композиции: до ревизии 3 это был угловой `aside`, и
   * главный признак модели читался как аксессуар.
   */
  status?: ReactNode
  /** Кнопки: «в каталог», «мои заявки». Слот — адреса знает страница. */
  actions?: ReactNode
  /** Мелкая строка под кнопками: счётчики каталога. */
  note?: ReactNode
  /**
   * Правая колонка: витрина товаров текущего сбора. Слот, а не список
   * товаров, — герою про каталог знать не положено, а странице нужна свобода
   * обернуть каждую карточку своим слоем (`Float`, `WishlistButton`).
   *
   * Не задана — герой раскладывается в одну колонку, как до ревизии 3.
   */
  showcase?: ReactNode
  /**
   * Замыкающая плитка витрины (`ShowcaseMore`) — выход в каталог.
   *
   * Отдельным слотом, а не последним элементом `showcase`: она живёт только в
   * ленте на узком экране и прячется, когда витрина становится кластером из
   * трёх карточек. Ширина, на которой это происходит, — дело героя, и знать
   * про неё странице незачем.
   */
  showcaseMore?: ReactNode
  /**
   * Шапка лежит поверх героя (`Header` с `isFloating`) — и под неё нужен
   * отступ сверху. По умолчанию да; во встроенном браузере Telegram шапка
   * стоит в потоке, и отступ под неё оставил бы пустоту над заголовком.
   */
  hasOverlayHeader?: boolean
  /**
   * Слот под `DecorField`: встаёт первым ребёнком в `position: absolute;
   * inset: 0`, за содержимым.
   */
  background?: ReactNode
  /**
   * Слот сезонного декора: абсолютный слой на весь герой, над `background` и под
   * содержимым, с `pointer-events: none`. Места в потоке не занимает, поэтому
   * наполнение после гидратации раскладку и LCP не меняет. Пустой слот скрыт.
   * Положение рисунков внутри слоя задаёт тот, кто их передаёт.
   */
  decor?: ReactNode
  /** Подпись индикатора прокрутки. Не задана — индикатора нет. */
  scrollHint?: string
}

/**
 * Ступень шкалы `decor.size*`. Свободных ширин у пятна нет: процент ширины
 * секции — ровно то, из-за чего товар резался на десктопе.
 */
export type IDecorSize = 'sm' | 'md' | 'lg'

/** Одно фоновое декоративное пятно `DecorField`. */
export interface IDecorSpot {
  image: IImage
  /** К какому краю секции прижато пятно. Центра нет: там контент. */
  side: 'left' | 'right'
  /**
   * Отступ от своего края секции. CSS-длина, обычно `clamp()`. На `md` и
   * выше значение обязано быть ≥ 0 — иначе товар обрежется; за край
   * разрешено уходить только ореолу.
   */
  offsetX: string
  /** Положение ЦЕНТРА пятна в процентах высоты секции. Допустимо 32–68 %. */
  top: string
  size: IDecorSize
  /** 0 — стоит на месте, 1 — уезжает на всю амплитуду скролл-параллакса. */
  depth: number
  /** Фаза левитации 0…1: соседние пятна не должны качаться синхронно. */
  floatPhase?: number
  /** Отзеркалить по горизонтали: одна и та же баночка не должна повторяться дважды. */
  isFlipped?: boolean
  /** Ярче обычного — там, где над пятном нет текста. */
  isStrong?: boolean
  /** Пастельный ореол под баночкой. По умолчанию `'brand'`. */
  halo?: 'brand' | 'accent' | 'none'
  /**
   * Грузить сразу, без ленивой загрузки, и предзагрузить ссылкой в `<head>`.
   *
   * Нужен ровно одному пятну на странице — верхнему в герое. Оно попадает в
   * первый экран и оказывается самым большим отрисованным элементом (крупнее
   * заголовка), то есть именно оно определяет LCP. Ленивым его браузер
   * находит только после раскладки — лишний круг «раскладка → обнаружение →
   * запрос» на медленной сети.
   *
   * Остальным пятнам флаг ставить нельзя: они за пределами первого экрана, а
   * приоритетная загрузка отбирает канал у того самого пятна, ради которого
   * всё и затевалось.
   */
  isPriority?: boolean
}

export interface IDecorFieldProps {
  spots: IDecorSpot[]
  /** Ссылка на прокручиваемую секцию — вход в `useScroll({ target })`. */
  containerRef: React.RefObject<HTMLElement | null>
}

export interface IHomeSectionProps {
  children: ReactNode
  /** Слот под `DecorField`. Рендерится за содержимым. */
  background?: ReactNode
  /** Фон секции: холст, мягкая марочная заливка, чернильная. */
  tone?: 'plain' | 'soft' | 'ink'
  /**
   * Вертикальный ритм. `default` — `space.huge`/`giant`, `compact` —
   * `space.xxl`/`xxxl`. Компактной идёт секция-оглавление ассортимента.
   */
  density?: 'default' | 'compact'
  /** Своя ссылка на секцию — её же отдают в `DecorField.containerRef`. */
  sectionRef?: React.RefObject<HTMLElement | null>
  id?: string
}

export interface ICategoryTilesProps {
  categories: ICategory[]
  /** Адрес плитки. Сайт строит `/catalog/category/<slug>` - страницу категории. */
  buildHref: (category: ICategory) => string
}

export interface IBrandMarqueeProps {
  brands: string[]
  /** Страница строит `/catalog?brand=<name>` — каталог такой параметр читает. */
  buildHref: (brand: string) => string
  /** Полный оборот ленты. По умолчанию рассчитывается от числа брендов. */
  durationSeconds?: number
}

/** Бренд в оглавлении `/brands`: имя, адрес страницы, число товаров. */
export interface IBrandIndexItem {
  name: string
  slug: string
  /** Товаров бренда в каталоге сейчас (снятые не считаются). */
  productCount: number
}

export interface IBrandIndexProps {
  /** Уже отсортированы - порядок задаёт страница. */
  brands: IBrandIndexItem[]
  /** Страница строит `/brands/<slug>`. */
  buildHref: (brand: IBrandIndexItem) => string
}

export interface IFaqItem {
  question: string
  answer: string
  /**
   * Ссылка внутри ответа — единственный способ вывести из FAQ наружу
   * (контакт владельца, соцсеть). Данными, а не готовым узлом: виджет сам
   * берёт адаптер `Link` из контекста и красит ссылку акцентом. Место в
   * тексте отмечается `{link}`; без метки ссылка встаёт в конце ответа.
   */
  action?: ILinkedLabel
}

export interface IFaqAccordionProps {
  items: IFaqItem[]
  /** Разрешить несколько открытых сразу. По умолчанию `false`. */
  isMultiple?: boolean
  /** Индекс раскрытого при первой отрисовке. По умолчанию ни одного. */
  defaultOpenIndex?: number
}

/**
 * Финальный блок-якорь главной. Имя намеренно не `TelegramCta`: виджет ничего
 * не знает ни про Telegram, ни про адрес бота — кнопки приходят слотом,
 * иначе презентационная библиотека знала бы про конкретный внешний сервис.
 */
export interface IHomeCtaProps {
  eyebrow?: string
  title: string
  description?: string
  /** Кнопки. Адрес бота знает страница. */
  actions: ReactNode
  /** Мелкая приписка под кнопками. Может нести ссылку (`AppLink`) - она подчёркнута. */
  note?: ReactNode
  /** Слот под `DecorField`. */
  background?: ReactNode
}

export interface IFloatProps {
  children: ReactNode
  /**
   * Фаза левитации 0…1. Разводит и стартовую точку, и период (`floatTiming`):
   * соседние элементы не должны качаться в такт. То же число и с тем же
   * смыслом, что `floatPhase` у декоративного пятна.
   */
  phase?: number
  /**
   * Амплитуда, px. Не задана — берётся `SHOWCASE_FLOAT_OFFSET`.
   *
   * Отдельно от фазы: при равной амплитуде соседи ходят по одной дуге и
   * вразнобой, но кластер всё равно читается как один качающийся объект. Ход
   * держите маленьким — под слоем живой текст и кликабельная ссылка.
   */
  distance?: number
}

export interface IParallaxProps {
  children: ReactNode
  /** Амплитуда в px: элемент едет от `+strength` к `−strength` за проход секции. */
  strength?: number
  axis?: 'x' | 'y'
  /** Секция-цель. Не задана — прогресс считается по собственной обёртке. */
  containerRef?: React.RefObject<HTMLElement | null>
  as?: 'div' | 'span'
}

/**
 * Вид мини-сцены шага: товар в корзину, корзина в заявку, решение в чате,
 * товар получен. Сцена — рисунок из токенов, а не превью настоящих данных.
 */
export type IStepSceneKind = 'cart' | 'request' | 'confirm' | 'handover'

export interface IStepSceneProps {
  kind: IStepSceneKind
  /**
   * Базовая задержка лесенки, с — та же ступень, что у `Reveal` своего шага:
   * части сцены не должны входить раньше собственной карточки.
   */
  delay?: number
}

/**
 * Карточка состояния сбора в герое. Панель не знает ни про сбор, ни про
 * таймер — метка, живая точка и место под содержимое, поэтому ею же
 * рисуется состояние «сбора нет».
 */
export interface IStatusPanelProps {
  /** Метка над содержимым: «До закрытия сбора» / «Сбор закрыт». */
  label: string
  /** Пульсирующая точка у метки: что-то происходит прямо сейчас. */
  isLive?: boolean
  tone?: 'brand' | 'muted' | 'urgent'
  children: ReactNode
}

export interface IRevealProps {
  children: ReactNode
  /** Тег обёртки: секции нужен div, элементу списка — li. */
  as?: 'div' | 'li' | 'span'
  /**
   * Задержка в секундах. Лесенка внутри списка собирается ею же —
   * `delay={staggerDelay(index)}` на каждом элементе.
   */
  delay?: number
  /** Доля видимости, при которой запускается (`viewport.amount`). */
  amount?: number
}

export interface IHomeTemplateProps {
  hero: ReactNode
  /** Секции: подборка товаров, «как это работает». Каждая — свой слот. */
  children: ReactNode
}

/* --- Витрина --- */

export interface IProductCardProps {
  product: IProduct
  href: string
  /** Название категории: у товара приходит только `categoryId`. */
  categoryName?: string | null
  sizes?: ISizes
  /** Слот под «в корзину»: внутрь ссылки-карточки кнопку класть нельзя. */
  action?: ReactNode
  /**
   * Слот в правом верхнем углу фотографии — «в избранное».
   *
   * Отдельно от `action`: сердце должно быть на месте и тогда, когда «в
   * корзину» недоступна (сбор закрыт), а в строке с ценой две круглые кнопки
   * на узкой колонке встают вплотную.
   */
  mediaAction?: ReactNode
  /**
   * Сезонное украшение поверх угла карточки (шапочка Деда Мороза). Лежит в корне
   * карточки, а не внутри `media`: у `media` `overflow: hidden`, и украшение,
   * которое висит над краем, обрезалось бы. Слот на карточке не позиционирует
   * ничего: положение (абсолют от `position: relative` карточки), `aria-hidden` и
   * `pointer-events: none` - забота того, что передано. Карточка о сезоне не знает.
   */
  decor?: ReactNode
  /**
   * Грузить фотографию сразу, без ленивой загрузки.
   *
   * Ставится карточкам первого экрана: первой в витрине героя и первому ряду
   * сетки каталога (`IProductGridProps['priorityCount']`) — они оказываются
   * LCP-элементом своей страницы, а о ленивой картинке браузер узнаёт только
   * после раскладки. Всей сетке флаг не ставят: приоритет у всех — это
   * приоритет ни у кого.
   */
  isPriority?: boolean
}

export interface IShowcaseMoreProps {
  /** Надпись: «Смотреть каталог». */
  label: string
  /** Мелкая строка под надписью: например, сколько всего товаров. */
  hint?: string
  /** Куда ведёт плитка. Адрес знает страница. */
  link: ILink
}

export interface IPaginationProps {
  page: number
  pageSize: number
  /** Всего товаров, а не страниц — так его отдаёт `IPage<T>`. */
  total: number
  onChange: (page: number) => void
}

export interface ICategoryFilterProps {
  categories: ICategory[]
  /** **Слаг**, а не id: по нему фильтрует `GET /products?category=`. `null` — все. */
  selectedSlug?: string | null
  onSelect: (slug: string | null) => void
  /** Подпись строки-сброса. По умолчанию «Все категории». */
  allLabel?: string
}

export interface IEmptyStateProps {
  title: string
  /**
   * Не только строка: подсказка иногда показывает то, на что предлагает нажать,
   * — например иконку сердца прямо в строке про избранное.
   */
  description?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  /** Уровень заголовка. По умолчанию 2 — блок обычно стоит прямо под `h1` страницы. */
  level?: IHeadingLevel
}

export interface ISearchFieldProps {
  value: string
  onChange: (value: string) => void
  label?: string
  placeholder?: string
  /**
   * Идёт поиск: лупа подменяется спиннером. Особенно нужен там, где выдача
   * остаётся на экране прежней (каталог), — иначе о том, что запрос ушёл,
   * сказать нечем.
   */
  isBusy?: boolean
  maxLength?: number
  /**
   * `false` - обёртка `div role="search"` вместо `<form>`: для поля внутри чужой
   * формы, где вложенный `<form>` невалиден. Enter при этом не отправляет
   * внешнюю форму, а только убирает клавиатуру.
   */
  isForm?: boolean
}

export interface IVariantSelectorProps {
  /**
   * Объёмы товара в порядке, заданном владельцем. Кончившиеся входят сюда
   * наравне с остальными и так же выбираются: цена и наличие показываются
   * над переключателем и относятся к выбранному объёму — узнать их можно
   * только выбрав, и отключённая кнопка эту дорогу закрывала бы.
   */
  variants: IProductVariant[]
  /** `null` — не выбрано ничего; бывает только у товара без объёмов вовсе. */
  selectedId: string | null
  onSelect: (variantId: string) => void
  /** Как называть ряд тонов; по умолчанию «Тон». */
  shadeLabel?: ShadeLabel
}

/**
 * Привязка фото к вариантам в том виде, в каком её хранит сервер: пустой
 * список — «любой», `hidden` — «ни для какого», и тогда списки пусты.
 */
export interface IVariantTags {
  volumesMl: number[]
  shades: string[]
  hidden?: boolean
}

/**
 * Галерея товара в админке, разложенная по тонам (у товара без тонов — по
 * объёмам). Целиком управляемая: порядок, привязки, описания и сами файлы
 * держит тот, кто её рисует, — форма при создании товара или страница
 * сохранённого.
 */
export interface IAdminProductGalleryProps {
  /** Фото по порядку галереи; первое — главное. */
  images: IProductImage[]
  /** Варианты, к которым можно привязать фото: группы и галочки строятся по ним. */
  variants: Pick<IProductVariant, 'volumeMl' | 'shade'>[]
  /** Запасной `alt` для превью, когда у фото своего нет. */
  productName: string
  /** Галерея после правки — целиком, в новом порядке: порядок, привязки, описания. */
  onChange: (images: IProductImage[]) => void
  /** Новые файлы с привязкой группы, в которую их добавили; встают в конец галереи. */
  onAdd: (uploads: IProductImageUpload[]) => void
  onDelete: (image: IProductImage) => void
  isBusy?: boolean
  error?: string | null
  /** Пояснение под заголовком — например, что новые тона появятся после сохранения. */
  hint?: string
  /** Как товар называет тона — в заголовках групп и в окне фото; по умолчанию «Тон». */
  shadeLabel?: ShadeLabel
}

export interface IProductGalleryProps {
  images: IProductImage[]
  /** Запасной `alt`, когда у картинки его нет. */
  productName: string
}

export interface IBreadcrumbsProps {
  items: ILinkedLabel[]
  /** Текущая страница — ссылкой не оформляется. */
  current: string
}

export interface IProductGridProps {
  products: IProduct[]
  buildHref: (product: IProduct) => string
  /** Название категории по её id: у товара приходит только `categoryId`. */
  categoryNames?: Record<string, string>
  isLoading?: boolean
  skeletonCount?: number
  /**
   * Выдача устарела: ждём новую, а на экране пока прошлая. Отличается от
   * `isLoading` тем, что показывать есть что, — сетка приглушается, а не
   * подменяется скелетоном (см. `keepPreviousData` на странице каталога).
   */
  isBusy?: boolean
  /** Что показать, когда ничего не нашлось. */
  emptyState?: ReactNode
  renderAction?: (product: IProduct) => ReactNode
  /** Слот в углу фотографии («в избранное») — см. `IProductCardProps['mediaAction']`. */
  renderMediaAction?: (product: IProduct) => ReactNode
  /**
   * Украшение карточки - см. `IProductCardProps['decor']`. Вторым аргументом
   * приходит **сквозной** номер карточки (`indexOffset + индекс на странице`):
   * решение «на какой карточке висит украшение» не должно зависеть от страницы.
   */
  renderCardDecor?: (product: IProduct, index: number) => ReactNode
  /**
   * Сколько карточек стоит в выдаче до этой страницы: `(page - 1) * pageSize`.
   * Прибавляется к индексу, который сетка отдаёт в `renderCardDecor`. По умолчанию 0.
   */
  indexOffset?: number
  /**
   * Карточки выходят лесенкой по входу сетки в вьюпорт (главная). В каталоге
   * не включается: там сетка меняется от фильтров и пагинации, и лесенка на
   * каждой подмене читалась бы как перерисовка, а не как появление.
   */
  isStaggered?: boolean
  /**
   * Сколько первых карточек грузят фотографию сразу, без ленивой загрузки.
   *
   * Ноль по умолчанию: сетке, которая стоит ниже первого экрана (подборка на
   * главной, избранное), приоритет не нужен и вреден — он отбирает канал у
   * того, что человек видит сейчас.
   *
   * Каталогу нужен: там сетка и есть первый экран, её первая карточка —
   * LCP-элемент страницы, а ленивой браузер узнаёт о ней только после
   * раскладки. Считать надо по самому широкому ряду сетки, а не по всем
   * карточкам: приоритет у всех — это приоритет ни у кого.
   */
  priorityCount?: number
}

/**
 * Полка товаров под карточкой товара: заголовок, ссылка «все» и сетка
 * каталога. Карточки и их слоты - те же, что у `ProductGrid`.
 */
export interface IProductShelfProps extends Pick<
  IProductGridProps,
  'products' | 'buildHref' | 'categoryNames' | 'renderAction' | 'renderMediaAction'
> {
  /** Заголовок секции (`h2`): «Другие товары Anua», «Похожие товары». */
  title: string
  /** Ссылка рядом с заголовком: «Все товары Anua» на страницу бренда. */
  link?: { label: string; href: string }
}

export interface IProductDetailsProps {
  product: IProduct
  /** Название категории: у товара приходит только `categoryId`. */
  categoryName?: string | null
  /**
   * Адрес страницы категории (`/catalog/category/<slug>`). Задан - метка
   * категории над заголовком становится ссылкой, как метка бренда с `brandHref`.
   */
  categoryHref?: string
  /**
   * Адрес страницы бренда (`/brands/<slug>`). Задан - метка бренда над
   * заголовком становится ссылкой; адрес строит сайт, виджет маршрутов не знает.
   */
  brandHref?: string
  /**
   * Выбранный объём. Состояние держит `apps/website` — от него зависит и
   * кнопка «в корзину», которая приезжает слотом `action`, так что хранить его
   * здесь означало бы разделить одно решение между двумя местами.
   *
   * `undefined` — у товара один объём и выбирать нечего; `null` — выбирать
   * есть из чего, но нечего выбрать: всё кончилось.
   */
  selectedVariantId?: string | null
  onSelectVariant?: (variantId: string) => void
  /**
   * Количество перед «в корзину». Слот, как и само действие: степпер правит
   * строку корзины, а это состояние `apps/website`. Показывается только у
   * позиции, которая уже в корзине (`isInCart`), — до этого количество
   * выбирать не из чего, штука там ровно одна.
   */
  quantity?: ReactNode
  /**
   * Позиция уже в корзине: количество выезжает слева, а кнопка ужимается в
   * круг со знаком корзины — подпись ей больше не нужна. Обратно строка
   * разворачивается так же, когда позицию убрали.
   */
  isInCart?: boolean
  action?: ReactNode
  /** Второе действие рядом с основным — «в избранное». */
  secondaryAction?: ReactNode
  /**
   * Строка под кнопками: почему основное действие сейчас погашено. Слот, а не
   * текст виджета, — причина («нет в сборе») принадлежит модели магазина,
   * а не карточке.
   */
  note?: ReactNode
  /**
   * Блок «коротко о покупке» (доставка, оплата, как заказать) под строкой
   * действий. Слот: факты магазина и адреса справок принадлежат сайту.
   */
  purchaseFacts?: ReactNode
  /**
   * Предложение-факт под описанием: что за товар, цена, куда доставят
   * (`SEO_PLAN.md`, 9.3). Строкой, а не слотом: собирает его сайт из полей
   * товара и фактов магазина, а виджет решает только, как оно выглядит.
   * Пустое или не переданное - строки нет.
   */
  summary?: string
}

export interface ICatalogTemplateProps {
  title: string
  /** Над заголовком: карусель акций и врезки о состоянии сбора. Пустой — витрина начинается с заголовка. */
  banner?: ReactNode
  /** «Найдено товаров: N» — объявляется скринридером при каждой смене. */
  summary?: string
  /**
   * Смена значения переводит фокус на заголовок — после смены страницы: иначе
   * фокус остаётся на пагинации внизу нового списка, и скринридер не узнаёт, что
   * список сменился. Первое значение фокус не трогает.
   */
  focusKey?: string | number
  /**
   * Полоса между заголовком и фильтрами (сезонный декор). Шаблон кладёт её в
   * поток как есть и ничего не резервирует: если место под неё нужно в первом
   * кадре, это делает сам слот (контейнер всегда в разметке, высота - из CSS).
   * Слот, скрытый через `display: none`, не оставляет зазора в колонке.
   */
  decor?: ReactNode
  /** Правый край шапки: таймер сбора и прочее, что относится ко всей витрине. */
  aside?: ReactNode
  search?: ReactNode
  filter?: ReactNode
  children: ReactNode
  pagination?: ReactNode
  /** Последний блок витрины, под пагинацией: плашка-предложение (сертификаты). Пустой - ничего. */
  footer?: ReactNode
}

export interface IProductTemplateProps {
  breadcrumbs?: ReactNode
  children: ReactNode
}

/* --- Авторизация --- */

export interface IAuthTemplateProps {
  title: string
  subtitle?: string
  children: ReactNode
  /** Ссылка «нет аккаунта?» и прочее под карточкой. */
  footer?: ReactNode
  /**
   * Сезонный декор у карточки (ёлка и т. п.). Слой `absolute` на всю карточку, без
   * места в потоке: появление после гидратации форму не сдвигает. Положение и размер
   * картинки задаёт тот, кто её передал; слот `aria-hidden`, без кликов, пустой скрыт.
   */
  decor?: ReactNode
}

export interface ILoginValues {
  /** E.164 — в этом виде его отдаёт `PhoneInput` и ждёт бэкенд. */
  phone: string
  password: string
}

export interface IRegisterValues extends ILoginValues {
  name: string
}

export interface IForgotPasswordValues {
  /** E.164 — в этом виде его отдаёт `PhoneInput` и ждёт бэкенд. */
  phone: string
}

export interface IResetPasswordValues {
  code: string
  password: string
}

/** Состояние входа через Telegram — ровно то, что панель обязана показать. */
export type TelegramLoginStatus = 'preparing' | 'waiting' | 'expired' | 'error'

export interface ITelegramLoginPanelProps {
  /** Ссылка на бота с одноразовым payload; `null`, пока её не выдал сервер. */
  botUrl: string | null
  status: TelegramLoginStatus
  /** Готовая картинка QR — кодирует ссылку сайт, не библиотека виджетов. */
  qr?: ReactNode
  /**
   * Telegram Login Widget — слотом по той же причине, что и QR: кнопку рисует чужой
   * скрипт с telegram.org, и библиотеке виджетов такое знание ни к чему.
   */
  loginWidget?: ReactNode
  /** Текст сбоя; показывается только при `status: 'error'`. */
  error?: string | null
  onRetry: () => void
  /**
   * Сообщение над шагами — например, что собранная гостем корзина после входа
   * не пропадёт. Слотом: что именно сказать, знает сайт.
   */
  notice?: ReactNode
  /**
   * Запасной путь под всем остальным: что делать без Telegram или если вход не
   * получается. Слотом — ссылки на магазин приложений и на контакты знает сайт.
   */
  help?: ReactNode
}

export interface ITelegramLinkPromptProps {
  /** Имя бота без `@`. Пустая строка — переменная окружения не настроена. */
  botUsername: string
  isLinked?: boolean
}

/* --- Корзина и оформление --- */

export interface IDeadlineCountdownProps {
  /** ISO-строка дедлайна активного сбора; `null` — сбора нет. */
  deadlineAt: string | null
  label?: string
  expiredLabel?: string
  /**
   * `inline` — строка, как в корзине, чекауте и админке (по умолчанию —
   * эти места меняться не должны). `blocks` — крупные блоки «дн/час/мин»
   * для панели героя.
   */
  variant?: 'inline' | 'blocks'
  /** Метку рисует внешняя панель (`StatusPanel`) — не дублировать. */
  isLabelHidden?: boolean
}

export interface IQuantityStepperProps {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  disabled?: boolean
  /** Уходит в `aria-label` группы — в списке позиций их несколько. */
  label?: string
  /**
   * Подпись кнопки `−`. Задаётся там, где она не уменьшает, а убирает:
   * с `min = 0` шаг вниз с единицы выносит позицию из корзины.
   */
  decreaseLabel?: string
}

export interface ICartPanelProps {
  cart: ICart | null
  buildProductHref: (productSlug: string) => string
  /** Страница акции: на неё ведёт название в подсказке «ещё N сом до …». */
  buildPromotionHref?: (promotionSlug: string) => string
  /* Позиция адресуется объёмом: двух объёмов одного товара в корзине может
     быть две строки, и товар их уже не различает. */
  onQuantityChange: (variantId: string, quantity: number) => void
  onRemove: (variantId: string) => void
  onCheckout: () => void
  /** Подпись кнопки оформления. У гостя — «Войти и оформить»: дальше будет вход. */
  checkoutLabel?: string
  /**
   * Строка под кнопкой оформления. По умолчанию — что оплаты нет; у гостя сайт
   * объясняет здесь, что перед отправкой будет вход и корзина при этом не пропадёт.
   */
  checkoutNote?: ReactNode
  /**
   * Первая загрузка корзины: рисуются скелетоны в её раскладке. Отличается
   * от `isBusy` — тот про запрос поверх уже показанной корзины.
   */
  isLoading?: boolean
  skeletonRows?: number
  /**
   * Идёт запрос, меняющий состав корзины целиком (очистка, перезагрузка): под
   * него блокируется переход к оформлению.
   *
   * Запросы по отдельным позициям сюда не попадают — иначе кнопка «Оформить»
   * гасла бы на каждое нажатие `−`/`+`; за них отвечает `isItemBusy`.
   */
  isBusy?: boolean
  /**
   * Занята ли конкретная позиция. Без этого запрос по одной строке гасил бы
   * контролы всех — на экране это читается как сбой, а не как ожидание.
   */
  isItemBusy?: (variantId: string) => boolean
  error?: string | null
  /** Показывается и на пустой корзине, и когда корзины ещё нет. */
  emptyState?: ReactNode
}

export interface ICheckoutFormProps {
  /** Цена × количество до акций: строка «Товаров: N». */
  totalCents: number
  itemCount: number
  /**
   * Акции и промокод оформления - ответ сервера. Скидки рисуются строками под
   * «Товаров», а «К оплате» берётся из `promotions.payableCents`: форма ничего не считает.
   */
  promotions?: ICartPromotions
  code?: { code: string; discountCents: number } | null
  /** Сертификат, которым оплатится заявка: строка «Оплачено сертификатом». */
  certificate?: { code: string; amountCents: number } | null
  /** «К переводу» с учётом сертификата; рисуется только вместе с `certificate`. */
  transferCents?: number
  buildPromotionHref?: (slug: string) => string
  /** Поле промокода: над комментарием. Слот, потому что проверку кода ведёт страница. */
  promoCode?: ReactNode
  deadlineAt?: string | null
  /** `null` — комментарий не заполнен; ровно это ждёт `CheckoutRequest`. */
  onSubmit: (note: string | null) => void
  /** Корзина ещё грузится: скелетон в раскладке формы. */
  isLoading?: boolean
  isSubmitting?: boolean
  error?: string | null
}

export interface ICheckoutPanelProps {
  cart: ICart | null
  buildProductHref: (productSlug: string) => string
  /**
   * Куда вести за тем, чего здесь нет: убрать позицию можно только в корзине.
   * Количество правится на месте (`onQuantityChange`).
   */
  cartHref: string
  /** Форма оформления: встаёт во вторую колонку, рядом с составом. */
  form: ReactNode
  /**
   * Дозаказ: подборщик товаров под составом — тот же `ProductPicker`, что и в
   * открытой заявке. Пока корзина грузится, слот не рисуется: добавлять в
   * состав, которого ещё не видно, не к чему.
   */
  addItem?: ReactNode
  /**
   * Правка количества прямо на оформлении. Без неё состав только читается —
   * так он показан у закрытой заявки и в админке.
   *
   * Удаления здесь нет намеренно: `ItemRow` рисует крестик только вместе с
   * `onRemove`, а промах по нему за секунду до отправки стоил бы дороже
   * перехода в корзину, куда и ведёт `cartHref`.
   */
  onQuantityChange?: (productId: string, quantity: number) => void
  /**
   * Заявка отправляется: степперы замирают, иначе нажатие `+` уходит в
   * корзину, состав которой сервер уже снял в заявку.
   *
   * Занятость отдельной позиции сюда не попадает — количество меняется
   * оптимистично, и гасить его под собственный же запрос значит терять
   * быстрые нажатия (см. `ICartPanelProps.isItemBusy`).
   */
  isBusy?: boolean
  /** Первая загрузка корзины: скелетоны в раскладке состава. */
  isLoading?: boolean
  skeletonRows?: number
  /** Подарки применённого промокода: идут за подарками акций с пометкой кода. */
  code?: { code: string; gifts: ICartGift[] } | null
}

export interface ICartTemplateProps {
  title: string
  /**
   * Украшение у заголовка (сезонный декор). Стоит справа от текста и высоты строки не
   * меняет: слот рисуется поверх, без места в раскладке. Вне сезона слот может быть
   * пустым - тогда он не занимает и зазора.
   */
  titleDecor?: ReactNode
  /**
   * Сезонный декор блока заголовка: абсолютный слой поверх него (`inset: 0`, без кликов,
   * `aria-hidden`), места в раскладке не занимает. Рисунок внутри позиционирует себя сам.
   */
  decor?: ReactNode
  summary?: string
  breadcrumbs?: ReactNode
  children: ReactNode
}

/* --- Заявки покупателя и профиль --- */

export interface IOrderStatusBadgeProps {
  status: OrderStatus
}

/** Скидка строки, как её показывает `ItemRow`: сколько, как задана и почему. */
export interface IItemRowDiscount {
  /** Во что обошлась, в тыйынах: строка стоит `lineTotalCents - cents`. */
  cents: number
  /** «10%» или «500 сом» — как задал админ. */
  label: string
  note: string | null
}

/**
 * Одна карточка позиции — общая у корзины, оформления и заявки.
 *
 * Что это за список, строка не знает: слова «корзина»/«заявка» приходят
 * подписями кнопки удаления, а всё остальное у трёх экранов одинаково.
 */
export interface IItemRowProps {
  item: IItemRowItem
  /**
   * Скидка, которую дал админ. Есть только у строк заявки: в корзине и при
   * оформлении скидок не бывает. Итог строки тогда — зачёркнутая цена и новая.
   */
  discount?: IItemRowDiscount | null
  /**
   * `null` — товара больше нет в каталоге (`productId === null` в снапшоте
   * заявки), вести ссылке некуда, а название остаётся видно.
   */
  href: string | null
  /**
   * Управление количеством и удалением. Обе отсутствуют — строка только для
   * чтения: так состав показан на оформлении, после дедлайна и в админке.
   */
  onQuantityChange?: (quantity: number) => void
  onRemove?: () => void
  /**
   * Единственную позицию заявки убрать нельзя — бэкенд ответит отказом. Кнопка
   * остаётся видимой, но заблокированной, с подсказкой из `removeBlockedLabel`.
   */
  canRemove?: boolean
  /** `aria-label` кнопки удаления: «убрать» откуда — знает вызывающий, не строка. */
  removeLabel?: string
  /** Подпись заблокированной кнопки (`canRemove === false`) — там же объяснение. */
  removeBlockedLabel?: string
  /**
   * Идёт запрос по этой позиции: блокируется удаление — второе нажатие на
   * крестик отправило бы второй запрос по уже удалённой строке.
   */
  isBusy?: boolean
  /**
   * Гасить ли на время запроса и количество.
   *
   * В заявке — да: правка уходит на сервер как есть, и второе нажатие до
   * ответа спорит с первым. В корзине — нет: там количество меняется
   * оптимистично, а запросы уходят очередью, и быстрые нажатия должны
   * складываться (2 → 3 → 4), а не пропадать под курсором.
   */
  isQuantityBusy?: boolean
  /**
   * Пояснение внутри строки, под метками: почему у позиции нет управления.
   * Лежит в самой строке, а не соседом после неё, — иначе соседи удаления
   * перестают быть строками.
   */
  note?: ReactNode
}

export interface IOrderCardProps {
  order: IOrder
  href: string
}

export interface IOrderListProps {
  orders: IOrder[]
  buildHref: (order: IOrder) => string
  isLoading?: boolean
  skeletonCount?: number
  emptyState?: ReactNode
}

export interface IOrderDetailsProps {
  /** `null` — заявки ещё нет: вместе с `isLoading` рисуется скелетон. */
  order: IOrder | null
  /** Первая загрузка: скелетон в раскладке карточки. */
  isLoading?: boolean
  skeletonRows?: number
  buildProductHref: (productSlug: string) => string
  /** Заявка относится к ещё открытому сбору — состав можно обсудить с владельцем. */
  isCurrentCycle?: boolean
  /**
   * Куда писать, если отмена владельца — ошибка: его отмену покупатель не
   * отзывает, а бот односторонний, и без адреса «напишите» никуда не ведёт.
   * Без ссылки подпись остаётся текстом — адрес знает сайт, не карточка.
   */
  contactLink?: ILink
  /**
   * Правка состава. Показывается, только когда переданы обработчики **и**
   * `order.isEditable`: одного флага мало (в админке правки нет), одних
   * обработчиков — тоже (после дедлайна бэкенд откажет).
   */
  onItemQuantityChange?: (itemId: string, quantity: number) => void
  onItemRemove?: (itemId: string) => void
  /**
   * Слот под добавление товара (`ProductPicker`): показывается на тех же двух
   * условиях, что и правка. Поиском по каталогу занимается страница — карточка
   * заявки в API не ходит.
   */
  addItem?: ReactNode
  /** Слот под промокод (`PromoCodeField`): условия те же, что у `addItem`. */
  promoCode?: ReactNode
  /** Страница «Промокоды»: на неё ведёт строка о выданном коде. Без адреса - просто текст. */
  promoCodesHref?: string
  /**
   * Сохранение комментария. `null` очищает его. Ответ `false` — не сохранилось:
   * редактор остаётся открытым с набранным текстом, а не выбрасывает его.
   */
  onNoteSave?: (note: string | null) => void | Promise<boolean>
  /** Отмена заявки покупателем: заявка не исчезает, а получает статус «Отменена». */
  onCancel?: () => void
  /**
   * Возврат отменённой заявки в работу. Показывается по `order.isRestorable`:
   * пока сбор открыт, отмена — обратимое решение, и оформлять всё заново ради
   * неё не нужно.
   */
  onRestore?: () => void
  isBusy?: boolean
  /**
   * Позиция, по которой идёт запрос. Пока он про одну строку, гасить контролы
   * остальных не за что: на экране это читается как сбой всей карточки.
   * `null` при `isBusy` — действие про заявку целиком (отмена, комментарий,
   * добавление), и блокируется весь состав.
   */
  busyItemId?: string | null
  error?: string | null
}

export interface IProductPickerProps {
  query: string
  onQueryChange: (query: string) => void
  /** Найденные товары. `null` — результатов ещё нет: либо не искали, либо ищем. */
  products: IProduct[] | null
  /**
   * Идёт поиск: рисуется скелетон, что бы ни лежало в `products`. Считается от
   * набранного в поле, а не от сетевого запроса, — иначе между последней буквой
   * и уходом запроса (дебаунс) показывать нечего.
   */
  isSearching?: boolean
  /**
   * Объёмы, которые уже есть в заявке: добавление сольётся с их строкой.
   *
   * Объёмы, а не товары: товар, продающийся в 30 и 50 мл, даёт здесь две
   * строки, и «уже в заявке» относится к одной из них.
   */
  addedVariantIds?: string[]
  /**
   * Подпись на бейдже такого товара. Меняется вместе с получателем: до
   * оформления подборщик кладёт товар в корзину, а не в заявку, и «уже в
   * заявке» там было бы неправдой.
   */
  addedLabel?: string
  /**
   * Что значит «уже добавлен». `repeat` (заявка, корзина) — можно добавить ещё
   * один, строка лишь помечена бейджем. `selected` (цели и подарки акций) —
   * повторный выбор ничего не даёт: строка подсвечена, а вместо кнопки стоит
   * неактивное «Выбран» с галочкой.
   */
  addedMode?: 'repeat' | 'selected'
  onAdd: (variantId: string) => void
  isBusy?: boolean
  /** Поиск не отдался. Отличается от пустого ответа: искать стоит ещё раз. */
  error?: string | null
  label?: string
  /** Подсказка под пустым поиском — объясняет, куда попадёт найденный товар. */
  hint?: string
}

export interface IProfileFormProps {
  /** `null` — профиль ещё грузится; вместе с `isLoading` рисуется скелетон. */
  user: IAuthUser | null
  /** Первая загрузка профиля: скелетон в раскладке формы. */
  isLoading?: boolean
  /** Телефон менять нельзя: он же логин. Наружу уходят имя и поля доставки, без крайних пробелов. */
  onSubmit: (values: IProfileValues) => void
  isSubmitting?: boolean
  error?: string | null
  isSaved?: boolean
  /** Слот под выход из аккаунта и привязку Telegram. */
  footer?: ReactNode
}

export interface IAccountTemplateProps {
  title: string
  summary?: string
  /** Разделы личного кабинета: «Мои заявки», «Профиль». */
  navigation: ILinkedLabel[]
  /** Текущий путь — для `aria-current` в навигации раздела. */
  currentHref?: string
  children: ReactNode
}

/**
 * Раздел правового документа.
 *
 * `body` — смесь абзацев и списков: строка рисуется абзацем, массив строк —
 * маркированным списком. Разделять их на два поля значило бы задавать порядок
 * («сначала все абзацы, потом все списки»), которого у документа нет.
 */
export interface ILegalSection {
  title: string
  body: (string | string[])[]
}

export interface ILegalTemplateProps {
  title: string
  /** Дата редакции в виде, пригодном и для `datetime`, и для чтения: `ДД.ММ.ГГГГ` не подойдёт. */
  updatedAt: string
  /** Вводный абзац над разделами — о чём документ и к кому относится. */
  summary?: string
  sections: ILegalSection[]
  /** Слот под контакты: куда писать по поводу написанного выше. */
  footer?: ReactNode
}

/**
 * Блок раздела справочной страницы: строка - абзац, массив строк - список,
 * элемент - как есть (абзац со ссылкой внутри, который строкой не передать).
 */
export type IInfoBlock = string | string[] | React.ReactElement

export interface IInfoSection {
  /** Якорь раздела: на него ссылаются подвал и другие страницы (`/delivery#payment`). */
  id: string
  title: string
  body: IInfoBlock[]
}

/** Строка сводки «коротко»: что и как, одной парой. */
export interface IInfoFact {
  label: string
  value: string
}

/**
 * Строка блока «Коротко о покупке» на карточке товара: тема, короткий факт и
 * ссылка на справку, где он расписан подробно.
 */
export interface IPurchaseFact extends IInfoFact {
  /** Подпись-ссылка ведёт сюда: `/delivery`, `/delivery#payment`, `/about#cycle`. */
  link: ILink
}

export interface IPurchaseFactsProps {
  /** Заголовок блока. По умолчанию - «Коротко о покупке». */
  title?: string
  facts: readonly IPurchaseFact[]
}

export interface IInfoTemplateProps {
  /** Слот под `Breadcrumbs`: та же цепочка, что уходит в `BreadcrumbList`. */
  breadcrumbs?: ReactNode
  title: string
  /** Вводный абзац под заголовком. */
  lead?: string
  /** Сводка главного над разделами - то, что человек должен понять за секунду. */
  facts?: IInfoFact[]
  sections: IInfoSection[]
  /** Слот под приписку внизу: куда писать с вопросами. */
  footer?: ReactNode
}

export interface IErrorTemplateProps {
  /**
   * Код ответа крупной цифрой. Необязателен: тем же шаблоном рисуется и
   * экран без кода — например, «раздел временно недоступен».
   */
  code?: string
  title: string
  description?: string
  /** Кнопки «в каталог», «повторить». */
  actions?: ReactNode
  /**
   * Подробности для владельца: текст ошибки, идентификатор запроса.
   * Покупателю в них смысла нет, поэтому это отдельный приглушённый блок,
   * а не часть описания.
   */
  details?: ReactNode
  /**
   * Сезонный декор у карточки (леденец и т. п.). Слой `absolute` на всю карточку, без
   * места в потоке: появление после гидратации раскладку не сдвигает. Положение и размер
   * картинки задаёт тот, кто её передал; слот `aria-hidden`, без кликов, пустой скрыт.
   */
  decor?: ReactNode
}

/* --- Модальный слой, подтверждения, уведомления --- */

export interface IModalProps {
  isOpen: boolean
  onClose: () => void
  /** Обязателен: диалог без имени скринридер объявляет как «диалог». */
  title: string
  children: ReactNode
  /** Кнопки внизу: подтвердить/отменить, сохранить. */
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  /** Закрытие по клику мимо окна. Отключается там, где форма не должна теряться. */
  isDismissable?: boolean
}

/**
 * Выбор покупателя для заявки из админки. Поиск ведёт страница: набранное,
 * дебаунс и выдача приходят снаружи, виджет только рисует.
 */
export interface ICustomerSelectProps {
  /** Выбранный покупатель; `null` — ещё не выбран, показывается поиск. */
  value: ICustomerOption | null
  /** `null` — «Изменить»: выбор снят, поиск снова на месте. */
  onChange: (customer: ICustomerOption | null) => void
  query: string
  onQueryChange: (query: string) => void
  /** Найденные. `null` — ответа на текущий запрос ещё нет. */
  results: ICustomerOption[] | null
  /** Считается от набранного, как у `ProductPicker`: скелетон стоит весь дебаунс. */
  isSearching?: boolean
  error?: string | null
  label?: string
  disabled?: boolean
}

/**
 * Окно «Создать заявку» за покупателя. Целиком управляемое: поиски, черновик
 * и отправку держит страница, виджет только рисует и сообщает о нажатиях.
 */
export interface IAdminOrderDialogProps {
  isOpen: boolean
  /** Отмена, крестик, Escape. Спросить ли подтверждение — решает страница. */
  onClose: () => void
  customerSelect: ICustomerSelectProps
  /** Поиск товара — те же пропсы, что у `ProductPicker`, без добавленных. */
  productSearch: Pick<
    IProductPickerProps,
    'query' | 'onQueryChange' | 'products' | 'isSearching' | 'error'
  >
  /** `null` — список сборов ещё грузится. Пустой — класть заявку некуда. */
  cycles: IAdminOrderCycle[] | null
  cycleId: string | null
  onCycleChange: (cycleId: string) => void
  lines: IAdminOrderDraftLine[]
  onAdd: (variantId: string) => void
  onQuantityChange: (variantId: string, quantity: number) => void
  onRemove: (variantId: string) => void
  note: string
  onNoteChange: (note: string) => void
  /** Для ссылки с позиции черновика на страницу товара. */
  buildProductHref: (productSlug: string) => string
  isBusy?: boolean
  /** Почему не создалась — остаётся в окне вместе с черновиком. */
  error?: string | null
  onSubmit: () => void
}

/**
 * Строка состава в окне «Изменить заявку». Бывшая в заявке — со своим
 * `itemId` и ценой снимка: та цена, по которой заявку взяли или оплатили, при
 * правке не меняется. Добавленная сейчас — без `itemId`, по цене каталога.
 */
export interface IAdminOrderEditLine extends Omit<IAdminOrderDraftLine, 'variantId'> {
  /** Ключ строки в окне: `itemId` у бывшей в заявке, `variantId` у новой. */
  key: string
  itemId: string | null
  /** `null` — объём с тех пор удалён из каталога насовсем; строка остаётся. */
  variantId: string | null
  /**
   * Строка заморожена: сертификат в оплаченной заявке. Количество и убрать её
   * нельзя - выпущенные коды отзываются отдельно. Рисуется без счётчика и
   * кнопки, с пояснением.
   */
  isFrozen?: boolean
}

/**
 * Окно, где админ меняет состав чужой заявки: «Ожидает подтверждения»,
 * «Ожидает оплаты» и «Подтверждена». Статус от правки не меняется, покупатель
 * только получает новый состав в боте.
 */
export interface IAdminOrderEditDialogProps {
  isOpen: boolean
  /** Отмена, крестик, Escape. Спросить ли подтверждение — решает страница. */
  onClose: () => void
  /**
   * Заявка, как её прочитали при открытии окна. Держится и после закрытия —
   * окно уезжает с анимацией, и пустая шапка мигнула бы на выходе.
   */
  order: IAdminOrder | null
  /** Поиск товара — те же пропсы, что у `ProductPicker`, без добавленных. */
  productSearch: Pick<
    IProductPickerProps,
    'query' | 'onQueryChange' | 'products' | 'isSearching' | 'error'
  >
  lines: IAdminOrderEditLine[]
  onAdd: (variantId: string) => void
  onQuantityChange: (key: string, quantity: number) => void
  onRemove: (key: string) => void
  /** Состав отличается от того, что в заявке, — без этого сохранять нечего. */
  hasChanges: boolean
  /** Для ссылки с позиции на страницу товара. */
  buildProductHref: (productSlug: string) => string
  isBusy?: boolean
  /** Почему не сохранилось — остаётся в окне вместе с правкой. */
  error?: string | null
  onSubmit: () => void
}

/** Что админ подтверждает в окне скидки. `itemId: null` — скидка на всю заявку. */
export interface IAdminOrderDiscountInput {
  itemId: string | null
  kind: DiscountKind
  /** Целые проценты (1–100) или тыйыны. */
  value: number
  /** Причина. Её видит и покупатель — в боте и в заявке на сайте. */
  note: string | null
}

/**
 * Окно «Скидка»: на строку заявки или на всю заявку, процентом или суммой, с
 * причиной. Только до оплаты — «Ожидает подтверждения» и «Ожидает оплаты».
 * Подтверждение перед отправкой спрашивает страница, а не окно.
 */
export interface IAdminOrderDiscountDialogProps {
  isOpen: boolean
  onClose: () => void
  /** Заявка, как её прочитали при открытии. Держится и после закрытия — ради анимации. */
  order: IAdminOrder | null
  isBusy?: boolean
  /** Почему не сохранилось — остаётся в окне вместе с набранным. */
  error?: string | null
  onSubmit: (input: IAdminOrderDiscountInput) => void
  /** Снять скидку, которая уже стоит у цели: у строки (`itemId`) или у заявки (`null`). */
  onRemove: (itemId: string | null) => void
  /**
   * Скидка, набранная в окне, — чтобы страница спросила у бэкенда, во что она
   * обойдётся (`preview`). `null` — набранное ещё не скидка (пустое поле,
   * процент вне 1–100). Окно зовёт его на каждое изменение цели, вида или размера.
   */
  onDraftChange: (draft: IAdminOrderDiscountDraft | null) => void
  /** Ответ бэкенда на последний `onDraftChange`. */
  preview: IAdminOrderDiscountPreview
}

/** Скидка, какой её набрали в окне, без причины — на сумму причина не влияет. */
export interface IAdminOrderDiscountDraft {
  /** Строка заявки; `null` — вся заявка. */
  itemId: string | null
  kind: DiscountKind
  value: number
}

/**
 * Во что обойдётся набранная скидка — посчитано бэкендом, тем же кодом, что
 * сохраняет. Арифметики скидок на фронтенде нет: одно место счёта — одна сумма
 * в окне, в подтверждении и в сообщении покупателю.
 */
export interface IAdminOrderDiscountPreview {
  /** Сумма заявки с этой скидкой; `null` — ещё не посчитана или отказ. */
  totalCents: number | null
  /** Почему бэкенд такую скидку не примет — текст для поля. */
  error: string | null
  /** Запрос в пути: старый ответ ещё на экране, но уже не про набранное. */
  isPending: boolean
}

/**
 * Окно сообщения покупателю через бота. Текст — снаружи (`value`/`onChange`):
 * страница очищает его после отправки и держит, если отправка не удалась.
 */
export interface IAdminMessageDialogProps {
  isOpen: boolean
  /** Кому: имя покупателя и номер заявки — в шапке окна. */
  customerName: string
  orderNumber: string
  value: string
  onChange: (value: string) => void
  /** Предел длины — счётчик под полем. */
  maxLength: number
  isBusy?: boolean
  /** Почему не ушло — остаётся в окне, чтобы текст не пропал. */
  error?: string | null
  onSend: () => void
  onClose: () => void
}

export interface IConfirmDialogProps {
  isOpen: boolean
  title: string
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** `danger` — для необратимых действий: удаление товара, категории, сбора. */
  tone?: 'danger' | 'primary'
  isBusy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Тон уведомления. `warning` — то, что человек сейчас потерял (позиция,
 * убранная из корзины или заявки): это не ошибка, но и не «всё хорошо», а
 * состояние, из которого стоит выйти — тем самым «Вернуть» рядом.
 */
export type IToastTone = 'info' | 'success' | 'warning' | 'danger'

/**
 * Обратное действие в уведомлении — «Вернуть» после удаления.
 *
 * Одно на тост и без спиннера: нажатие закрывает уведомление, а о том, чем
 * кончился сам запрос, сообщает уже следующий тост. Держать закрывающийся
 * тост открытым ради кружка означало бы вернуть на экран то, что человек
 * только что отпустил.
 */
export interface IToastAction {
  label: string
  onAction: () => void
}

export interface IToast {
  id: string
  tone: IToastTone
  title: string
  /**
   * О чём уведомление — обычно название товара. Отдельно от заголовка, чтобы
   * длинное название обрезалось само по себе, а не вместе с тем, что с ним
   * произошло («…убран из…» не говорит ничего).
   */
  subject?: string
  description?: string
  action?: IToastAction
  /**
   * Небольшая иллюстрация слева от текста (сезонный носок). Тост о ней ничего не
   * знает: обёртка скрывается, если внутри ничего не нарисовано.
   */
  icon?: ReactNode
}

export interface IToastProps {
  toast: IToast
  onDismiss: (id: string) => void
}

export interface IToastViewportProps {
  toasts: IToast[]
  onDismiss: (id: string) => void
  /**
   * Курсор зашёл на стопку или в неё попал фокус — отсчёт до автозакрытия
   * останавливается (`ToastProvider`). Уведомление с обратным ходом живёт
   * секунды, и «Вернуть», исчезающее на пути к нему, второго шанса не даёт.
   */
  onPause?: () => void
  /** Курсор ушёл, фокус вышел — отсчёт продолжается с того места, где встал. */
  onResume?: () => void
  /**
   * Текст для скринридера — в постоянных скрытых live-регионах. Уведомление,
   * вставленное в документ уже заполненным, скринридеры пропускают: они следят
   * только за областями, которые существовали до изменения.
   */
  politeAnnouncement?: string
  assertiveAnnouncement?: string
}

/* --- Загрузка файлов и статусы --- */

/**
 * Drag&drop-загрузка одного файла. Ограничения задаются явно и повторяют
 * лимиты бэкенда (`apps/api/app/catalog/router.py`): картинки — 15 MB и
 * `image/jpeg|png|webp`, файл импорта — 10 MB и `.xlsx`/`.csv`.
 */
export interface IFileDropzoneProps {
  onSelect: (file: File) => void
  /** Атрибут `accept` нативного выбора файла. */
  accept?: string
  /** Разрешённые MIME-типы; пусто — не проверять. */
  allowedTypes?: string[]
  /** Разрешённые расширения с точкой (`.xlsx`) — для файлов, чей MIME непредсказуем. */
  allowedExtensions?: string[]
  maxBytes?: number
  label?: string
  hint?: string
  /** Ошибка снаружи (ответ сервера); ошибки лимитов дропзона считает сама. */
  error?: string | null
  disabled?: boolean
  buttonLabel?: string
}

export interface IStatusSelectProps {
  value: OrderStatus
  onChange: (status: OrderStatus) => void
  label?: string
  /** Подпись остаётся для скринридера, но не занимает место в строке таблицы. */
  isLabelHidden?: boolean
  /**
   * В заявке не осталось позиций: её последний товар ушёл из каталога, и она
   * отменена от имени владельца. Возвращать в закупку нечего, бэкенд такой
   * переход отклоняет — значит, и предлагать его не надо.
   */
  isEmpty?: boolean
  /**
   * Заявка из одних сертификатов: из «Выдана» её можно отменить (бэкенд это
   * разрешает), потому что физически ничего не выдавалось.
   */
  isCertificatesOnly?: boolean
  disabled?: boolean
}

/* --- Админка --- */

export interface IAdminNavItem extends ILinkedLabel {
  icon?: ReactNode
}

export interface IAdminLayoutProps {
  title: string
  summary?: string
  navigation: IAdminNavItem[]
  currentHref?: string
  /** Кнопки раздела: «Добавить товар», «Скачать выгрузку». */
  actions?: ReactNode
  /** Фильтры раздела: встают под разделами в левой колонке. */
  sidebar?: ReactNode
  children: ReactNode
}

/** Колонка, по которой админка сортирует товары: то же, что `sort` у `GET /admin/products`. */
export type IAdminProductSortField = 'name' | 'price' | 'created'

export type ISortDirection = 'asc' | 'desc'

export interface IAdminProductSort {
  field: IAdminProductSortField
  direction: ISortDirection
}

export interface IAdminProductsTableProps {
  products: IProduct[]
  /**
   * Текущая сортировка. Таблица её не хранит: порядок строк считает бэкенд,
   * а состояние живёт там же, где остальные параметры выборки, — в адресе.
   */
  sort: IAdminProductSort
  onSortChange: (sort: IAdminProductSort) => void
  /** Название категории по её id: у товара приходит только `categoryId`. */
  categoryNames: Record<string, string>
  buildEditHref: (product: IProduct) => string
  onDelete: (product: IProduct) => void
  onRestore: (product: IProduct) => void
  isLoading?: boolean
  skeletonRows?: number
  /** id товара, по которому идёт запрос: блокирует кнопки только этой строки. */
  busyId?: string | null
  emptyState?: ReactNode
}

/** Фото, выбранное при создании товара — грузится вместе с ним, отдельного id ещё нет. */
/** Одна строка таблицы вариантов в форме товара. */
export interface IAdminProductVariantValues {
  /**
   * Вариант, из которого строка загружена; `null` — строка новая. По нему
   * бэкенд узнаёт переименованный тон: без id переименование — это снятие
   * старого тона и заведение нового, и старый уходит из корзин и заявок.
   */
  id: string | null
  /** `null` — объём не указан; бэкенд отвергает ноль, а не считает его пропуском. */
  volumeMl: number | null
  /** `null` — без тона. Тон либо у всех строк, либо ни у одной. */
  shade: string | null
  priceCents: number
  inStock: boolean
  /** Штрихкод, только цифры; `null` — пусто (стирает сохранённый). */
  gtin: string | null
}

/**
 * Фото галереи на своём месте: порядок — индекс в списке, метки — для каких
 * вариантов, `alt` — описание (`null` — без описания).
 */
export interface IProductImageArrangement {
  id: string
  volumesMl: number[]
  shades: string[]
  hidden: boolean
  alt: string | null
}

export interface IAdminProductValues {
  name: string
  slug: string
  /** HTML из редактора. Пустой редактор — пустая строка: бэкенд сохранит «без описания». */
  descriptionHtml: string
  brand: string
  /** Короткое название для поиска; пустая строка — его нет (`IProduct.searchName`). */
  searchName: string
  /** «Как ещё называют» — до трёх вариантов (`IProduct.altNames`). */
  altNames: string[]
  /**
   * Объёмы, в которых продаётся товар, — всегда хотя бы один. Товар без
   * объёма это одна строка с `volumeMl: null`, а не пустой список: цену
   * витрине надо откуда-то взять.
   */
  variants: IAdminProductVariantValues[]
  /**
   * Витринные поля товара, посчитанные по `variants` ровно так же, как их
   * считает бэкенд: цена — минимальная, объём — только когда он один, наличие
   * — «хоть один есть». Последнее слово всё равно за сервером; здесь они
   * потому, что схема создания товара их требует.
   */
  priceCents: number
  volumeMl: number | null
  categoryId: string | null
  inStock: boolean
  /** Показывать карточку в герое главной. */
  isFeatured: boolean
  /** Как товар называет тона — подпись колонки здесь и ряда на странице товара. */
  shadeLabel: ShadeLabel
  /**
   * Фото, выбранные при создании, по порядку и с привязками — первое станет
   * главным. Пусто в режиме редактирования: там фото грузятся сразу, у товара
   * уже есть id.
   */
  images: IProductImageUpload[]
}

export interface IProductImageUpload {
  file: File
  alt: string
  /** Для каких вариантов фото; пустые списки — для любых, `hidden` — ни для каких. */
  volumesMl: number[]
  shades: string[]
  hidden: boolean
}

export interface IAdminProductFormProps {
  categories: ICategory[]
  /**
   * Бренды справочника — подсказки для поля «Производитель». Набранное имя
   * бэкенд сам сопоставит с брендом (без учёта регистра, пробелов и знаков,
   * а также по прежним и русским написаниям), а незнакомое заведёт новым —
   * список лишь показывает, какие бренды уже есть.
   */
  brands?: string[]
  /** Редактирование; `undefined` — создание нового товара. */
  product?: IProduct
  onSubmit: (values: IAdminProductValues) => void
  isSubmitting?: boolean
  error?: string | null
  /**
   * Галерея есть только у сохранённого товара: грузить фото некуда, пока у
   * него нет id. При создании вместо неё фото копятся в форме (см.
   * `IAdminProductValues.images`) и уходят вместе с сабмитом.
   */
  images?: IProductImage[]
  /** Новые фото — пачкой, по порядку: встают в конец галереи. */
  onImagesUpload?: (uploads: IProductImageUpload[]) => void
  onImageDelete?: (image: IProductImage) => void
  /**
   * Новый порядок галереи, метки и описания фото — всей галереей сразу:
   * порядок — свойство списка, и по одному фото его не сохранить. Первое —
   * главное.
   */
  onImagesArrange?: (arrangement: IProductImageArrangement[]) => void
  isImageBusy?: boolean
  imageError?: string | null
  /** Слот под удаление/восстановление товара. */
  footer?: ReactNode
}

export interface IAdminCategoryValues {
  name: string
  slug: string
  /** Раздел подкатегории; `null` — верхний уровень. */
  parentId: string | null
  /**
   * Текст страницы категории; пустая строка стирает его. Форма добавления его не
   * спрашивает - текст пишется правкой уже заведённой категории.
   */
  description?: string
}

/** Бренд в админском справочнике брендов. */
export interface IAdminBrand {
  id: string
  name: string
  /** Адрес страницы бренда (`/brands/<slug>`), латиницей: `b-lab`. */
  slug: string
  /** Русские написания — видны покупателю на странице товара и в разметке. */
  altNames: string[]
  /**
   * Прежние написания (имя слитого бренда, имя до переименования). Нигде не
   * показываются: по ним импорт и ссылки `?brand=` находят этот бренд.
   */
  aliases: string[]
  /**
   * Текст владельца для страницы бренда - простые абзацы через пустую строку.
   * `null` - текста нет, и страница бренда закрыта от индексации.
   */
  description: string | null
  /** Живых товаров у бренда. */
  productCount: number
}

export interface IAdminBrandValues {
  name: string
  slug: string
  altNames: string[]
  aliases: string[]
  /** Пустая строка стирает текст. */
  description: string
}

export interface IAdminBrandsPanelProps {
  brands: IAdminBrand[]
  /** Ответ `false` — не сохранилось: строка остаётся в режиме правки с набранным. */
  onUpdate: (brand: IAdminBrand, values: IAdminBrandValues) => void | Promise<boolean>
  /** Слить `source` в `target`: товары, написания и адрес переходят к `target`. */
  onMerge: (source: IAdminBrand, target: IAdminBrand) => void | Promise<boolean>
  isLoading?: boolean
  isBusy?: boolean
  error?: string | null
}

export interface IAdminCategoriesPanelProps {
  categories: ICategoryDetails[]
  /**
   * Ответ `false` — не сохранилось: форма остаётся заполненной, а строка — в
   * режиме правки. Иначе набранное пропадало до ответа сервера, и после ошибки
   * (занятый slug) его приходилось вводить заново.
   */
  onCreate: (values: IAdminCategoryValues) => void | Promise<boolean>
  onUpdate: (category: ICategoryDetails, values: IAdminCategoryValues) => void | Promise<boolean>
  onDelete: (category: ICategoryDetails) => void
  isLoading?: boolean
  /** Идёт запрос: контролы блокируются целиком, порядок строк может измениться. */
  isBusy?: boolean
  error?: string | null
}

export interface IAdminImportPanelProps {
  onImport: (file: File) => void
  isImporting?: boolean
  /** Итог последнего импорта; `null`/`undefined` — импорта ещё не было. */
  summary?: IImportSummary | null
  /** Ошибка запроса. Ошибки строк приходят внутри `summary.errors`. */
  error?: string | null
  /**
   * Выгрузка каталога в тот же формат, который читает импорт. Не обязательна:
   * панель без неё показывает только импорт.
   */
  onExport?: () => void
  isExporting?: boolean
  /** Ошибка выгрузки. Отдельная от `error`: это разные запросы. */
  exportError?: string | null
}

/** Черновик сбора в календарных величинах магазина (таймзона `Asia/Bishkek`). */
export interface ICycleDraft {
  /** `YYYY-MM-DD`. */
  date: string
  /** `HH:MM`. */
  time: string
  label: string
}

export interface IAdminCycleCalendarProps {
  cycles: IOrderCycle[]
  /** Показываемый месяц, `YYYY-MM`. */
  month: string
  onMonthChange: (month: string) => void
  onCreate: (draft: ICycleDraft) => void
  onUpdate: (cycle: IOrderCycle, draft: ICycleDraft) => void
  /** Удаление. Кнопка есть только у прошедшего сбора: открытый не удаляется. */
  onDelete: (cycle: IOrderCycle) => void
  /**
   * Почему прошедший сбор пока нельзя удалить, или `null`, если можно. Правило
   * (закрыт, и не меньше десяти дней назад) живёт на странице и на бэкенде, а
   * календарь только показывает причину на кнопке.
   */
  deleteUnavailableReason?: (cycle: IOrderCycle) => string | null
  /**
   * Досрочное закрытие. Кнопка появляется только у сбора, который сейчас идёт:
   * закрыть — значит прекратить приём заявок, а у запланированного и у
   * прошедшего этого состояния нет.
   */
  onClose?: (cycle: IOrderCycle) => void
  /**
   * id сбора, который бэкенд отдаёт как активный. Считается не по полю
   * `status`, а по ближайшему будущему дедлайну и незакрытому статусу —
   * `status` переставляет планировщик, и до его прогона он отстаёт от факта.
   *
   * Он же отвечает на вопрос, можно ли назначить новый сбор: открытый бывает
   * только один (`active_cycle_exists`).
   */
  activeCycleId?: string | null
  /**
   * Сегодняшняя дата в таймзоне магазина, `YYYY-MM-DD`. Приходит пропсом,
   * а не считается внутри: админка рендерится на сервере, и вычисленное
   * в компоненте «сегодня» разошлось бы с гидратацией на границе суток.
   */
  today?: string
  isLoading?: boolean
  isBusy?: boolean
  error?: string | null
}

/**
 * Аккаунт глазами владельца: то же, что у себя в профиле, плюс дата
 * регистрации — по ней список и упорядочен после владельцев.
 */
export interface IAdminUser extends IAuthUser {
  createdAt: string
}

/**
 * Страница аккаунтов владельца. `total` — сколько строк нашёл поиск, админы
 * тоже; `customersTotal` — все зарегистрированные покупатели магазина, от
 * поиска не зависит.
 */
export interface IAdminUserPage extends IPage<IAdminUser> {
  customersTotal: number
}

export interface IAdminUsersTableProps {
  users: IAdminUser[]
  /**
   * Может ли смотрящий раздавать доступ. Роли меняет только `SUPER_ADMIN` — у
   * остальных админов таблица остаётся списком: кнопок нет, а не «нажми и
   * получи 403».
   */
  canManageRoles?: boolean
  onRoleChange: (user: IAdminUser, role: Role) => void
  isLoading?: boolean
  skeletonRows?: number
  /** id строки, по которой идёт запрос: блокируется только её кнопка. */
  busyId?: string | null
  emptyState?: ReactNode
}

/**
 * Строка чек-листа закупки: один объём одного товара, сложенный по всем
 * заявкам сбора (тот же лист, что и xlsx-выгрузка). Две цены у одного объёма —
 * две строки: позиции заявок хранят цену на момент оформления.
 */
export interface IChecklistItem {
  /** Устойчивый ключ строки — по нему хранится отметка «куплено». */
  key: string
  productName: string
  /** Для ссылки на страницу товара. `null` — товара в каталоге больше нет. */
  productSlug: string | null
  volumeMl: number | null
  shade?: string | null
  brand: string
  quantity: number
  unitPriceCents: number
  /**
   * Есть только у пункта, который владелец добавил в список сам, а не пришёл
   * из заявок: по нему пункт и удаляется.
   */
  extraId?: string | null
}

/** Ответ `GET /admin/checklist`: сбор, по которому собран список, и сами строки. */
export interface IAdminChecklist {
  /** `null`, только если в магазине ещё не было ни одного сбора. */
  cycle: {
    id: string
    label: string | null
    deadlineAt: string
    /** `false` — открытого сбора нет, и список взят у последнего закрытого. */
    isActive: boolean
  } | null
  items: Omit<IChecklistItem, 'key'>[]
  /**
   * Ключи строк, отмеченных купленными, — общие для всех админов. Могут
   * называть строки, которых в `items` уже нет (заявку отменили): такие не в счёт.
   */
  checkedKeys: string[]
  /** Свободные подарки (Mystery box и т. п.): их не покупают, а упаковывают. */
  customGifts: IChecklistCustomGift[]
}

/** Свободный подарок к упаковке: название, картинка и сколько штук по всем заявкам. */
export interface IChecklistCustomGift {
  title: string
  imageUrl: string | null
  quantity: number
}

export interface IAdminChecklistProps {
  items: IChecklistItem[]
  /** Ключи отмеченных строк. */
  checkedKeys: string[]
  onToggle: (key: string, checked: boolean) => void
  buildProductHref: (productSlug: string) => string
  /**
   * Удалить пункт, добавленный вручную (`extraId`). Без обработчика кнопки
   * удаления нет. Строки из заявок не удаляются никогда — их меняют сами заявки.
   */
  onRemoveExtra?: (item: IChecklistItem) => void
  /**
   * Прятать отмеченные строки — в магазине остаётся только то, что ещё купить.
   * Тумблер рисуется, только когда передан `onHideCheckedChange`.
   */
  hideChecked?: boolean
  onHideCheckedChange?: (hideChecked: boolean) => void
  /** Свободные подарки: отдельным блоком под списком, не частью закупки. */
  customGifts?: IChecklistCustomGift[]
  isLoading?: boolean
  skeletonRows?: number
  emptyState?: ReactNode
}

/** Значения формы «Добавить пункт» — уже разобранные, цена в копейках. */
export interface IChecklistExtraInput {
  name: string
  quantity: number
  unitPriceCents: number
}

export interface IAdminChecklistExtraDialogProps {
  isOpen: boolean
  isBusy?: boolean
  /** Почему не сохранилось — остаётся в окне, чтобы набранное не пропало. */
  error?: string | null
  onSubmit: (input: IChecklistExtraInput) => void
  onClose: () => void
}

export interface IAdminOrdersTableProps {
  orders: IAdminOrder[]
  onStatusChange: (order: IAdminOrder, status: OrderStatus) => void
  /**
   * Удаление у владельца — настоящее, в отличие от покупательской отмены:
   * заявка исчезает и из списка, и из выгрузок. Без обработчика колонка
   * действий не рендерится вовсе.
   */
  onDelete?: (order: IAdminOrder) => void
  /**
   * «Написать покупателю через бота» — для тех, кого по номеру в Telegram не
   * найти. Кнопка стоит в колонке действий рядом с удалением.
   */
  onMessage?: (order: IAdminOrder) => void
  /**
   * «Изменить состав». Кнопка есть у каждой заявки, но доступна только в
   * `ADMIN_EDITABLE_STATUSES`: дальше товар на полке или выдан, а отменённая
   * заявка — запись о том, что её нет.
   */
  onEdit?: (order: IAdminOrder) => void
  /**
   * «Скидка» на строку или на всю заявку. Кнопка есть у каждой заявки, но
   * доступна только до оплаты (`DISCOUNTABLE_STATUSES`).
   */
  onDiscount?: (order: IAdminOrder) => void
  buildProductHref: (productSlug: string) => string
  isLoading?: boolean
  skeletonRows?: number
  busyId?: string | null
  emptyState?: ReactNode
  /**
   * Строка «Итого» под таблицей. Считается по всем заявкам под фильтрами, а не
   * по странице: таблица листается, и сумма двадцати строк владельцу ничего не
   * говорит. Без неё строки итогов нет.
   */
  summary?: IAdminOrdersSummary & { orderCount: number }
}

/* --- Акции и промокоды (админка) --- */

/** Статус акции в таблице. Вычисляет бэкенд (`promotion_status`), не хранит. */
export type PromotionStatus = 'DISABLED' | 'SCHEDULED' | 'ACTIVE' | 'FINISHED' | 'ARCHIVED'

/**
 * Какие строки заявки подходят: подходит строка, попавшая под любой из списков.
 * Все три пусты — вся корзина.
 */
export interface IPromotionTarget {
  productIds: string[]
  categoryIds: string[]
  brands: string[]
}

export type PromotionConditionType = 'SUBTOTAL' | 'QUANTITY' | 'CONTAINS'

export type PromotionContainsMode = 'ANY' | 'ALL'

export interface IPromotionSubtotalCondition {
  type: 'SUBTOTAL'
  minCents: number
  target?: IPromotionTarget | null
}

export interface IPromotionQuantityCondition {
  type: 'QUANTITY'
  minQuantity: number
  target?: IPromotionTarget | null
}

export interface IPromotionContainsCondition {
  type: 'CONTAINS'
  target: IPromotionTarget
  mode: PromotionContainsMode
}

export type IPromotionCondition =
  IPromotionSubtotalCondition | IPromotionQuantityCondition | IPromotionContainsCondition

export type PromotionRewardType = 'DISCOUNT' | 'GIFT' | 'PROMO_CODE'

/** Свободный подарок (название и картинка) или товар из каталога (вариант бесплатно). */
export type PromotionGiftKind = 'CUSTOM' | 'PRODUCT'

export interface IPromotionDiscountReward {
  type: 'DISCOUNT'
  kind: DiscountKind
  /** Процент (1-100) или сумма в тыйынах. */
  value: number
  /** Нет цели — скидка на корзину; есть — на подходящие строки. */
  target?: IPromotionTarget | null
}

export interface IPromotionGiftReward {
  type: 'GIFT'
  gift: PromotionGiftKind
  title: string
  /** Адрес картинки из нашего хранилища (`POST /admin/promotions/gift-image`). */
  imageUrl: string | null
  variantId: string | null
  quantity: number
}

/** Что может дать сам промокод: промокод, выдающий промокод, был бы цепочкой без конца. */
export type IPromotionCodeReward = IPromotionDiscountReward | IPromotionGiftReward

export interface IPromotionPromoCodeReward {
  type: 'PROMO_CODE'
  /** Срок в днях с выдачи — либо `validFrom`/`validUntil`, не оба сразу. */
  validDays: number | null
  validFrom: string | null
  validUntil: string | null
  conditions: IPromotionCondition[]
  rewards: IPromotionCodeReward[]
}

export type IPromotionReward =
  IPromotionDiscountReward | IPromotionGiftReward | IPromotionPromoCodeReward

/** Акция, как её отдаёт `GET /admin/promotions`. */
export interface IPromotion {
  id: string
  slug: string
  title: string
  descriptionHtml: string | null
  bannerMobileUrl: string | null
  bannerDesktopUrl: string | null
  startsAt: string
  /** `null` — бессрочная: идёт, пока её не выключат или не уберут в архив. */
  endsAt: string | null
  isEnabled: boolean
  announce: boolean
  announcedAt: string | null
  sortOrder: number
  conditions: IPromotionCondition[]
  rewards: IPromotionReward[]
  status: PromotionStatus
  /** Живые участия: заявки, не отменённые и не снятые с акции. */
  participantsCount: number
  /** Выбор владельца в разделе «Баннеры»; скидка акции от него не зависит. */
  showInCarousel: boolean
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Участие одной заявки в акции — строка списка «Участники». */
export interface IPromotionParticipant {
  orderPromotionId: string
  orderId: string
  userId: string
  userName: string
  orderStatus: OrderStatus
  orderTotalCents: number
  /** Снимок наград на момент участия. */
  rewards: IPromotionReward[]
  /** Заявку отменили или условия перестали выполняться — участие снято. */
  releasedAt: string | null
  createdAt: string
}

/** Участие заявки в акции или промокоде, как его показывает заявка. */
export interface IOrderPromotion {
  id: string
  promotionId: string | null
  promoCodeId: string | null
  /** Это промокод - выданный или владельца (у второго задан `promotionId`), а не акция. */
  isPromoCode: boolean
  title: string
  discountCents: number
}

export interface IOrderGift {
  id: string
  orderPromotionId: string
  kind: PromotionGiftKind
  title: string
  imageUrl: string | null
  productId: string | null
  variantId: string | null
  quantity: number
}

export type PromoCodeView = 'ACTIVE' | 'RESERVED' | 'USED' | 'REVOKED' | 'EXPIRED'

export interface IOrderPromoCode {
  id: string
  code: string
  status: PromoCodeView
  conditions: IPromotionCondition[]
  rewards: IPromotionCodeReward[]
  validFrom: string
  /** `null` - промокод владельца без даты окончания. */
  expiresAt: string | null
}

/** Рекомендованные размеры баннеров: подписи в форме и пропорции превью. */
export type PromotionBannerVariant = 'mobile' | 'desktop'

/* ---- Черновики строк конструктора: числа здесь строками, как их набирает человек ---- */

export interface IPromotionConditionDraft {
  /** Ключ строки в списке — только для React, на сервер не уходит. */
  key: string
  type: PromotionConditionType
  /** Сумма в сомах (`SUBTOTAL`). */
  amount: string
  /** Штук (`QUANTITY`). */
  quantity: string
  mode: PromotionContainsMode
  /** У `SUBTOTAL`/`QUANTITY` цель необязательна, у `CONTAINS` — нужна. */
  hasTarget: boolean
  target: IPromotionTarget
}

export interface IPromotionRewardDraft {
  key: string
  type: PromotionRewardType
  /** `DISCOUNT`. */
  kind: DiscountKind
  /** Процент или сумма в сомах. */
  value: string
  hasTarget: boolean
  target: IPromotionTarget
  /** `GIFT`. */
  gift: PromotionGiftKind
  giftTitle: string
  giftImageUrl: string | null
  giftVariantId: string | null
  giftQuantity: string
  /** `PROMO_CODE`: настройки кода; в остальных строках — `null`. */
  promoCode: IPromoCodeDraft | null
}

export interface IPromoCodeDraft {
  validity: 'DAYS' | 'DATES'
  validDays: string
  /** `YYYY-MM-DD` по магазину. */
  validFromDate: string
  validUntilDate: string
  conditions: IPromotionConditionDraft[]
  rewards: IPromotionRewardDraft[]
}

/** Ошибки строк конструктора по `key` строки. */
export type IPromotionRowErrors = Record<string, string>

/**
 * Каталог для конструктора условий и наград. Данные приходят снаружи, а запросы
 * делает страница: виджет только вызывает `searchProducts` и `uploadGiftImage`.
 */
export interface IPromotionCatalog {
  categories: ICategory[]
  /** Заведённые бренды — подсказки для поля брендов. */
  brands: string[]
  /** Поиск товаров по слову, с вариантами; пустая выдача — `[]`. */
  searchProducts: (query: string) => Promise<IProduct[]>
  /** Названия уже выбранных товаров и вариантов по id (страница дочитывает неизвестные). */
  labels: Record<string, string>
  /** Виджет запоминает название только что выбранного товара или варианта. */
  onLabel: (id: string, label: string) => void
  /** Загрузка картинки подарка; ответ — адрес из нашего хранилища. Отказ — `Error` с текстом. */
  uploadGiftImage: (file: File) => Promise<string>
}

export interface IPromotionProductSearchProps {
  searchProducts: (query: string) => Promise<IProduct[]>
  /** Выбран вариант: товар приходит целиком, чтобы запомнить его название. */
  onPick: (product: IProduct, variantId: string) => void
  /** Уже выбранные варианты — строка помечается выбранной. */
  pickedVariantIds?: string[]
  /**
   * Уже выбранные товары целиком (цель акции хранит товары, а не объёмы): все их
   * варианты в выдаче помечаются выбранными.
   */
  pickedProductIds?: string[]
  label?: string
  hint?: string
}

export interface IPromotionTargetFieldProps {
  value: IPromotionTarget
  onChange: (target: IPromotionTarget) => void
  catalog: IPromotionCatalog
  /** Заголовок группы полей — скринридер читает его с каждым полем. */
  legend?: string
}

export interface IPromotionConditionBuilderProps {
  value: IPromotionConditionDraft[]
  onChange: (conditions: IPromotionConditionDraft[]) => void
  catalog: IPromotionCatalog
  errors?: IPromotionRowErrors
  /** Не больше стольких строк (`MAX_PROMOTION_CONDITIONS`). */
  maxRows?: number
}

export interface IPromotionRewardBuilderProps {
  value: IPromotionRewardDraft[]
  onChange: (rewards: IPromotionRewardDraft[]) => void
  catalog: IPromotionCatalog
  errors?: IPromotionRowErrors
  /** В награде промокода нельзя ни другой промокод, ни выбор «промокод» в списке типов. */
  allowPromoCode?: boolean
  /** Уже есть строка-промокод: второго в акции быть не может. */
  maxRows?: number
  /** «Настроить» у строки-промокода: окно живёт выше, в форме. */
  onEditPromoCode?: (key: string) => void
}

export interface IPromotionBannerFieldProps {
  variant: PromotionBannerVariant
  /** Сохранённый баннер (адрес) или локальный выбор (blob-адрес до сохранения акции). */
  url: string | null
  onSelect: (file: File) => void
  onRemove: () => void
  isBusy?: boolean
  error?: string | null
  /** Показывает, что без этого баннера акция не попадёт в карусель. */
  isRequired?: boolean
}

export interface IAdminPromotionsTableProps {
  promotions: IPromotion[]
  buildEditHref: (promotion: IPromotion) => string
  /** «Дублировать» — ссылка на форму добавления, предзаполненную этой акцией. */
  buildDuplicateHref: (promotion: IPromotion) => string
  onToggleEnabled: (promotion: IPromotion) => void
  onShowParticipants: (promotion: IPromotion) => void
  /** Решает страница: удаление или архив (если есть участники) — по `participantsCount`. */
  onDelete: (promotion: IPromotion) => void
  isLoading?: boolean
  skeletonRows?: number
  busyId?: string | null
  emptyState?: ReactNode
}

/** Начальные значения формы: сохранённая акция или копия для «дублировать». */
export type IAdminPromotionInitialValues = Pick<
  IPromotion,
  | 'title'
  | 'slug'
  | 'descriptionHtml'
  | 'startsAt'
  | 'endsAt'
  | 'isEnabled'
  | 'announce'
  | 'sortOrder'
  | 'conditions'
  | 'rewards'
>

/** Значения формы акции, готовые к отправке. Баннеры — файлами, их грузят отдельно. */
export interface IAdminPromotionValues extends Omit<
  IAdminPromotionInitialValues,
  'descriptionHtml'
> {
  /** Пустая строка — описания нет. */
  descriptionHtml: string
  /** Выбранные при создании баннеры; у сохранённой акции они грузятся сразу и тут пусты. */
  banners: Record<PromotionBannerVariant, File | null>
}

export interface IAdminPromotionFormProps {
  catalog: IPromotionCatalog
  initialValues?: IAdminPromotionInitialValues
  /**
   * Баннеры сохранённой акции. Их наличие включает режим правки: загрузка и снятие
   * идут сразу (`onBannerUpload`, `onBannerRemove`). Без него (создание) файлы
   * копятся в форме и уходят после создания акции.
   */
  savedBanners?: Record<PromotionBannerVariant, string | null>
  onBannerUpload?: (variant: PromotionBannerVariant, file: File) => void
  onBannerRemove?: (variant: PromotionBannerVariant) => void
  isBannerBusy?: boolean
  bannerError?: string | null
  onSubmit: (values: IAdminPromotionValues) => void
  isSubmitting?: boolean
  error?: string | null
  /** Слот под удаление акции. */
  footer?: ReactNode
}

/** Сворачиваемая панель формы: заголовок-кнопка и тело. */
export interface IFormSectionProps {
  title: string
  /** Сводка рядом с заголовком; показывается и у свёрнутой секции. */
  summary?: string
  isOpen: boolean
  onToggle: () => void
  children: ReactNode
}

/** Начало и конец окна действия, как их набирает человек: дата и время по магазину. */
export interface IPromotionPeriod {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

export interface IPromotionPeriodFieldsProps extends IPromotionPeriod {
  /** «Бессрочная»: конец не нужен, уйдёт `endsAt: null`. */
  isOpenEnded: boolean
  /** Текст ошибки у начала и у конца; форма отдаёт его, когда показывать уже можно. */
  errors: { start: string | null; end: string | null }
  onChange: (patch: Partial<IPromotionPeriod>) => void
  onOpenEndedChange: (isOpenEnded: boolean) => void
  /** Подпись переключателя; по умолчанию - как у акции. */
  openEndedLabel?: string
  /** Подсказка под временем конца; по умолчанию - как у акции. */
  endHint?: string
  /** Начала нет (новость «показывать сразу»): поля начала не рисуются. */
  hideStart?: boolean
}

/** Промокод владельца, как его отдаёт `GET /admin/promo-codes`. */
export interface IAdminPromoCode {
  id: string
  code: string
  title: string
  descriptionHtml: string | null
  startsAt: string
  /** `null` - без даты окончания: действует, пока код не выключат или не уберут в архив. */
  endsAt: string | null
  isEnabled: boolean
  /** Персональный код: пользоваться им могут только эти покупатели. Пустой список - общий. */
  assignedUsers: IAssignedUser[]
  /** Сколько раз один покупатель может применить код, не чаще раза за сбор. `null` - без ограничений. */
  usesPerCustomer: number | null
  conditions: IPromotionCondition[]
  rewards: IPromotionCodeReward[]
  status: PromotionStatus
  /** Живые использования - все, всеми покупателями. */
  participantsCount: number
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Покупатель, которому выдан персональный код: срез `ICustomerOption` плюс признак удалённого аккаунта. */
export interface IAssignedUser extends ICustomerOption {
  /** Аккаунт стёрт: код уже никто не применит. */
  isDeleted: boolean
}

/** Начальные значения формы: сохранённый промокод или копия для «дублировать». */
export type IAdminPromoCodeInitialValues = Pick<
  IAdminPromoCode,
  | 'title'
  | 'descriptionHtml'
  | 'startsAt'
  | 'endsAt'
  | 'isEnabled'
  | 'assignedUsers'
  | 'usesPerCustomer'
  | 'conditions'
  | 'rewards'
> & {
  /** `null` - у копии своей строки нет: форма подставит новый `SULU-XXXXX`. */
  code: string | null
}

/** Значения формы промокода, готовые к отправке. */
export interface IAdminPromoCodeValues {
  /**
   * Код без пробелов (дефис - часть кода), в верхнем регистре. Форма всегда отправляет строку; `null`
   * (сгенерировать на сервере) API по-прежнему принимает.
   */
  code: string | null
  title: string
  /** Пустая строка - описания нет. */
  descriptionHtml: string
  startsAt: string
  endsAt: string | null
  isEnabled: boolean
  /** Пустой список - общий код. */
  assignedUsers: ICustomerOption[]
  /** `null` - без ограничений (не чаще раза за сбор). */
  usesPerCustomer: number | null
  conditions: IPromotionCondition[]
  rewards: IPromotionCodeReward[]
}

export interface IAdminPromoCodeFormProps {
  catalog: IPromotionCatalog
  /** Выбор покупателя для персонального кода: поиск ведёт страница. Значение формы держит сама. */
  customerSelect: Omit<ICustomerSelectProps, 'value' | 'onChange' | 'label'>
  /** Без значений - создание (в поле уже готовый `SULU-XXXXX`); с ними - правка или дубль. */
  initialValues?: IAdminPromoCodeInitialValues
  /** Сохранённый промокод: на кнопке «Сохранить», а смена кода предупреждает о прежнем. */
  isSaved?: boolean
  onSubmit: (values: IAdminPromoCodeValues) => void
  isSubmitting?: boolean
  error?: string | null
  /** Слот под удаление промокода. */
  footer?: ReactNode
}

export interface IAdminPromoCodesTableProps {
  promoCodes: IAdminPromoCode[]
  buildEditHref: (promoCode: IAdminPromoCode) => string
  /** «Дублировать» - ссылка на форму добавления, предзаполненную этим кодом. */
  buildDuplicateHref: (promoCode: IAdminPromoCode) => string
  onCopy: (promoCode: IAdminPromoCode) => void
  onToggleEnabled: (promoCode: IAdminPromoCode) => void
  onShowParticipants: (promoCode: IAdminPromoCode) => void
  /** Решает страница: удаление или архив (если код уже применяли) - по `participantsCount`. */
  onDelete: (promoCode: IAdminPromoCode) => void
  isLoading?: boolean
  skeletonRows?: number
  busyId?: string | null
  emptyState?: ReactNode
}

export interface IAdminPromoCodeDialogProps {
  isOpen: boolean
  onClose: () => void
  /** Настройки кода, с которыми окно открылось (черновик строки `PROMO_CODE`). */
  value: IPromoCodeDraft
  /** Сохранить — вернуть правленный черновик; закрытие без него отбрасывает правки. */
  onSave: (draft: IPromoCodeDraft) => void
  catalog: IPromotionCatalog
}

export interface IAdminPromotionParticipantsDialogProps {
  isOpen: boolean
  onClose: () => void
  promotionTitle: string
  /** Текущая страница участников; `null` — она ещё грузится. */
  participants: IPromotionParticipant[] | null
  /** Пагинация — из конверта `IPage`: страница с 1, размер и всего участников. */
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  error?: string | null
  buildOrderHref: (orderId: string) => string
}

/* --- Акции и промокоды (витрина) --- */

/** Подарок в корзине или в проверке кода: виртуальная строка, в `cart_items` её нет. */
export interface ICartGift {
  kind: PromotionGiftKind
  /** Подпись товара («Тушь, 10 мл») или слова владельца («Mystery box»). */
  title: string
  /** Свободный подарок без картинки рисуется заглушкой. */
  imageUrl: string | null
  productId: string | null
  variantId: string | null
  quantity: number
}

/** Акция, которую корзина уже берёт, и что она снимает с суммы. */
export interface ICartPromotion {
  promotionId: string
  slug: string
  title: string
  discountCents: number
  gifts: ICartGift[]
}

/** «Ещё 300 сом до подарка»: корзина не добирает до акции одной суммой. */
/**
 * Акция по всей корзине, до которой не хватает суммы и/или штук: «Ещё 300 сом и
 * 2 товара до акции». Одно из чисел может быть нулём, оба - никогда. Акции с
 * выбранными товарами, категориями или брендами подсказок не дают.
 */
export interface ICartPromotionHint {
  promotionId: string
  slug: string
  title: string
  missingCents: number
  missingQuantity: number
}

export interface ICartPromotions {
  applied: ICartPromotion[]
  hints: ICartPromotionHint[]
  gifts: ICartGift[]
  itemsDiscountCents: number
  orderDiscountCents: number
  discountCents: number
  /** Сколько заплатить с учётом всех акций (и кода, если он учтён). Считает сервер. */
  payableCents: number
}

/** Акция в публичной выдаче `GET /promotions`: без флагов и счётчиков владельца. */
export interface IPublicPromotion {
  id: string
  slug: string
  title: string
  descriptionHtml: string | null
  bannerMobileUrl: string | null
  bannerDesktopUrl: string | null
  startsAt: string
  /** `null` — бессрочная: идёт, пока её не выключат или не уберут в архив. */
  endsAt: string | null
  conditions: IPromotionCondition[]
  rewards: IPromotionReward[]
  /** Названия товаров из условий и наград (и вложенного промокода); снятых с продажи нет. */
  products: INamedRef[]
  /** Названия категорий из условий и наград. */
  categories: INamedRef[]
}

/** Товар или категория, которые называет акция: id из правил и то, как его зовут. */
export interface INamedRef {
  id: string
  name: string
  slug: string
}

/** Названия по id - чем `describeCondition`/`describeReward` называют цель словами. */
export interface IPromotionNames {
  products: Record<string, string>
  categories: Record<string, string>
}

/** Код покупателя на странице «Промокоды». */
export interface IPromoCode extends IOrderPromoCode {
  /** Название акции, выдавшей код, а у персонального кода владельца - его собственное название. */
  promotionTitle: string | null
  /** Персональный код владельца: `promotionTitle` - его имя, а не акция, которая его выдала. */
  isOwnerCode: boolean
  /** Описание персонального кода от владельца (очищенный HTML); у выданного кода `null`. */
  descriptionHtml: string | null
  sourceOrderId: string | null
  /** Заявка, которая держит код (в заявке) или потратила его (использован). */
  usedOrderId: string | null
  createdAt: string
}

/** Что оказалось в едином поле ввода: промокод или подарочный сертификат. */
export type PromoCodeCheckKind = 'PROMO_CODE' | 'CERTIFICATE'

/** Сертификат из проверки: сколько покроет сейчас и до какого числа действует. */
export interface ICertificateCheck {
  code: string
  amountCents: number
  validUntil: string
}

/** Сертификат заявки: сколько он оплачивает от `totalCents` (сам итог не уменьшает). */
export interface IOrderCertificate {
  code: string
  amountCents: number
}

/**
 * Ответ `POST /cart/promo-code/check`: код работает, и вот что будет с суммой.
 *
 * `kind` говорит, что ввели. У промокода (`PROMO_CODE`) заполнен `code`, у сертификата
 * (`CERTIFICATE`) - `certificate`, а `code` равен `null`, суммы тогда - корзины без акций.
 */
export interface IPromoCodeCheck {
  kind: PromoCodeCheckKind
  certificate: ICertificateCheck | null
  code: IOrderPromoCode | null
  discountCents: number
  gifts: ICartGift[]
  cartTotalCents: number
  payableCents: number
  promotions: ICartPromotions
}

/** Потеря или приобретение акции от правки заявки (`POST /orders/{id}/edit-preview`). */
export interface IPromotionRef {
  promotionId: string
  title: string
}

export interface IOrderEditPreview {
  lostPromotions: IPromotionRef[]
  gainedPromotions: IPromotionRef[]
  totalCents: number
  /** Сколько покроет сертификат запроса; у остальных правок `null` или нет. */
  certificateCents?: number | null
}

export interface IGiftLineProps {
  gift: Pick<ICartGift, 'title' | 'imageUrl' | 'quantity'>
  /** Строка под названием: откуда подарок («Акция «Чёрная пятница»»). */
  note?: string
}

export interface IPromotionLinesProps {
  promotions: ICartPromotions
  /**
   * `discounts` - строки «Акция - сумма» для блока итогов, `hints` - «ещё N сом до …»
   * над ним. Обе рисуются из одного ответа сервера, суммы здесь не считаются.
   */
  kind: 'discounts' | 'hints'
  /** Адрес страницы акции для названия в подсказке; без него - просто текст. */
  buildPromotionHref?: (slug: string) => string
  /** Применённый промокод: своя строка скидки среди акций (`discounts`). */
  code?: { code: string; discountCents: number } | null
}

export interface IPromoCodeCardProps {
  code: IPromoCode
  /** Копирование уходит наружу: буфер обмена и тост - дело сайта. */
  onCopy?: (code: string) => void
  /** Адрес заявки, которая держит или потратила код. */
  buildOrderHref?: (orderId: string) => string
}

/** Код из «Моих промокодов» в списке выбора под полем промокода. */
export interface IPromoCodeOption {
  code: string
  /** «Скидка 10% · от 3 000 сом» - что даёт, по-русски. */
  label: string
}

export interface IPromoCodeFieldProps {
  /** Введённый, но не применённый код. */
  value: string
  onChange: (value: string) => void
  onApply: () => void
  /** Применённый и проверенный промокод: показывается строкой над полем. */
  applied: { code: string; discountCents: number; description: string } | null
  onRemove: () => void
  /**
   * Применённый сертификат: вторая строка, у заявки он живёт в своём слоте рядом с
   * промокодом. `null` - слот свободен, `undefined` - слота нет. Поле ввода уходит,
   * когда заняты все слоты.
   */
  appliedCertificate?: { code: string; amountCents: number; description?: string } | null
  onRemoveCertificate?: () => void
  /** Идёт проверка (на оформлении) или применение к поданной заявке. */
  isChecking?: boolean
  error?: string | null
  /** Коды покупателя, которые можно применить одним нажатием. */
  options?: IPromoCodeOption[]
  onPickOption?: (code: string) => void
  /** Ссылка «Все мои промокоды» под списком; без неё ссылки нет (нечего показывать). */
  allCodesHref?: string
  disabled?: boolean
}

/** Откуда слайд: акция или своя новость владельца. */
export type BannerKind = 'PROMOTION' | 'NEWS'

/** Что показывает админский список про слайд; считает бэкенд, не хранится. */
export type BannerState =
  'PROMOTION_OFF' | 'FINISHED' | 'SCHEDULED' | 'NO_IMAGE' | 'HIDDEN' | 'SHOWN'

/** Слайд карусели в том виде, в каком его рисует витрина: ссылка уже собрана. */
export interface IBannerSlide {
  /** `promotion:<id>` или `news:<id>`; ключ в списке и в порядке. */
  key: string
  kind: BannerKind
  /** Заголовок текстового слайда и `alt` картинки. */
  title: string
  text: string | null
  /** Есть - слайд картиночный; нет - текстовый (только у новости). */
  imageMobileUrl: string | null
  imageDesktopUrl: string | null
  /** Куда ведёт слайд; `null` - не ссылка. */
  href: string | null
  /** Внешняя ссылка (`https://`): открывается в новой вкладке. */
  isExternal: boolean
  /** Подпись кнопки текстового слайда; по умолчанию «Подробнее». */
  ctaLabel: string | null
}

export interface IPromoCarouselProps {
  slides: IBannerSlide[]
  /** Пауза между слайдами, мс. */
  intervalMs?: number
}

/** Слайд, как его отдаёт `GET /banners`. */
export interface IBannerSlideDto {
  key: string
  kind: BannerKind
  title: string
  text: string | null
  imageMobileUrl: string | null
  imageDesktopUrl: string | null
  promotionSlug: string | null
  linkUrl: string | null
  ctaLabel: string | null
}

/** Поля своей новости в админском списке и в форме. */
export interface IAdminNewsBanner {
  title: string
  text: string | null
  linkUrl: string | null
  ctaLabel: string | null
  imageMobileUrl: string | null
  imageDesktopUrl: string | null
  /** `null` - показывать сразу. */
  startsAt: string | null
  /** `null` - без даты окончания. */
  endsAt: string | null
  isEnabled: boolean
}

/** Строка списка `GET /admin/banners`: акция или новость. */
export interface IAdminBannerItem {
  key: string
  /** Id акции или новости. */
  id: string
  kind: BannerKind
  state: BannerState
  /** Выбор владельца: «Показывать в карусели» у акции, `isEnabled` у новости. */
  isShown: boolean
  position: number | null
  slide: IBannerSlideDto
  promotionId: string | null
  promotionStatus: PromotionStatus | null
  startsAt: string | null
  endsAt: string | null
  news: IAdminNewsBanner | null
  createdAt: string
}

export interface IAdminBannersBoardProps {
  /** Весь список в порядке карусели. */
  items: IAdminBannerItem[]
  buildPromotionHref: (item: IAdminBannerItem) => string
  buildNewsEditHref: (item: IAdminBannerItem) => string
  onToggleShown: (item: IAdminBannerItem, isShown: boolean) => void
  /** Полный порядок ключей после перестановки: бэкенд принимает список целиком. */
  onReorder: (keys: string[]) => void
  onDeleteNews: (item: IAdminBannerItem) => void
  isLoading?: boolean
  skeletonRows?: number
  /** Строки, над которыми идёт запрос: их действия недоступны. */
  busyKeys?: ReadonlySet<string>
  /** Идёт сохранение порядка: стрелки всех строк недоступны. */
  isReordering?: boolean
  emptyState?: ReactNode
}

/** Что уходит из формы новости; файлы - только при создании, у сохранённой они грузятся сразу. */
export interface INewsBannerDraft {
  title: string
  text: string | null
  linkUrl: string | null
  ctaLabel: string | null
  startsAt: string | null
  endsAt: string | null
  isEnabled: boolean
  images: Record<PromotionBannerVariant, File | null>
}

export interface IAdminNewsBannerFormProps {
  initialValues?: IAdminNewsBanner
  /** Задано вместе с `onImageUpload`: новость сохранена, файл уходит на сервер сразу. */
  savedImages?: Record<PromotionBannerVariant, string | null>
  onImageUpload?: (variant: PromotionBannerVariant, file: File) => void
  onImageRemove?: (variant: PromotionBannerVariant) => void
  isImageBusy?: boolean
  imageError?: string | null
  onSubmit: (values: INewsBannerDraft) => void
  isSubmitting?: boolean
  error?: string | null
  footer?: ReactNode
}

export interface IPromotionDetailsProps {
  promotion: IPublicPromotion
  /** Куда ведёт кнопка под условиями: каталог, где акция и работает. */
  catalogHref: string
}

/** Один номинал сертификата: вариант, цена которого - сам номинал. */
export interface ICertificateFaceValue {
  /** Id варианта - именно его витрина кладёт в корзину. */
  id: string
  faceValueCents: number
  inStock: boolean
}

/** Дизайн сертификата на витрине, как его отдаёт `GET /certificates`. */
export interface IPublicCertificate {
  id: string
  name: string
  slug: string
  description: string | null
  descriptionHtml: string | null
  /** Меньший из номиналов. */
  priceCents: number
  /** Есть ли хоть один номинал в наличии. */
  inStock: boolean
  faceValues: ICertificateFaceValue[]
  images: IProductImage[]
}

/** Переключатель номинала: радиогруппа, общая у карточки и страницы дизайна. */
export interface IFaceValuePickerProps {
  faceValues: ICertificateFaceValue[]
  /** Выбранный номинал (id варианта); `null` - ничего не выбрано. */
  selectedId: string | null
  onSelect: (faceValueId: string) => void
  /**
   * Id элемента, чьё имя идёт перед словом «Номинал» в имени группы (название
   * дизайна); без него группа подписана одним «Номинал».
   */
  labelledBy?: string
}

/**
 * Строка действий страницы товара и сертификата: количество, «в корзину» и
 * второе действие. Все три - слоты из `apps/website`.
 */
export interface ICartActionRowProps {
  /** Количество слева - показывается, только пока `isInCart`. */
  quantity?: ReactNode
  /** Позиция в корзине: кнопка ужимается в круг, выезжает количество. */
  isInCart?: boolean
  action?: ReactNode
  /** Второе действие рядом с основным, круглое (`«в избранное»`). */
  secondaryAction?: ReactNode
}

/** Страница дизайна сертификата: фото, описание, номиналы, действие. */
export interface ICertificateDetailsProps {
  certificate: IPublicCertificate
  /** Выбранный номинал (id варианта); `null` - выбрать нечего. */
  selectedId: string | null
  onSelect: (faceValueId: string) => void
  /** Количество перед «В корзину» - как у товара, только у номинала в корзине. */
  quantity?: ReactNode
  /** Выбранный номинал уже в корзине: кнопка ужимается в круг, выезжает количество. */
  isInCart?: boolean
  /** Слот под «В корзину»: знать про корзину виджету незачем. */
  action?: ReactNode
  /** Слот под действием: «как это работает» и подобное. */
  note?: ReactNode
}

/** Состояние сертификата покупателя: считает сервер на момент ответа. */
export type MyCertificateState = 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'SPENT'

export type MyCertificateUseStatus = 'RESERVED' | 'USED' | 'RELEASED'

/** Одно списание с сертификата: заявка, сумма и судьба резерва. */
export interface IMyCertificateUse {
  /** `null` у списания из чужой заявки (получателя): адреса её покупателю не отдают. */
  orderId: string | null
  /** Заявка принадлежит самому покупателю; ссылка на неё есть только у своей. */
  isOwnOrder: boolean
  amountCents: number
  status: MyCertificateUseStatus
  createdAt: string
}

/** Сертификат покупателя на странице «Промокоды» (`GET /me/certificates`). */
export interface IMyCertificate {
  id: string
  code: string
  faceValueCents: number
  balanceCents: number
  validFrom: string
  validUntil: string
  createdAt: string
  /** Хранимый статус; для показа нужен `state`. */
  status: 'ACTIVE' | 'REVOKED'
  state: MyCertificateState
  /** Название дизайна; `null`, если запись дизайна пропала. */
  designName: string | null
  /** Заявка, в которой куплен сертификат; `null`, если её удалили. */
  sourceOrderId: string | null
  uses: IMyCertificateUse[]
  /** Выдан администратором в подарок, а не куплен по заявке. */
  isGift: boolean
  /** Текст администратора получателю; только у подарка и только если его написали. */
  giftMessage: string | null
  /** У дизайна есть шаблон: `GET /me/certificates/{id}/pdf` отдаст файл. */
  pdfAvailable: boolean
}

export interface ICertificateCodeCardProps {
  certificate: IMyCertificate
  /** Копирование уходит наружу: буфер обмена и тост - дело сайта. */
  onCopy?: (code: string) => void
  /** Адрес заявки; `null` - заявка не своя или адрес неизвестен, строка остаётся без ссылки. */
  buildOrderHref?: (orderId: string) => string | null
  /** «Скачать PDF»: скачивание (запрос с токеном) - дело сайта. Кнопка есть только при `pdfAvailable`. */
  onDownloadPdf?: (certificate: IMyCertificate) => void
  /** Файл собирается: кнопка занята. */
  isPdfBusy?: boolean
}

/** Плашка «Подарите сертификат» под пагинацией каталога; вся плашка - ссылка. */
export interface ICertificateTeaserProps {
  href: string
}

/**
 * Раздел пояснения на странице «Сертификаты»: заголовок, затем по желанию абзац,
 * шаги по порядку (`<ol>`) и пункты без порядка (`<ul>`).
 */
export interface ICertificateGuideSection {
  title: string
  note?: string
  steps?: string[]
  points?: string[]
}

/** Пояснение под дизайнами на странице «Сертификаты». */
export interface ICertificateGuideProps {
  sections: ICertificateGuideSection[]
  /** Строки под разделами, по центру: пожелание и подпись магазина. */
  closing?: string[]
  /** Якорь блока: на него ведёт «Подробнее» из вводного абзаца. */
  id?: string
}

/** Карточка дизайна сертификата на странице «Сертификаты». */
export interface ICertificateCardProps {
  certificate: IPublicCertificate
  /** Страница дизайна - `/catalog/{slug}`; на неё ведёт название. */
  href: string
  /** Выбранный номинал (id варианта); `null` - ничего не выбрано. */
  selectedId: string | null
  onSelect: (faceValueId: string) => void
  /** Слот под «В корзину»: знать про корзину карточке незачем. */
  action?: ReactNode
  sizes?: ISizes
  isPriority?: boolean
}

/** Дизайн сертификата для админки: `GET /admin/certificates/designs`. */
export interface ICertificateDesign extends IPublicCertificate {
  searchName: string | null
  altNames: string[]
  /** Заполнено у архивного дизайна; только список с `includeDeleted` его вернёт. */
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Строка списка номиналов в форме: `id` - у уже сохранённого (его сумма не меняется). */
export interface ICertificateFaceValueInput {
  id?: string
  faceValueCents: number
  inStock: boolean
}

export interface ICertificateDesignCreate {
  name: string
  slug: string
  description?: string | null
  descriptionHtml?: string | null
  searchName?: string | null
  altNames?: string[]
  faceValues: ICertificateFaceValueInput[]
}

/** PATCH: пропущенное поле не меняется, `faceValues` заменяет список целиком. */
export type ICertificateDesignUpdate = Partial<ICertificateDesignCreate>

/* --- Админка: дизайны подарочных сертификатов --- */

/**
 * Строка списка номиналов в форме. Сохранённый номинал (`id`) неизменяем:
 * сумма показана текстом, строку можно только убрать или переключить наличие.
 * Новая строка (`id` нет) - поле «Номинал, сом».
 */
export interface IFaceValueRow {
  /** Стабильный ключ строки в списке: у новой `id` ещё нет. */
  key: string
  /** Id варианта сохранённого номинала; у новой строки его нет. */
  id?: string
  /** Сумма сохранённого номинала, копейки; у новой строки - `null`. */
  faceValueCents: number | null
  /** Набранная сумма новой строки, в сомах. */
  price: string
  inStock: boolean
}

export interface IAdminFaceValuesEditorProps {
  rows: IFaceValueRow[]
  onChange: (rows: IFaceValueRow[]) => void
  /** Ошибки строк, по порядку: показываются у поля своей строки. */
  rowErrors?: (string | null)[]
  /** Ошибка списка целиком («добавьте хотя бы один номинал»). */
  error?: string | null
}

export interface IAdminTabsProps {
  items: ILinkedLabel[]
  /** Адрес текущей вкладки: она подсвечена и помечена `aria-current`. */
  currentHref: string
  /** Имя навигации для скринридера: «Разделы сертификатов». */
  label: string
}

export interface IAdminCertificateDesignValues {
  name: string
  slug: string
  /** HTML из редактора; пустая строка - «без описания». */
  descriptionHtml: string
  /** Короткое название для поиска; пустая строка - его нет. */
  searchName: string
  altNames: string[]
  /** Весь список номиналов: сохранённые с `id`, новые без. Хотя бы один. */
  faceValues: ICertificateFaceValueInput[]
  /** Фото, выбранные при создании, по порядку: первое станет главным. Пусто при правке. */
  images: IProductImageUpload[]
}

export interface IAdminCertificateDesignFormProps {
  /** Редактирование; `undefined` - новый дизайн. */
  design?: ICertificateDesign
  onSubmit: (values: IAdminCertificateDesignValues) => void
  isSubmitting?: boolean
  error?: string | null
  /** Галерея сохранённого дизайна; при создании фото копятся в форме. */
  images?: IProductImage[]
  onImagesUpload?: (uploads: IProductImageUpload[]) => void
  onImageDelete?: (image: IProductImage) => void
  onImagesArrange?: (arrangement: IProductImageArrangement[]) => void
  isImageBusy?: boolean
  imageError?: string | null
  /** Слот под «В архив» / «Восстановить». */
  footer?: ReactNode
  /** Только просмотр (архивный дизайн): поля недоступны, «Сохранить» нет, фото без управления. */
  isReadOnly?: boolean
}

export interface IAdminCertificateDesignsTableProps {
  designs: ICertificateDesign[]
  buildEditHref: (design: ICertificateDesign) => string
  onArchive: (design: ICertificateDesign) => void
  onRestore: (design: ICertificateDesign) => void
  isLoading?: boolean
  skeletonRows?: number
  busyId?: string | null
  emptyState?: ReactNode
}

/** Покупатель сертификата в реестре владельца; `null` у записи - аккаунта больше нет. */
export interface IAdminCertificateBuyer {
  id: string
  name: string
  phone: string
}

/** Администратор, выдавший сертификат в подарок. */
export interface IAdminCertificateGranter {
  id: string
  name: string
}

/** Строка реестра выпущенных сертификатов: `GET /admin/certificates`. */
export interface IAdminCertificate extends IMyCertificate {
  buyer: IAdminCertificateBuyer | null
  /** Заметка «За что» у подарка; клиенту не отдаётся. */
  grantNote: string | null
  /** Кто выдал подарок; `null` - не подарок или аккаунта выдавшего больше нет. */
  grantedBy: IAdminCertificateGranter | null
}

/** Итог по всему реестру, а не по выбранным фильтрам. */
export interface IAdminCertificatesSummary {
  /** Сколько сертификатов действует сейчас. */
  activeCount: number
  /** Сумма остатков действующих - то, что магазин ещё должен погасить, копейки. */
  outstandingCents: number
}

export interface IAdminCertificatePage extends IPage<IAdminCertificate> {
  summary: IAdminCertificatesSummary
}

export interface IAdminIssuedCertificatesTableProps {
  certificates: IAdminCertificate[]
  /** Адрес заявки, в которой куплен сертификат; `null` - ссылки нет. */
  buildOrderHref: (orderId: string) => string | null
  /** Копирование уходит наружу: буфер обмена и тост - дело сайта. */
  onCopy: (certificate: IAdminCertificate) => void
  onExtend: (certificate: IAdminCertificate) => void
  onRevoke: (certificate: IAdminCertificate) => void
  isLoading?: boolean
  skeletonRows?: number
  busyId?: string | null
  emptyState?: ReactNode
}

export interface IAdminCertificateExtendDialogProps {
  isOpen: boolean
  /** Код сертификата - в шапке окна. */
  code: string
  /** Выбранный последний день, `YYYY-MM-DD`; снаружи, чтобы окно не хранило черновик. */
  value: string
  onChange: (value: string) => void
  /** Сегодня по магазину, `YYYY-MM-DD`: от него считаются границы выбора. */
  today: string
  isBusy?: boolean
  /** Почему не продлилось (ответ сервера): остаётся в окне. */
  error?: string | null
  onSubmit: () => void
  onClose: () => void
}

/** Что окно выдачи сертификата отдаёт наружу; `requestId` добавляет сайт. */
export interface IAdminCertificateGrantValues {
  userId: string
  designId: string
  variantId: string
  /** Последний день, `YYYY-MM-DD`. */
  validUntil: string
  /** Заметка «За что»; пустая - `null`. */
  note: string | null
  /** Сообщение получателю; пустое - `null`. */
  message: string | null
}

export interface IAdminCertificateGrantDialogProps {
  isOpen: boolean
  /** Поиск и выбор получателя ведёт страница. */
  customerSelect: ICustomerSelectProps
  /** Дизайны сертификатов; `null` - ещё грузятся. Архивные окно не предлагает. */
  designs: ICertificateDesign[] | null
  /** Почему не загрузились дизайны. */
  designsError?: string | null
  /** Сегодня по магазину, `YYYY-MM-DD`: от него считаются границы и срок по умолчанию. */
  today: string
  isBusy?: boolean
  /** Почему не выдался (ответ сервера): остаётся в окне, набранное не теряется. */
  error?: string | null
  onSubmit: (values: IAdminCertificateGrantValues) => void
  onClose: () => void
}

/** Какой из трёх текстов лежит в рамке шаблона PDF. */
export type CertificateBoxKey = 'code' | 'faceValue' | 'expiry'

export type CertificateBoxAlign = 'left' | 'center' | 'right'

/**
 * Рамка текста на шаблоне PDF. `x`, `y`, `w`, `h` - доли картинки от 0 до 1, начало в
 * левом верхнем углу; `fontSize` - доля высоты картинки.
 */
export interface ICertificateBox {
  x: number
  y: number
  w: number
  h: number
  fontSize: number
  /** `#RRGGBB`. */
  color: string
  align: CertificateBoxAlign
  bold: boolean
}

export type ICertificateBoxes = Record<CertificateBoxKey, ICertificateBox>

/** Шаблон PDF дизайна: `GET /admin/certificates/designs/{id}/template`. */
export interface ICertificateTemplate {
  imageUrl: string
  widthPx: number
  heightPx: number
  boxes: ICertificateBoxes
}

export interface IAdminCertificateTemplateEditorProps {
  /** `null` - шаблона ещё нет: редактор предлагает загрузить картинку. */
  template: ICertificateTemplate | null
  /** Загрузка или замена картинки; рамки при замене сохраняются. */
  onUploadImage: (file: File) => void
  onSaveBoxes: (boxes: ICertificateBoxes) => void
  /** «Пример PDF»: сайт скачивает файл с токеном. */
  onPreview: () => void
  onDelete: () => void
  /** Идёт запрос: всё недоступно. */
  isBusy?: boolean
  isPreviewing?: boolean
  error?: string | null
  /** Архивный дизайн: рамки и картинка только на просмотр. */
  isReadOnly?: boolean
}
