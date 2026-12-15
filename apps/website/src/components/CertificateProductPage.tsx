import React, { useState } from 'react'
import { useRouter } from 'next/router'
import type { IProduct } from 'widgets/types'
import { Text } from 'widgets/atoms'
import { Breadcrumbs } from 'widgets/molecules'
import { CertificateDetails } from 'widgets/organisms'
import { ProductTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { CartQuantityStepper } from '@/components/CartQuantityStepper'
import { CertificateAddToCart } from '@/components/CertificateAddToCart'
import { CertificateClosedNote } from '@/components/CertificateClosedNote'
import { JsonLd } from '@/components/JsonLd'
import { PageMeta } from '@/components/PageMeta'
import { useCart } from '@/contexts/CartContext'
import {
  CERTIFICATE_HOW_IT_WORKS,
  certificateBreadcrumbs,
  certificateDescription,
  certificateFromProduct,
  certificateTitle,
  effectiveFaceValueId,
} from '@/utils/certificatePages'
import { breadcrumbsLd, certificateLd } from '@/utils/jsonLd'
import { productPath } from '@/utils/productPages'

/**
 * Страница дизайна подарочного сертификата (`/catalog/{slug}` при
 * `kind === 'GIFT_CERTIFICATE'`): фото, описание, номиналы, «В корзину» и
 * пояснение, как это работает.
 *
 * Отдельный компонент, а не ветка внутри страницы товара: у него свой набор
 * состояний (номинал вместо объёма) и нет ничего из товарного - ни «в
 * избранное» (сертификат туда не сохраняется, API ответил бы 409), ни метки
 * бренда и категории, ни «Коротко о покупке», ни полок «Похожие товары».
 * Выбранный номинал, как и на странице товара, пишется в адрес как
 * `?variant=`; канонический адрес страницы от этого не меняется.
 */
export const CertificateProductPage: React.FC<{ product: IProduct }> = ({ product }) => {
  const certificate = certificateFromProduct(product)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const router = useRouter()
  const queryId = typeof router.query.variant === 'string' ? router.query.variant : null
  /*
    В состоянии - только явный выбор человека: выбранный вычисляется из него и
    дизайна, поэтому чужой id после клиентской навигации просто не находится, а
    кончившийся после перечитывания номинал уступает первому в наличии.
  */
  const selectedId = effectiveFaceValueId(certificate.faceValues, chosenId, queryId)
  const breadcrumbs = certificateBreadcrumbs(product)
  const { cart } = useCart()
  // Как на странице товара: от этого зависит вся строка - круг вместо кнопки и количество рядом.
  const isInCart =
    selectedId !== null && cart?.items.some(item => item.variantId === selectedId) === true

  /*
    Выбор номинала попадает и в адрес - `replace`, без новой записи в истории и
    без перезапроса данных (`shallow`), как на странице товара.
  */
  const selectFaceValue = (id: string): void => {
    setChosenId(id)
    void router.replace(
      { pathname: router.pathname, query: { ...router.query, variant: id } },
      undefined,
      { shallow: true, scroll: false }
    )
  }

  return (
    <SiteLayout>
      <PageMeta
        title={certificateTitle(product)}
        description={certificateDescription(product)}
        path={productPath(product.slug)}
        image={
          certificate.images.length === 0
            ? undefined
            : {
                url: (certificate.images.find(image => image.isPrimary) ?? certificate.images[0])
                  ?.url as string,
                alt: product.name,
              }
        }
      />

      <JsonLd data={certificateLd(product)} />
      <JsonLd data={breadcrumbsLd(breadcrumbs)} />

      <ProductTemplate
        breadcrumbs={
          <Breadcrumbs
            items={breadcrumbs.slice(0, -1).map(item => ({
              label: item.name,
              link: { href: item.path },
            }))}
            current={product.name}
          />
        }
      >
        <CertificateClosedNote />

        <CertificateDetails
          certificate={certificate}
          selectedId={selectedId}
          onSelect={selectFaceValue}
          isInCart={isInCart}
          quantity={<CartQuantityStepper variantId={selectedId} productName={product.name} />}
          action={<CertificateAddToCart variantId={selectedId} certificateName={product.name} />}
          note={<Text tone="secondary">{CERTIFICATE_HOW_IT_WORKS}</Text>}
        />
      </ProductTemplate>
    </SiteLayout>
  )
}
