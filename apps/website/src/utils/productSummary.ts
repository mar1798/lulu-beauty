import type { ICategory, IProduct } from 'widgets/types'
import { formatPrice } from 'widgets/atoms'
import { formatVolume, hasPriceRange, productAltNames, variantVolumes } from 'widgets/utils'
import { productFullName, SITE_NAME } from '@/utils/seo'
import { DELIVERY_ROUTE } from '@/utils/shopFacts'

/**
 * Предложение-факт под описанием товара (`SEO_PLAN.md`, 9.3):
 *
 * «B:Lab Perfect Balance Toner (Б Лаб / тонер 9:1) - тонер, 150 мл. Цена в
 * Sululu - 2 240 сом, доставка по Бишкеку, регионам Кыргызстана и в Казахстан.»
 *
 * ИИ-ответы и сниппеты вытаскивают со страницы одно-два предложения, и такое
 * предложение должно быть понятно само по себе: что за товар, сколько стоит,
 * куда доставят. Собирается из полей, а не пишется вручную на каждую карточку,
 * и ничего не досочиняет - нет поля, нет и куска фразы:
 *
 * - марка и название - `productFullName`, то же, что в разметке и `<title>`
 *   (марка не повторяется, если название с неё уже начинается);
 * - в скобках - русские написания бренда и товара (`productAltNames`, 8.2).
 *   Это единственное место карточки, где они видны, и на нём держится
 *   `alternateName` разметки; нет написаний - нет скобок;
 * - «что это» - подкатегория товара, как её назвал владелец («Тонер»,
 *   «Сыворотка»). Отдельного поля «тип товара» в каталоге нет, и выдумывать
 *   его из названия нельзя. Берётся только подкатегория (у неё есть раздел):
 *   разделы и категории верхнего уровня - «Уход за лицом», «Гаджеты»,
 *   «Наборы косметики», «Anti-age» - называют полку, а не товар, и фраза
 *   «X - гаджеты» ничего бы не сказала. Товар вне подкатегории, или
 *   подкатегория уже есть в названии («Крем для лица …» в «Крем») - куска нет;
 * - объём - только когда он у товара один: у товара в 30 и 50 мл объём
 *   выбирают, и одно число здесь было бы неправдой;
 * - цена - `priceCents` товара, то есть самый дешёвый вариант, и с «от»,
 *   когда варианты стоят по-разному: то же правило, что у `<title>`
 *   (`productTitle`) и у разметки, где этот минимум - цена одного из
 *   вариантов `ProductGroup`;
 * - хвост о доставке - из `shopFacts.ts`, без цены и срока: цены доставки нет
 *   вовсе, а срок отсчитывается от закрытия сбора и в одну фразу не влезает.
 *
 * Товар целиком вне сбора (`inStock` ложно у всех вариантов) получает
 * оговорку «сейчас товара нет в сборе» - той же формулировкой, что строка под
 * кнопками, - чтобы процитированная фраза не читалась как «продаётся за N
 * сом прямо сейчас». Состояние самого сбора (открыт или нет) сюда не входит:
 * оно меняется без перегенерации страницы, а цена каталога от него не зависит.
 */
export function productSummary(
  product: IProduct,
  category: Pick<ICategory, 'name' | 'parentId'> | null = null
): string {
  const altNames = productAltNames(product)
  const head =
    altNames.length > 0
      ? `${productFullName(product)} (${altNames.join(' / ')})`
      : productFullName(product)
  const details = [productKind(product, category), singleVolume(product)].filter(
    (part): part is string => part !== null
  )
  const price = `${hasPriceRange(product.variants) ? 'от ' : ''}${formatPrice(product.priceCents)}`
  const availability = product.inStock ? '' : ' (сейчас товара нет в сборе)'
  const offer = `цена в ${SITE_NAME} - ${price}${availability}, доставка ${DELIVERY_ROUTE}.`

  // Без «что это» и объёма первое предложение было бы одним названием -
  // тогда название с ценой встают в одно предложение через двоеточие.
  return details.length > 0
    ? `${head} - ${details.join(', ')}. ${capitalize(offer)}`
    : `${head}: ${offer}`
}

/**
 * Подкатегория как ответ на «что это»: с маленькой буквы, кроме аббревиатур
 * («SPF», «BB крем») - у них вторая буква тоже заглавная. Раздел или
 * категория верхнего уровня (`parentId` пуст) - `null`.
 */
function productKind(
  product: IProduct,
  category: Pick<ICategory, 'name' | 'parentId'> | null
): string | null {
  if (category === null || category.parentId === null) {
    return null
  }

  const kind = category.name.trim()

  if (kind === '' || containsWords(productFullName(product), kind)) {
    return null
  }

  const second = kind.charAt(1)

  return second !== '' && second === second.toLowerCase() && second !== second.toUpperCase()
    ? `${kind.charAt(0).toLowerCase()}${kind.slice(1)}`
    : kind
}

/** Объём, если он у товара один; у товара в нескольких объёмах - `null`. */
function singleVolume(product: IProduct): string | null {
  const volumes = variantVolumes(product.variants)

  if (volumes.length === 0) {
    return formatVolume(product.volumeMl)
  }

  return volumes.length === 1 ? formatVolume(volumes[0]) : null
}

/** Есть ли `words` в `text` целыми словами, без регистра и с «ё» как «е». */
function containsWords(text: string, words: string): boolean {
  const normalize = (value: string): string =>
    value
      .toLowerCase()
      .replace(/ё/gu, 'е')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()

  return ` ${normalize(text)} `.includes(` ${normalize(words)} `)
}

function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}
