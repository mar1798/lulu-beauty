import React, { useState } from 'react'
import useSWR, { mutate as globalMutate } from 'swr'
import type { IAdminProductValues } from 'widgets/types'
import { Alert, Button, Skeleton } from 'widgets/atoms'
import { AdminProductForm } from 'widgets/organisms'
import { useToast } from 'widgets/contexts'
import { AdminShell } from '@/layouts/AdminShell'
import { messageForError } from '@/services/apiErrors'
import { createProduct, listAdminBrands, uploadProductImage } from '@/services/endpoints/admin'
import { listCategories } from '@/services/endpoints/catalog'
import { SHOWCASE_PATHS, productPath, refreshPublicPages } from '@/services/endpoints/revalidate'
import {
  adminBrandsKey,
  categoriesKey,
  isAdminBrandsKey,
  isAdminProductsKey,
} from '@/services/swrKeys'

/**
 * Создание товара.
 *
 * Никакого редиректа на карточку: страница — конвейер добавления, и после
 * успеха форма просто сбрасывается в чистое состояние (через `key`), чтобы
 * тут же можно было добавить следующий товар. Фото — необязательное поле
 * формы; выбранные (уже с привязками к тонам) грузятся следующими запросами
 * сразу после создания товара (id появляется только в ответе на первый).
 */
const AdminProductCreatePage: React.FC = () => {
  const { notify } = useToast()
  const [formVersion, setFormVersion] = useState(0)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: categories, isLoading } = useSWR(categoriesKey, () => listCategories())

  /*
    Бренды — подсказки для поля «Производитель». С удалёнными товарами: бренд,
    оставшийся только на снятом с продажи, всё равно уже заведён, и подсказать
    его написание нужно, иначе он вернётся в каталог вторым — в другом регистре.
  */
  const { data: brands } = useSWR(adminBrandsKey(true), () => listAdminBrands(true))

  const handleSubmit = async (values: IAdminProductValues): Promise<void> => {
    setIsSubmitting(true)
    setError(null)

    try {
      const product = await createProduct({
        name: values.name,
        slug: values.slug,
        descriptionHtml: values.descriptionHtml === '' ? null : values.descriptionHtml,
        brand: values.brand,
        searchName: values.searchName === '' ? null : values.searchName,
        altNames: values.altNames,
        variants: values.variants,
        priceCents: values.priceCents,
        volumeMl: values.volumeMl,
        categoryId: values.categoryId,
        inStock: values.inStock,
        isFeatured: values.isFeatured,
        shadeLabel: values.shadeLabel,
      })

      /*
        По одной и по порядку: первое загруженное становится главным, и
        параллельные запросы перемешали бы галерею. На первой неудаче
        остальные не грузятся — причина у них, скорее всего, та же.
      */
      for (const [index, image] of values.images.entries()) {
        try {
          await uploadProductImage(product.id, {
            file: image.file,
            alt: image.alt === '' ? undefined : image.alt,
            volumesMl: image.volumesMl,
            shades: image.shades,
            hidden: image.hidden,
          })
        } catch (cause: unknown) {
          /*
            Товар уже создан, а фотография — нет: причину нужно назвать прямо
            здесь («больше 15 МБ», «формат не тот»), иначе человек пойдёт
            перезагружать тот же файл на карточке и получит ровно то же.
          */
          notify({
            tone: 'info',
            title:
              index === 0
                ? 'Товар создан, но фото не загрузились'
                : `Товар создан, загружено фото: ${index} из ${values.images.length}`,
            /*
              Точка на стыке ставится здесь, а не в `apiErrors`: одни тексты
              оттуда — одна фраза и кончаются без точки, другие — абзац из
              двух предложений и точку несут свою. Склейка как есть дала бы
              то «фотографии Фото», то «товара.. Фото».
            */
            description: `${messageForError(cause, 'admin.product.images').replace(/\.$/, '')}. Остальные фото можно добавить на карточке товара.`,
          })
          break
        }
      }

      notify({ tone: 'success', title: 'Товар создан', description: values.name })
      /*
        После загрузки фотографий, а не сразу после создания: пересобирать
        каталог дважды незачем, а между двумя запросами товар стоял бы в витрине
        без снимка — и таким бы и застыл до следующей правки.
      */
      refreshPublicPages(...SHOWCASE_PATHS, productPath(product.slug))
      // Список товаров ещё не смонтирован — инвалидируем все его варианты фильтров разом.
      void globalMutate(isAdminProductsKey)
      // Вписанный бренд обязан оказаться в подсказках следующего товара.
      void globalMutate(isAdminBrandsKey)
      setFormVersion(current => current + 1)
    } catch (cause: unknown) {
      setError(messageForError(cause, 'admin.product.create'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AdminShell
      title="Новый товар"
      summary="После сохранения форма очищается - можно сразу добавить следующий товар"
      actions={
        <Button isFullWidth="mobile" variant="secondary" link={{ href: '/admin/products' }}>
          К списку
        </Button>
      }
    >
      {isLoading ? (
        <Skeleton height={320} shape="block" />
      ) : (
        <>
          {categories === undefined && (
            <Alert tone="warning" title="Категории не загрузились">
              Товар можно создать и без категории - добавите её позже
            </Alert>
          )}

          <AdminProductForm
            key={formVersion}
            categories={categories ?? []}
            brands={brands}
            isSubmitting={isSubmitting}
            error={error}
            onSubmit={values => {
              void handleSubmit(values)
            }}
          />
        </>
      )}
    </AdminShell>
  )
}

export default AdminProductCreatePage
