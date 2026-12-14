import clsx from 'clsx'
import { type FC } from 'react'
import type { IBasicStyling, IProductDetailsProps } from '../../types'
import { AppLink } from '../../atoms/app-link'
import { Badge } from '../../atoms/badge'
import { Heading } from '../../atoms/heading'
import { Price } from '../../atoms/price'
import { RichText } from '../../atoms/rich-text'
import { Text } from '../../atoms/text'
import { CartActionRow } from '../../molecules/cart-action-row'
import { ProductGallery } from '../../molecules/product-gallery'
import { VariantSelector } from '../../molecules/variant-selector'
import { productAltNamesLine } from '../../utils/altNames'
import { formatVariant, imagesForVariant, shadeKey } from '../../utils/variants'
import { productImageAlt } from '../../utils/imageAlt'
import * as styles from './ProductDetails.css'

/**
 * Страница товара: галерея слева, описание справа.
 *
 * Кнопка «в корзину» приходит слотом `action`, «в избранное» —
 * `secondaryAction`, количество перед ними — `quantity`: все три завязаны на
 * активный цикл, авторизацию и состав корзины, а это состояние
 * `apps/website`, не виджета. Стоят действия в одной строке, и второе —
 * круглой иконкой: два подписанных действия делили строку пополам и читались
 * равными, хотя равными не являются.
 *
 * `isInCart` переключает строку действий (`CartActionRow`): позиция в корзине -
 * кнопка уезжает в круг, слева выезжает количество.
 *
 * Товар, продающийся в нескольких объёмах, показывает переключатель, и цена с
 * наличием читаются уже с выбранного объёма, а не с товара: у товара
 * `priceCents` — это минимум («от»), а `inStock` — «хоть один объём есть», и
 * оба обещали бы не то, что покупатель сейчас положит в корзину. Строка с
 * ценой и меткой наличия — единственное место, где они названы: на самих
 * кнопках объёма их нет, и меняются они в ответ на выбор.
 * Под кнопками - слот `purchaseFacts` для блока «коротко о покупке», над
 * описанием - строка `summary` с предложением-фактом о товаре.
 * Описание выводится с `white-space: pre-line`: в импорте из xlsx переносы
 * строк осмысленные, и схлопывать их нельзя.
 */
