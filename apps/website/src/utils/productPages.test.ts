import { describe, expect, it } from 'vitest'
import type { ICategory, IProduct, IProductImage } from 'widgets/types'
import {
  pickRelatedProducts,
  productBreadcrumbs,
  productPath,
  PRODUCT_SHELF_SIZE,
  shelfOrder,
  shelfProduct,
} from './productPages'

const category = (
  id: string,
  name: string,
  slug: string,
  parentId: string | null = null
): ICategory => ({ id, name, slug, sortOrder: 0, parentId })

const FACE = category('face', 'Уход за лицом', 'uhod-za-kozhey')
const TONER = category('toner', 'Тонер', 'tonery', FACE.id)

const TONER_PRODUCT = { name: 'Anua Heartleaf 77 Soothing Toner', slug: 'anua-heartleaf-77' }

/** Кандидат полки: только то, что читает подбор. */
const item = (id: string, inStock = true): { id: string; inStock: boolean } => ({ id, inStock })

const ids = (products: readonly { id: string }[]): string[] => products.map(product => product.id)

describe('productBreadcrumbs', () => {
  it('ведёт через раздел и подкатегорию к товару', () => {
    expect(productBreadcrumbs(TONER_PRODUCT, TONER, FACE)).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Каталог', path: '/catalog' },
      { name: 'Уход за лицом', path: '/catalog/category/uhod-za-kozhey' },
      { name: 'Тонер', path: '/catalog/category/tonery' },
      { name: TONER_PRODUCT.name, path: '/catalog/anua-heartleaf-77' },
    ])
  })

  it('у товара из раздела без подкатегории одно звено категории', () => {
    expect(productBreadcrumbs(TONER_PRODUCT, FACE, null).map(crumb => crumb.name)).toEqual([
      'Главная',
      'Каталог',
      'Уход за лицом',
      TONER_PRODUCT.name,
    ])
  })

  it('товар без категории - сразу после каталога', () => {
    expect(productBreadcrumbs(TONER_PRODUCT, null, null)).toEqual([
      { name: 'Главная', path: '/' },
      { name: 'Каталог', path: '/catalog' },
      { name: TONER_PRODUCT.name, path: productPath(TONER_PRODUCT.slug) },
    ])
  })

  /* Бренд - не уровень иерархии сайта: его страница не лежит внутри категории. */
  it('бренда в цепочке нет', () => {
    const paths = productBreadcrumbs(TONER_PRODUCT, TONER, FACE).map(crumb => crumb.path)

    expect(paths.some(path => path.startsWith('/brands'))).toBe(false)
  })
})

describe('shelfOrder', () => {
  it('ставит товары в наличии первыми, сохраняя порядок каталога внутри групп', () => {
    const products = [item('a', false), item('b'), item('c', false), item('d')]

    expect(ids(shelfOrder(products))).toEqual(['b', 'd', 'a', 'c'])
  })

  it('не трогает исходный массив', () => {
    const products = [item('a', false), item('b')]

    shelfOrder(products)

    expect(ids(products)).toEqual(['a', 'b'])
  })
})

describe('pickRelatedProducts', () => {
  it('исключает сам товар с обеих полок', () => {
    const related = pickRelatedProducts(
      'self',
      [item('self'), item('b1')],
      [item('self'), item('c1')]
    )

    expect(ids(related.brand)).toEqual(['b1'])
    expect(ids(related.similar)).toEqual(['c1'])
  })

  it('«Похожие» пропускают товары, уже стоящие на полке бренда', () => {
    const related = pickRelatedProducts(
      'self',
      [item('shared'), item('b1')],
      [item('shared'), item('c1'), item('c2')]
    )

    expect(ids(related.brand)).toEqual(['shared', 'b1'])
    expect(ids(related.similar)).toEqual(['c1', 'c2'])
  })

  /*
    Товар бренда, не попавший на полку бренда из-за предела, на «Похожих»
    стоять может: дубля на странице нет.
  */
  it('товар бренда за пределом полки может попасть в «Похожие»', () => {
    const brand = ['b1', 'b2', 'b3', 'b4', 'b5'].map(id => item(id))
    const related = pickRelatedProducts('self', brand, [item('b5'), item('c1')])

    expect(ids(related.brand)).toEqual(['b1', 'b2', 'b3', 'b4'])
    expect(ids(related.similar)).toEqual(['b5', 'c1'])
  })

  it('держит предел полки', () => {
    const many = Array.from({ length: 12 }, (_, index) => item(`p${index}`))
    const related = pickRelatedProducts('self', many.slice(0, 6), many.slice(6))

    expect(related.brand).toHaveLength(PRODUCT_SHELF_SIZE)
    expect(related.similar).toHaveLength(PRODUCT_SHELF_SIZE)
  })

  it('отсекает повтор внутри одной выдачи', () => {
    const related = pickRelatedProducts('self', [item('b1'), item('b1'), item('b2')], [])

    expect(ids(related.brand)).toEqual(['b1', 'b2'])
  })

  it('сначала берёт товары в наличии', () => {
    const related = pickRelatedProducts(
      'self',
      [item('old', false), item('n1'), item('n2'), item('n3'), item('n4')],
      []
    )

    expect(ids(related.brand)).toEqual(['n1', 'n2', 'n3', 'n4'])
  })

  it('пустые выдачи - пустые полки', () => {
    expect(pickRelatedProducts('self', [], [])).toEqual({ brand: [], similar: [] })
    expect(pickRelatedProducts('self', [item('self')], [item('self')])).toEqual({
      brand: [],
      similar: [],
    })
  })
})

describe('shelfProduct', () => {
  const image = (id: string, isPrimary: boolean): IProductImage =>
    ({ id, url: `https://files.example/${id}.jpg`, isPrimary }) as IProductImage

  const product = (images: IProductImage[]): IProduct =>
    ({
      id: 'p',
      name: 'Тонер',
      slug: 'toner',
      description: 'Длинное описание',
      descriptionHtml: '<p>Длинное описание</p>',
      images,
    }) as unknown as IProduct

  it('убирает описания и оставляет одну фотографию карточки', () => {
    const shelf = shelfProduct(product([image('a', false), image('b', true)]))

    expect(shelf.description).toBeNull()
    expect(shelf.descriptionHtml).toBeNull()
    expect(shelf.images.map(item => item.id)).toEqual(['b'])
  })

  it('без помеченной берёт первую, без фото - пусто', () => {
    expect(shelfProduct(product([image('a', false), image('b', false)])).images).toHaveLength(1)
    expect(shelfProduct(product([])).images).toEqual([])
  })
})
