import type { IProduct } from 'widgets/types'
import { formatPrice } from 'widgets/atoms'
import { formatVolume, formatVolumes, hasPriceRange, variantVolumes } from 'widgets/utils'
import { publicConfig } from '@/сonfig'

/**
 * Тексты для поисковика: `<title>` и `<meta name="description">`.
 *
 * Вынесены из страниц отдельно, потому что формулы у всех типов страниц общие
 * и одинаково завязаны на длину: `<title>` поисковик обрезает примерно на 60
 * знаках, описание — на 160. Обрезает он **с конца**, поэтому порядок слов в
 * формулах не декоративный: сначала то, по чему ищут и о чём спрашивают
 * (название, цена, гео), в хвосте — то, что не жалко потерять.
 *
 * Гео в заголовке стоит намеренно: по общим запросам каталог из четырёх
 * десятков позиций не конкурирует с магазинами на тысячи, и весь расчёт на
 * длинный хвост «марка + товар + Бишкек» (`SEO_PLAN.md`).
 *
 * Ничего не выдумывается: в тексты попадает только то, что есть в БД. У товара
 * без описания получается описание из марки, названия и цены — короче, но
 * правда.
 */

export const SITE_NAME = 'Sululu'

/**
 * Заголовок и описание главной. Гео здесь не для красоты: «Бишкек» — половина
 * запроса, по которому этот магазин вообще можно найти.
 */
export const SITE_TITLE = 'Sululu - косметика в Бишкеке по выгодным ценам'

export const SITE_DESCRIPTION =
  'Косметика и уход в Бишкеке по выгодным ценам: берём напрямую и общим заказом. Соберите заявку до закрытия сбора - подтвердим её в Telegram.'

/**
 * Адрес страницы, каким его видит внешний мир. Относительный путь тут не
 * годится нигде: ни скрапер превью, ни разметка `JSON-LD` базы не имеют.
 */
export function absoluteUrl(path: string): string {
  return `${publicConfig('siteUrl')}${path}`
}

/** Дальше поисковик всё равно обрежет — считаем это потолком, а не желаемым. */
export const TITLE_LIMIT = 60

export const DESCRIPTION_LIMIT = 160

const CITY = 'Бишкеке'

/**
 * Хвост описания: общий для всех страниц и потому наименее ценный — уходит первым.
 *
 * Казахстан назван (`SEO_PLAN.md`, 8.5): пятая часть показов приходит оттуда,
 * а доставка туда есть. Прежнее «заявка через Telegram» снято: заявка
 * оформляется на сайте, в Telegram приходят подтверждение и счёт, — а
 * короче хвост и приписывается к описанию чаще.
 */
const DELIVERY_NOTE = 'Доставка по Бишкеку, Кыргызстану и в Казахстан.'

/**
 * Обрезка по границе слова.
 *
 * `slice(0, 160)` рубит посреди слова, и в выдаче это видно: описание
 * обрывается огрызком. Здесь строка укорачивается до последнего пробела,
 * с неё снимается повисшая запятая или тире, и ставится многоточие.
 */