export const ProductDetails: FC<IProductDetailsProps & IBasicStyling> = ({
  product,
  categoryName,
  categoryHref,
  brandHref,
  selectedVariantId,
  onSelectVariant,
  quantity,
  isInCart = false,
  action,
  secondaryAction,
  note,
  purchaseFacts,
  summary,
  className,
}) => {
  /*
    Выбранный объём — источник цены и наличия. Товар с одним вариантом
    проходит через ту же ветку: у него выбирать нечего, но вариант есть
    всегда, и отдельного пути для «товара без объёмов» в коде не заводится.
  */
  const selected =
    product.variants.find(variant => variant.id === selectedVariantId) ??
    product.variants[0] ??
    null
  const hasChoice = product.variants.length > 1
  const priceCents = selected?.priceCents ?? product.priceCents
  const inStock = selected?.inStock ?? product.inStock
  // Метка варианта стоит рядом с маркой только тогда, когда он один: иначе
  // вариант выбирают, и говорить о нём в справочной строке значит называть неверный.
  const volume = hasChoice
    ? null
    : formatVariant(selected?.volumeMl ?? product.volumeMl, selected?.shade ?? null)
  /*
    Галерея следует за выбранным вариантом: фото этого тона и объёма первыми,
    фото чужих тонов скрыты (см. `imagesForVariant`). Ключ — пара «объём +
    тон», то есть то, от чего зависит набор фото: фото бывают привязаны и к
    объёму, поэтому смена объёма тоже открывает галерею с начала.
  */
  const altNamesLine = productAltNamesLine(product)
  /*
    Подпись каждого фото — марка и название, с тоном или объёмом, если фото
    привязано к одному варианту (`productImageAlt`, SEO_PLAN.md 8.4): поиск по
    фото знает о товаре ровно то, что написано рядом со снимком.
  */
  const images = imagesForVariant(product.images, selected).map(image => ({
    ...image,
    alt: productImageAlt(product, image),
  }))
  const galleryKey = `${selected?.volumeMl ?? ''}|${shadeKey(selected?.shade) ?? ''}`

  return (
    <div className={clsx(styles.container, className)}>
      <ProductGallery key={galleryKey} images={images} productName={product.name} />

      <div className={styles.info}>
        {(product.brand !== null ||
          (categoryName !== undefined && categoryName !== null) ||
          volume !== null) && (
          <span className={styles.tags}>
            {/*
              Тон марки, а не нейтральный: справочные метки — единственный
              цветной акцент над заголовком, и в сером они читались как
              служебная подпись, а не как часть карточки товара.
            */}
            {/*
              С адресом страницы бренда метка - ссылка: «все товары B:Lab» ищут
              именно с карточки, а странице бренда эта ссылка даёт вес
              (SEO_PLAN.md, 3.2). Подпись ссылки - имя бренда, как и было.
            */}
            {product.brand !== null &&
              (brandHref === undefined ? (
                <Badge tone="brand">{product.brand}</Badge>
              ) : (
                <AppLink href={brandHref} className={styles.tagLink}>
                  <Badge tone="brand">{product.brand}</Badge>
                </AppLink>
              ))}
            {/*
              Метка категории - так же ссылкой на её страницу (SEO_PLAN.md, 3.4):
              крошки над карточкой ведут туда же, но метка стоит у названия, где
              её и ищут глазами.
            */}
            {categoryName !== undefined &&
              categoryName !== null &&
              (categoryHref === undefined ? (
                <Badge tone="brand">{categoryName}</Badge>
              ) : (
                <AppLink href={categoryHref} className={styles.tagLink}>
                  <Badge tone="brand">{categoryName}</Badge>
                </AppLink>
              ))}
            {/* Вариант — такая же справочная метка, как марка и категория, и стоит с ними. */}
            {volume !== null && <Badge tone="brand">{volume}</Badge>}
          </span>
        )}

        <Heading level={1} size="lg">
          {product.name}
        </Heading>

        {/*
          Русские написания бренда и товара («Б Лаб / тонер 9:1») — видимой
          строкой, а не в мета-тегах: так их ищут, и поисковик верит только
          тому, что стоит на странице. Нет написаний — нет и строки.
        */}
        {altNamesLine !== null && (
          <Text className={styles.altNames} tone="secondary" size="sm">
            {altNamesLine}
          </Text>
        )}

        <div className={styles.priceRow}>
          <Price priceCents={priceCents} size="lg" />

          {inStock ? (
            <Badge tone="success" withDot={true}>
              В наличии
            </Badge>
          ) : (
            <Badge tone="neutral" withDot={true}>
              Нет в наличии
            </Badge>
          )}
        </div>

        {hasChoice && onSelectVariant !== undefined && (
          <VariantSelector
            className={styles.variants}
            variants={product.variants}
            selectedId={selected?.id ?? null}
            onSelect={onSelectVariant}
            shadeLabel={product.shadeLabel}
          />
        )}

        {/*
          С оформлением — если описание писали в редакторе; иначе простой
          текст с переносами, как было до него (импорт, старые товары).
        */}
        {product.descriptionHtml !== null ? (
          <RichText className={styles.descriptionRich} html={product.descriptionHtml} />
        ) : (
          product.description !== null &&
          product.description !== '' && (
            <Text className={styles.description} tone="secondary">
              {product.description}
            </Text>
          )
        )}

        {/*
          Предложение-факт (`summary`) - под описанием, самым мелким кеглем и
          приглушённым цветом: глазу это повтор названия и цены, стоящих выше,
          а поисковику и ИИ-ответу - одна фраза, которую можно процитировать
          целиком. Скрывать его нельзя: текст, который не видит посетитель,
          поисковик считает уловкой.
        */}
        {summary !== undefined && summary !== '' && (
          <Text tone="muted" size="xs">
            {summary}
          </Text>
        )}

        {(quantity !== undefined || action !== undefined || secondaryAction !== undefined) && (
          <CartActionRow
            className={styles.action}
            quantity={quantity}
            isInCart={isInCart}
            action={action}
            secondaryAction={secondaryAction}
          />
        )}

        {/*
          Объяснение под кнопками, а не вместо них: погашенная «в корзину»
          говорит, что нельзя, и ничего — почему.
        */}
        {note !== undefined && <div className={styles.note}>{note}</div>}

        {/*
          «Коротко о покупке» - под кнопками, а не сразу под ценой. Между ценой
          и кнопками уже стоят выбор объёма и описание товара, и ещё четыре
          строки там отодвинули бы «в корзину» за первый экран телефона. Здесь
          блок отвечает на вопрос «а как это купить» тому, кто дочитал до
          кнопки, и никого от неё не отгораживает.
        */}
        {purchaseFacts !== undefined && <div className={styles.purchaseFacts}>{purchaseFacts}</div>}
      </div>
    </div>
  )
}
