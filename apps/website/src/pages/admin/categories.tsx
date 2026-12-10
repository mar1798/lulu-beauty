import React, { useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import type { IAdminCategoryValues, ICategoryDetails } from 'widgets/types'
import { AdminCategoriesPanel } from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { AdminShell } from '@/layouts/AdminShell'
import { messageForError } from '@/services/apiErrors'
import {
  createCategory,
  deleteCategory,
  listAdminCategories,
  updateCategory,
} from '@/services/endpoints/admin'
import { SHOWCASE_PATHS, refreshPublicPages } from '@/services/endpoints/revalidate'
import { adminCategoriesKey, categoriesKey } from '@/services/swrKeys'
import { categoryPath } from '@/utils/categoryPages'

/**
 * Категории каталога.
 *
 * Удаление категории товары не трогает: на бэкенде у `products.category_id`
 * стоит `ON DELETE SET NULL`, то есть они просто теряют категорию. Об этом
 * прямо сказано в подтверждении — иначе владелец боится нажать.
 *
 * Список - админский (`GET /admin/categories`), с текстами страниц категорий:
 * публичный их не отдаёт. После правки сбрасывается и публичный кеш - его
 * читают формы товара.
 */
const AdminCategoriesPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()
  const { mutate: mutateGlobal } = useSWRConfig()

  const [isBusy, setIsBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const {
    data,
    isLoading,
    error: fetchError,
    mutate,
  } = useSWR<ICategoryDetails[]>(adminCategoriesKey, () => listAdminCategories())

  const error = fetchError === undefined ? null : messageForError(fetchError, 'admin.categories')

  /**
   * Страницы категорий, которые затронула правка: сама категория по старому и
   * новому слагу (старый после смены станет 404 - прежних слагов у категорий
   * нет) и разделы, в которых она стояла и встала, - они ссылаются на свои
   * подкатегории и показывают их товары.
   */
  const affectedPages = (
    slugs: (string | undefined)[],
    parentIds: (string | null | undefined)[]
  ): string[] => {
    const sections = parentIds
      .map(id => (data ?? []).find(category => category.id === id)?.slug)
      .filter((slug): slug is string => slug !== undefined)

    return [...new Set([...slugs, ...sections])]
      .filter((slug): slug is string => slug !== undefined && slug !== '')
      .map(categoryPath)
  }

  const run = async (
    action: () => Promise<unknown>,
    success: string,
    pages: string[] = []
  ): Promise<boolean> => {
    setIsBusy(true)
    setActionError(null)

    try {
      await action()
      notify({ tone: 'success', title: success })
      // Категориями фильтруется каталог, и они же стоят в меню на главной; у
      // каждой своя страница. Карточки товаров показывают имя категории тоже —
      // те догонят по `revalidate`.
      refreshPublicPages(...SHOWCASE_PATHS, ...pages)
      await mutate()
      void mutateGlobal(categoriesKey)

      return true
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.categories')

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })

      return false
    } finally {
      setIsBusy(false)
    }
  }

  const handleDelete = async (category: ICategoryDetails): Promise<void> => {
    // Подкатегории раздела бэкенд не удаляет, а поднимает наверх (`ON DELETE SET NULL`).
    const hasSubcategories = (data ?? []).some(other => other.parentId === category.id)
    const confirmed = await confirm({
      title: 'Удалить категорию?',
      description: `Товары категории «${category.name}» останутся в каталоге, но потеряют её - фильтр по ней исчезнет${
        hasSubcategories ? '. Её подкатегории станут самостоятельными разделами' : ''
      }`,
      confirmLabel: 'Удалить',
    })

    if (confirmed) {
      await run(
        () => deleteCategory(category.id),
        'Категория удалена',
        affectedPages([category.slug], [category.parentId])
      )
    }
  }

  return (
    <AdminShell
      title="Категории"
      summary="По ним покупатель фильтрует каталог, а импорт xlsx находит категорию по слагу"
    >
      <AdminCategoriesPanel
        categories={data ?? []}
        isLoading={isLoading}
        isBusy={isBusy}
        error={error ?? actionError}
        onCreate={(values: IAdminCategoryValues) =>
          run(
            () => createCategory(values),
            'Категория добавлена',
            affectedPages([values.slug], [values.parentId])
          )
        }
        onUpdate={(category, values) =>
          run(
            () => updateCategory(category.id, values),
            'Категория сохранена',
            affectedPages([category.slug, values.slug], [category.parentId, values.parentId])
          )
        }
        onDelete={category => {
          void handleDelete(category)
        }}
      />
    </AdminShell>
  )
}

export default AdminCategoriesPage
