import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { ProductDetails, ProductDetailsSkeleton } from '.'
import { formatPrice } from '../../atoms/price'
import { feedProductDetails, feedProductWithVariants } from '../../stories/feed'
import { renderWidget } from '../../testing/render'

/**
 * Базовый smoke-тест: компонент рендерится с той же фикстурой, что и стори.
 * Осмысленные проверки (поведение, форматирование, доступность) дописываются
 * сюда же — чисто презентационным компонентам хватает этого теста и Storybook.
 */
describe('ProductDetails', () => {
  it('рендерится с фикстурой из feed', () => {
    const { container } = renderWidget(<ProductDetails {...feedProductDetails()} />)

    expect(container.firstElementChild).not.toBeNull()
  })

  it('под заголовком видна строка русских написаний бренда и товара', () => {
    const props = feedProductDetails()
    const product = {
      ...props.product,
      brandInfo: { name: 'B:Lab', slug: 'b-lab', altNames: ['Б Лаб', 'Би Лаб'] },
      altNames: ['тонер 9:1'],
    }

    renderWidget(<ProductDetails {...props} product={product} />)

    const line = screen.getByText('Б Лаб / Би Лаб / тонер 9:1')
    expect(line).toBeVisible()
    // Сразу после заголовка, а не где-то внизу карточки.
    expect(screen.getByRole('heading', { level: 1 }).nextElementSibling).toBe(line)
  })

  it('метка бренда ведёт на страницу бренда, когда адрес передан', () => {
    const props = feedProductDetails()
    const product = { ...props.product, brand: 'B:Lab' }

    const { unmount } = renderWidget(<ProductDetails {...props} product={product} />)
    expect(screen.queryByRole('link', { name: 'B:Lab' })).toBeNull()
    unmount()

    renderWidget(<ProductDetails {...props} product={product} brandHref="/brands/b-lab" />)
    expect(screen.getByRole('link', { name: 'B:Lab' }).getAttribute('href')).toBe('/brands/b-lab')
  })

  it('метка категории ведёт на страницу категории, когда адрес передан', () => {
    const props = feedProductDetails()

    const { unmount } = renderWidget(<ProductDetails {...props} categoryName="Тонер" />)
    expect(screen.queryByRole('link', { name: 'Тонер' })).toBeNull()
    unmount()

    renderWidget(
      <ProductDetails {...props} categoryName="Тонер" categoryHref="/catalog/category/toner" />
    )
    expect(screen.getByRole('link', { name: 'Тонер' }).getAttribute('href')).toBe(
      '/catalog/category/toner'
    )
  })

  it('без написаний строки под заголовком нет', () => {
    const props = feedProductDetails()
    const product = { ...props.product, brandInfo: null, altNames: [] }

    renderWidget(<ProductDetails {...props} product={product} />)

    expect(screen.getByRole('heading', { level: 1 }).nextElementSibling?.textContent).not.toMatch(
      / \/ /
    )
  })

  it('предложение-факт видно текстом и стоит перед описанием', () => {
    const props = feedProductDetails()
    const summary = 'Марка Товар - тонер, 150 мл. Цена в Sululu - 2 240 сом.'

    renderWidget(<ProductDetails {...props} summary={summary} />)

    const line = screen.getByText(summary)
    expect(line).toBeVisible()
    const description = screen.getByText(props.product.description ?? '')
    expect(
      line.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('без предложения-факта строки нет', () => {
    const props = feedProductDetails()

    renderWidget(<ProductDetails {...props} summary={undefined} />)

    expect(screen.queryByText(/Цена в Sululu/u)).toBeNull()
  })

  it('каркас помечен как загружающийся', () => {
    const { container } = renderWidget(<ProductDetailsSkeleton />)

    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true')
  })
})

/**
 * Цена набирается неразрывными пробелами (`Intl`), а в подписи объёма стоит та
 * же строка — сравнение по регулярке с любым пробелом надёжнее точного текста.
 */
const priceText = (priceCents: number): RegExp =>
  new RegExp(formatPrice(priceCents).replace(/\s/gu, '\\s').replace(/,/gu, ','))

describe('ProductDetails и несколько объёмов', () => {
  it('цену и наличие берёт с выбранного объёма, а не с товара', () => {
    const product = feedProductWithVariants({
      // Круглые числа: цена из фикстуры случайная и с копейками, а тест про
      // то, какая из двух показана, а не про форматирование.
      variants: [
        { id: 'small', volumeMl: 30, priceCents: 100_000, inStock: true },
        { id: 'large', volumeMl: 50, priceCents: 180_000, inStock: false },
      ],
    })
    const [small, large] = product.variants

    const { rerender } = renderWidget(
      <ProductDetails product={product} selectedVariantId={small.id} onSelectVariant={vi.fn()} />
    )

    // Несколько совпадений: та же цена подписана и на кнопке объёма.
    expect(screen.getAllByText(priceText(small.priceCents)).length).toBeGreaterThan(0)
    expect(screen.getByText('В наличии')).toBeInTheDocument()

    // В фикстуре большой объём кончился — переключение должно это показать,
    // хотя сам товар по-прежнему «в наличии».
    rerender(
      <ProductDetails product={product} selectedVariantId={large.id} onSelectVariant={vi.fn()} />
    )

    expect(screen.getByText('Нет в наличии')).toBeInTheDocument()
  })

  it('сообщает выбранный объём наверх', () => {
    const product = feedProductWithVariants()
    const onSelectVariant = vi.fn()

    renderWidget(
      <ProductDetails
        product={product}
        selectedVariantId={product.variants[0].id}
        onSelectVariant={onSelectVariant}
      />
    )
    fireEvent.click(screen.getByRole('radio', { name: /30 мл/ }))

    expect(onSelectVariant).toHaveBeenCalledWith(product.variants[0].id)
  })

  it('у товара с одним объёмом переключателя нет - выбирать нечего', () => {
    renderWidget(<ProductDetails {...feedProductDetails()} onSelectVariant={vi.fn()} />)

    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('оба действия стоят в строке - второе не подменяет первое', () => {
    renderWidget(
      <ProductDetails
        {...feedProductDetails()}
        action={<button type="button">В корзину</button>}
        secondaryAction={<button type="button">Добавить в избранное</button>}
      />
    )

    expect(screen.getByRole('button', { name: 'В корзину' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Добавить в избранное' })).toBeInTheDocument()
  })

  it('количество показывается только у позиции, которая уже в корзине', () => {
    const details = {
      ...feedProductDetails(),
      quantity: <button type="button">Количество</button>,
      action: <button type="button">В корзину</button>,
    }

    const { rerender } = renderWidget(<ProductDetails {...details} />)

    expect(screen.queryByRole('button', { name: 'Количество' })).not.toBeInTheDocument()

    rerender(<ProductDetails {...details} isInCart={true} />)

    expect(screen.getByRole('button', { name: 'Количество' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'В корзину' })).toBeInTheDocument()
  })

  it('показывает объяснение под кнопками, не вместо них', () => {
    // Погашенная «в корзину» говорит, что нельзя, и ничего — почему.
    renderWidget(
      <ProductDetails
        {...feedProductDetails()}
        action={<button type="button">В корзину</button>}
        note="Сейчас товара нет в сборе"
      />
    )

    expect(screen.getByRole('button', { name: 'В корзину' })).toBeInTheDocument()
    expect(screen.getByText('Сейчас товара нет в сборе')).toBeInTheDocument()
  })

  it('«коротко о покупке» стоит после кнопок, а не между ценой и ними', () => {
    renderWidget(
      <ProductDetails
        {...feedProductDetails()}
        action={<button type="button">В корзину</button>}
        purchaseFacts={<section aria-label="Коротко о покупке">Доставка</section>}
      />
    )

    const button = screen.getByRole('button', { name: 'В корзину' })
    const facts = screen.getByRole('region', { name: 'Коротко о покупке' })

    expect(button.compareDocumentPosition(facts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