export function clamp(text: string, limit: number): string {
  if (text.length <= limit) {
    return text
  }

  const cut = text.slice(0, limit - 1)
  const lastSpace = cut.lastIndexOf(' ')

  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:—-]+$/u, '')}…`
}

/**
 * Марка и название одной строкой.
 *
 * Название в каталоге иногда уже начинается с марки («Celimax Pore+Dark Spot
 * Brightening Serum» при марке «Celimax»), потому что и то и другое приходит
 * из прайса импортом. Подставлять марку вторым слоем в таких случаях нельзя —
 * получится «Celimax Celimax Pore+…».
 */
export function productFullName(product: IProduct): string {
  const brand = product.brand?.trim() ?? ''
  const name = product.name.trim()

  if (brand === '' || name.toLowerCase().startsWith(brand.toLowerCase())) {
    return name
  }

  return `${brand} ${name}`
}

/**
 * Название товара для поисковика: короткое, если владелец его завёл
 * (`searchName`, «Тонер B:Lab 9:1 Perfect Balance»), иначе марка с названием.
 */
export function productSearchName(product: IProduct): string {
  const searchName = product.searchName?.trim() ?? ''

  return searchName === '' ? productFullName(product) : searchName
}

/**
 * Заголовок товара: `{название} - {цена}, купить в Бишкеке | Sululu`.
 *
 * Цена стоит сразу за названием, потому что о ней в выдаче спрашивают чаще
 * всего (`SEO_AUDIT.md`, A.4 и A.8), а поисковик режет заголовок с конца.
 * Варианты перечислены от полного к короткому; берётся первый, который
 * помещается в 60 знаков. Порядок потерь — от наименее ценного: сначала уходит
 * имя магазина (марка в заголовке и так есть), потом объём, потом «купить в
 * Бишкеке», и цена уходит последней — точнее, не уходит вовсе.
 *
 * Объём дописывается только к названию из марки и имени: короткое название
 * владелец пишет сам, и если объём в нём нужен, он его туда и вписал.
 * Название товара не режется никогда: обрубок в выдаче хуже длинного заголовка,
 * который поисковик обрежет сам.
 */
export function productTitle(product: IProduct): string {
  const name = productSearchName(product)
  const volume = hasSearchName(product) ? null : productVolumeLabel(product)
  const withVolume = volume === null ? name : `${name}, ${volume}`
  const price = productPriceLabel(product)

  const variants = [
    `${withVolume} - ${price}, купить в ${CITY} | ${SITE_NAME}`,
    `${withVolume} - ${price}, купить в ${CITY}`,
    `${name} - ${price}, купить в ${CITY}`,
    `${name} - ${price}`,
  ]

  // Последний вариант отдаётся даже когда он длиннее лимита: цена — то, ради
  // чего этот порядок вообще заведён, и выкинуть её, лишь бы уложиться в 60
  // знаков, значит оставить в выдаче то же, что было до правки. Длинное
  // название без короткого так и выглядит: «название - цена», хвост
  // поисковик обрежет сам, но прочитает целиком.
  return variants.find(variant => variant.length <= TITLE_LIMIT) ?? variants[variants.length - 1]
}

function hasSearchName(product: IProduct): boolean {
  return (product.searchName?.trim() ?? '') !== ''
}

/**
 * Объём товара для заголовка: «50 мл» у обычного, «30 / 50 мл» у того, что
 * продаётся в нескольких. У второго `volumeMl` пуст — одним числом его не
 * описать, — и без этого из заголовка пропало бы то, по чему товар ищут.
 */
function productVolumeLabel(product: IProduct): string | null {
  return variantVolumes(product.variants).length > 1
    ? formatVolumes(product.variants)
    : formatVolume(product.volumeMl)
}

/**
 * Цена для заголовка и описания. «от» у товара, варианты которого стоят
 * по-разному: `priceCents` там — цена самого дешёвого, и без оговорки выдача
 * обещала бы её за любой из них. Тона одного объёма цену не делят.
 */
function productPriceLabel(product: IProduct): string {
  const price = formatPrice(product.priceCents)

  return hasPriceRange(product.variants) ? `от ${price}` : price
}

/**
 * Текст, приведённый к виду для сравнения: без регистра, «ё» как «е», любые
 * знаки и пробелы между словами — один пробел. «B:Lab 9:1» и «b lab 9 1» так
 * совпадают, а владелец, переписавший название в описание с другой
 * пунктуацией, всё равно его повторил.
 */
function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/gu, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Есть ли в тексте марка товара целым словом. Без марки — всегда «да». */
function mentionsBrand(text: string, product: IProduct): boolean {
  const brand = normalizeForCompare(product.brand ?? '')

  return brand === '' || ` ${normalizeForCompare(text)} `.includes(` ${brand} `)
}

/**
 * Где в описании кончается название, с которого оно начинается, — индекс в
 * исходной строке. Сравнение то же, что в `normalizeForCompare`, поэтому
 * границу ищем перебором префиксов: знаки в оригинале и в нормализованном виде
 * не совпадают по позициям. Целым словом: «Тонер» не кончается внутри «Тонеры».
 */
function nameEnd(description: string, name: string): number | null {
  const target = normalizeForCompare(name)

  if (target === '') {
    return null
  }

  for (let end = 1; end <= description.length; end++) {
    const next = description.charAt(end)

    if (
      (next === '' || !/[\p{L}\p{N}]/u.test(next)) &&
      normalizeForCompare(description.slice(0, end)) === target
    ) {
      return end
    }
  }

  return null
}

interface INameMatch {
  /** Где в (обрезанном) описании кончается название. */
  end: number
  /** Есть ли в совпавшем названии марка: без неё марку пишем сами. */
  hasBrand: boolean
}

/**
 * С какого названия товара начинается описание владельца — полного, короткого
 * или без марки. Названия с маркой предпочтительнее: совпадение только по
 * названию без марки тоже повтор, но марку тогда в описании никто не назовёт.
 */
function leadingProductName(description: string, product: IProduct): INameMatch | null {
  const fullName = productFullName(product)
  const searchName = product.searchName?.trim() ?? ''
  const candidates = [fullName, searchName, product.name.trim()]
    .filter(name => name !== '')
    .map(name => ({ name, hasBrand: mentionsBrand(name, product) }))
    // Стабильная сортировка: с маркой вперёд, порядок внутри групп сохраняется.
    .sort((a, b) => Number(b.hasBrand) - Number(a.hasBrand))

  for (const { name, hasBrand } of candidates) {
    const end = nameEnd(description, name)

    if (end !== null) {
      return { end, hasBrand }
    }
  }

  return null
}

/**
 * Первое предложение описания — ровно та «краткая польза», которой в БД
 * отдельного поля нет. `skip` — сколько знаков в начале пропустить, прежде чем
 * искать конец предложения: точка внутри названия («Dr. Althea») предложение
 * не заканчивает.
 */
function firstSentence(text: string, skip = 0): string | null {
  if (text === '') {
    return null
  }

  const [rest] = text.slice(skip).split(/(?<=[.!?])\s/u)
  const benefit = (text.slice(0, skip) + (rest ?? '')).trim()

  // Точка в конце не косметика: без неё описание товара сцепляется с хвостом
  // про доставку в одно предложение — «…острова Токто Доставка по Бишкеку».
  return /[.!?]$/u.test(benefit) ? benefit : `${benefit}.`
}

/**
 * Описание товара.
 *
 * Собирается из трёх частей по убыванию ценности: цена с маркой, польза из
 * описания товара (если владелец его заполнил) и общий хвост про доставку.
 * Хвост стоит последним не по привычке: он же первым и пропадает, когда
 * описание товара оказывается длинным.
 *
 * Если описание владельца само начинается с названия, название второй раз не
 * пишется: длинное корейское имя дважды подряд съедало половину из 160 знаков
 * (`SEO_AUDIT.md`, A.8). Тогда первым идёт цена, а название приходит в
 * следующем же предложении — из описания, целиком, даже с точкой внутри.
 * Совпало только название без марки — марка остаётся в начале:
 * «B:Lab по выгодной цене - …».
 */
export function productDescription(product: IProduct): string {
  const description = product.description?.trim() ?? ''
  const match = description === '' ? null : leadingProductName(description, product)
  const benefit = firstSentence(description, match?.end ?? 0)
  const price = productPriceLabel(product)
  const brand = product.brand?.trim() ?? ''

  let opening = `${productFullName(product)} по выгодной цене - ${price}.`

  if (match !== null) {
    opening =
      match.hasBrand || brand === ''
        ? `Выгодная цена - ${price}.`
        : `${brand} по выгодной цене - ${price}.`
  }

  const head = [opening, benefit].filter((part): part is string => part !== null).join(' ')

  const withNote = `${head} ${DELIVERY_NOTE}`

  // Хвост приписывается только целиком. Обрезанный по лимиту, он оставляет в
  // выдаче обрывок вроде «доставка по Бишкеку и…» — это хуже, чем его
  // отсутствие, а `clamp` остаётся страховкой на случай длинного описания.
  return withNote.length <= DESCRIPTION_LIMIT ? withNote : clamp(head, DESCRIPTION_LIMIT)
}

export const CATALOG_TITLE = `Каталог косметики - купить в ${CITY} | ${SITE_NAME}`

export const CATALOG_DESCRIPTION =
  'Косметика в Бишкеке по выгодным ценам: уход за лицом и волосами, ' +
  'наборы, гаджеты. Доставка по Кыргызстану, заявка через Telegram.'
