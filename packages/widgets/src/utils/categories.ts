import type { ICategory, ISelectOption } from '../types'

/**
 * Категория и её место в дереве: раздел или подкатегория под ним. Тип категории
 * сохраняется: админка кладёт в дерево категории с текстами страниц.
 */
export interface ICategoryTreeEntry<T extends ICategory = ICategory> {
  category: T
  isNested: boolean
}

/**
 * Категории в порядке дерева: раздел, сразу за ним его подкатегории, затем
 * следующий раздел.
 *
 * Внутри уровня порядок тот, в котором список пришёл (`sortOrder` с бэкенда), —
 * здесь он не пересчитывается. Подкатегория, чей раздел в списке не нашёлся,
 * встаёт на верхний уровень: потерять её из фильтра хуже, чем показать без отступа.
 * Так же встаёт и категория второго уровня (подкатегория подкатегории): бэкенд её
 * не допускает, но если она всё же окажется в базе, раскрыть её некому — а без
 * строки в списке её не исправить и из админки.
 */
export const categoryTree = <T extends ICategory>(categories: T[]): ICategoryTreeEntry<T>[] => {
  const byId = new Map(categories.map(category => [category.id, category]))
  const isTopLevel = (category: ICategory): boolean => {
    const parent = category.parentId === null ? undefined : byId.get(category.parentId)

    return parent === undefined || parent.parentId !== null
  }

  return categories
    .filter(isTopLevel)
    .flatMap(section => [
      { category: section, isNested: false },
      ...categories
        .filter(category => category.parentId === section.id)
        .map(category => ({ category, isNested: true })),
    ])
}

/**
 * Строки выпадающего списка категорий — деревом, с отступом у подкатегорий.
 *
 * Разделами помечаются все строки верхнего уровня, а не только те, у которых
 * есть подкатегории: иначе раздел без детей стоял бы обычной строкой между
 * заголовками и читался бы как подкатегория предыдущего. В плоском списке
 * (подкатегорий нет вовсе) заголовков нет — группировать там нечего.
 *
 * `valueOf` — потому что фильтры каталога адресуют категорию слагом
 * (`GET /products?category=`), а форма товара — id.
 */
export const categoryOptions = (
  categories: ICategory[],
  valueOf: (category: ICategory) => string
): ISelectOption[] => {
  const tree = categoryTree(categories)
  const hasNesting = tree.some(({ isNested }) => isNested)

  return tree.map(({ category, isNested }) => ({
    value: valueOf(category),
    label: category.name,
    isNested,
    isSection: hasNesting && !isNested,
  }))
}

/** Разделы — категории верхнего уровня. */
export const topLevelCategories = (categories: ICategory[]): ICategory[] =>
  categories.filter(category => category.parentId === null)
