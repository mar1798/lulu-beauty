import { describe, expect, it, vi } from 'vitest'
import type { IProduct } from 'widgets/types'
import { articleLd, breadcrumbsLd, productLd, storeLd, variantUrl } from './jsonLd'
import { DELIVERY_PAGE, infoBreadcrumbs } from './infoPages'
import { INSTAGRAM_URL } from './contacts'

/* Баррели `widgets/*` тянут стили vanilla-extract — подмена та же, что в `seo.test.ts`. */
vi.mock('widgets/atoms', () => ({
  formatPrice: (priceCents: number): string => `${priceCents / 100} сом`,
}))

vi.mock('widgets/utils', async () => ({
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/variants')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/volume')),
  ...(await vi.importActual<object>('../../../../packages/widgets/src/utils/gtin')),
}))

const product = (overrides: Partial<IProduct> = {}): IProduct => ({
  id: 'p-1',
  name: 'B:Lab 9:1 Perfect Balance Toner',
  slug: 'b-lab-toner',
  description: null,
  descriptionHtml: null,
  brand: 'B:Lab',
  brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'] },
  altNames: ['тонер 9:1'],
  searchName: null,
  priceCents: 224_000,
  volumeMl: 150,
  categoryId: null,
  inStock: true,
  isFeatured: false,
  shadeLabel: 'TONE',
  images: [],
  variants: [{ id: 'v-1', volumeMl: 150, priceCents: 224_000, inStock: true }],
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

describe('productLd и русские написания', () => {
  it('у товара - его «как ещё называют», у бренда - написания бренда', () => {
    const node = productLd(product(), null)

    expect(node.alternateName).toEqual(['тонер 9:1'])
    expect(node.brand).toEqual({
      '@type': 'Brand',
      name: 'B:Lab',
      alternateName: ['Б Лаб', 'Би Лаб'],
    })
    // Только `alternateName`: никаких `keywords`.
    expect(node).not.toHaveProperty('keywords')
  })

  it('без написаний `alternateName` не пишется вовсе', () => {
    const node = productLd(
      product({ altNames: [], brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: [] } }),
      null
    )

    expect(node).not.toHaveProperty('alternateName')
    expect(node.brand).toEqual({ '@type': 'Brand', name: 'B:Lab' })
  })

  it('товар без справочника берёт имя бренда строкой', () => {
    const node = productLd(product({ brandInfo: null, altNames: undefined }), null)

    expect(node.brand).toEqual({ '@type': 'Brand', name: 'B:Lab' })
    expect(node).not.toHaveProperty('alternateName')
  })
})

const STORE = { '@id': 'http://localhost:3000/#store' }

describe('productLd и варианты', () => {
  it('товар в одном варианте - Product с Offer, штрихкод на Product под своей длиной', () => {
    const node = productLd(
      product({
        variants: [
          { id: 'v-1', volumeMl: 150, priceCents: 224_000, inStock: false, gtin: '8809598454385' },
        ],
        inStock: false,
      }),
      null
    )

    expect(node['@type']).toBe('Product')
    expect(node.gtin13).toBe('8809598454385')
    expect(node.size).toBe('150 мл')
    expect(node.offers).toMatchObject({
      '@type': 'Offer',
      price: '2240',
      priceCurrency: 'KGS',
      availability: 'https://schema.org/PreOrder',
      seller: STORE,
    })
  })

  it('пустой штрихкод не пишется вовсе', () => {
    const node = productLd(product(), null)

    expect(Object.keys(node).filter(key => key.startsWith('gtin'))).toEqual([])
  })

  it('товар в нескольких объёмах - ProductGroup, у каждого варианта своя цена и штрихкод', () => {
    const node = productLd(
      product({
        id: 'p-9',
        volumeMl: null,
        priceCents: 150_000,
        images: [
          { id: 'i-1', url: 'https://x/files/all.webp', alt: null, sortOrder: 0, isPrimary: true },
          {
            id: 'i-2',
            url: 'https://x/files/50.webp',
            alt: null,
            sortOrder: 1,
            isPrimary: false,
            volumesMl: [50],
          },
        ],
        variants: [
          { id: 'v-30', volumeMl: 30, priceCents: 150_000, inStock: true, gtin: '036000291452' },
          { id: 'v-50', volumeMl: 50, priceCents: 220_000, inStock: false, gtin: null },
        ],
      }),
      'Уход за лицом > Тонеры'
    )

    expect(node['@type']).toBe('ProductGroup')
    expect(node.productGroupID).toBe('p-9')
    expect(node.variesBy).toEqual(['https://schema.org/size'])
    expect(node.url).toBe('http://localhost:3000/catalog/b-lab-toner')
    expect(node).not.toHaveProperty('offers')
    expect(node.category).toBe('Уход за лицом > Тонеры')
    expect(node.hasVariant).toEqual([
      {
        '@type': 'Product',
        name: 'B:Lab 9:1 Perfect Balance Toner, 30 мл',
        sku: 'v-30',
        gtin12: '036000291452',
        image: 'https://x/files/all.webp',
        size: '30 мл',
        offers: {
          '@type': 'Offer',
          url: variantUrl('b-lab-toner', 'v-30'),
          priceCurrency: 'KGS',
          price: '1500',
          availability: 'https://schema.org/InStock',
          areaServed: { '@type': 'Country', name: 'Kyrgyzstan' },
          seller: STORE,
        },
      },
      expect.objectContaining({
        name: 'B:Lab 9:1 Perfect Balance Toner, 50 мл',
        sku: 'v-50',
        // Фото, привязанное к 50 мл, - первое у этого варианта.
        image: 'https://x/files/50.webp',
        offers: expect.objectContaining({
          price: '2200',
          availability: 'https://schema.org/PreOrder',
        }) as unknown,
      }),
    ])
  })

  it('тона - это color и variesBy color, даже при одной цене', () => {
    const node = productLd(
      product({
        volumeMl: null,
        variants: [
          { id: 'a', volumeMl: null, shade: '01 Nude', priceCents: 70_000, inStock: true },
          { id: 'b', volumeMl: null, shade: '05 Rose', priceCents: 70_000, inStock: true },
        ],
      }),
      null
    )

    expect(node['@type']).toBe('ProductGroup')
    expect(node.variesBy).toEqual(['https://schema.org/color'])
    expect(node.hasVariant).toEqual([
      expect.objectContaining({
        color: '01 Nude',
        name: 'B:Lab 9:1 Perfect Balance Toner, 01 Nude',
      }),
      expect.objectContaining({ color: '05 Rose' }),
    ])
  })

  it('аромат - не цвет: без color и без variesBy', () => {
    const node = productLd(
      product({
        volumeMl: null,
        shadeLabel: 'SCENT',
        variants: [
          { id: 'a', volumeMl: null, shade: 'Rose', priceCents: 70_000, inStock: true },
          { id: 'b', volumeMl: null, shade: 'Musk', priceCents: 70_000, inStock: true },
        ],
      }),
      null
    )

    expect(node).not.toHaveProperty('variesBy')
    expect(node.hasVariant).toEqual([
      expect.not.objectContaining({ color: 'Rose' }) as unknown,
      expect.not.objectContaining({ color: 'Musk' }) as unknown,
    ])
  })

  it('адрес варианта - страница товара с параметром', () => {
    expect(variantUrl('krem', 'v 1')).toBe('http://localhost:3000/catalog/krem?variant=v%201')
  })
})

describe('справочные страницы и магазин', () => {
  it('BreadcrumbList справочной страницы - «Главная» и она сама, адреса абсолютные', () => {
    const node = breadcrumbsLd(infoBreadcrumbs(DELIVERY_PAGE))
    const items = node.itemListElement as { position: number; name: string; item: string }[]

    expect(node['@type']).toBe('BreadcrumbList')
    expect(items.map(item => [item.position, item.name])).toEqual([
      [1, 'Главная'],
      [2, 'Доставка и оплата'],
    ])
    expect(items[1].item).toMatch(/^https?:\/\/.+\/delivery$/)
  })

  it('sameAs магазина - Instagram, а бот только с заданным именем', () => {
    // В тестах имя бота не задано: ссылки в никуда в разметке быть не должно.
    const sameAs = storeLd().sameAs as string[]

    expect(sameAs).toContain(INSTAGRAM_URL)
    expect(sameAs.every(link => !link.endsWith('t.me/'))).toBe(true)
  })
})

describe('политика возврата и доставка (8.6)', () => {
  const policy = storeLd().hasMerchantReturnPolicy as Record<string, unknown>

  it('одна политика на магазине: KG и KZ, окно 3 дня, ссылка на раздел «Возврат»', () => {
    expect(policy).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: ['KG', 'KZ'],
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 3,
      merchantReturnLink: expect.stringMatching(/^https?:\/\/.+\/delivery#returns$/),
    })
  })

  it('не обещает того, чего владелец не говорил: сборы, вид возмещения, способ, состояние, страну возврата', () => {
    for (const key of [
      'returnFees',
      'itemDefectReturnFees',
      'customerRemorseReturnFees',
      'refundType',
      'returnMethod',
      'itemCondition',
      'returnPolicyCountry',
    ]) {
      expect(policy).not.toHaveProperty(key)
    }
  })

  it('в Offer нет ни доставки (цены нет), ни копии политики', () => {
    const single = productLd(product(), null).offers as Record<string, unknown>
    const group = productLd(
      product({
        variants: [
          { id: 'v-1', volumeMl: 50, priceCents: 100_000, inStock: true },
          { id: 'v-2', volumeMl: 100, priceCents: 180_000, inStock: false },
        ],
      }),
      null
    )
    const variantOffers = (group.hasVariant as { offers: Record<string, unknown> }[]).map(
      variant => variant.offers
    )

    for (const offer of [single, ...variantOffers]) {
      expect(offer).not.toHaveProperty('shippingDetails')
      expect(offer).not.toHaveProperty('hasMerchantReturnPolicy')
      expect(offer.seller).toEqual({ '@id': storeLd()['@id'] })
    }
    expect(JSON.stringify([storeLd(), single, group])).not.toMatch(/shipping/iu)
  })
})

