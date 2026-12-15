import type { IProduct } from '../types'

/**
 * Русские написания товара: сначала бренда («Б Лаб», «Би Лаб»), потом самого
 * товара («тонер 9:1»).
 *
 * Одно написание — один раз: совпадение ищется без регистра. Пустой список —
 * написаний нет. Покупатель видит их в скобках во фразе под описанием товара
 * (`productSummary` на сайте), и из этих же двух списков страница собирает
 * `alternateName` разметки, поэтому видимое и размеченное не расходятся
 * (SEO_PLAN.md, 8.2).
 */
export const productAltNames = (product: Pick<IProduct, 'brandInfo' | 'altNames'>): string[] => {
  const seen = new Set<string>()

  return [...(product.brandInfo?.altNames ?? []), ...(product.altNames ?? [])].filter(name => {
    const key = name.trim().toLowerCase()

    if (key === '' || seen.has(key)) {
      return false
    }

    seen.add(key)

    return true
  })
}