describe('статья (фаза 7)', () => {
  const article = {
    slug: 'spf',
    title: 'Заголовок',
    lead: 'Вводка.',
    publishedAt: '2026-12-09T06:00:00Z',
    updatedAt: '2026-12-10T06:00:00Z',
  }

  it('автор и издатель - узел магазина по его @id, даты из базы', () => {
    const node = articleLd(article, null)
    const store = storeLd()

    expect(node['@type']).toBe('Article')
    expect(node.headline).toBe('Заголовок')
    expect(node.description).toBe('Вводка.')
    expect(node.datePublished).toBe(article.publishedAt)
    expect(node.dateModified).toBe(article.updatedAt)
    expect((node.author as { '@id': string })['@id']).toBe(store['@id'])
    expect((node.publisher as { '@id': string })['@id']).toBe(store['@id'])
    expect(node.mainEntityOfPage).toEqual({ '@type': 'WebPage', '@id': node.url })
    expect(String(node.url)).toMatch(/\/guides\/spf$/)
  })

  it('картинка - только когда она есть, своей у статьи нет', () => {
    expect(articleLd(article, null)).not.toHaveProperty('image')
    expect(articleLd(article, 'https://sululu.store/files/a.webp').image).toEqual([
      'https://sululu.store/files/a.webp',
    ])
  })
})
