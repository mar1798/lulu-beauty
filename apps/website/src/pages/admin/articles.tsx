import React, { useState } from 'react'
import useSWR from 'swr'
import type { IAdminArticle, IAdminArticleValues, ICategory } from 'widgets/types'
import { AdminArticlesPanel } from 'widgets/organisms'
import { useConfirm, useToast } from 'widgets/contexts'
import { AdminShell } from '@/layouts/AdminShell'
import { messageForError } from '@/services/apiErrors'
import {
  createArticle,
  deleteArticle,
  listAdminArticles,
  searchProductsForArticle,
  updateArticle,
} from '@/services/endpoints/articles'
import { listCategories } from '@/services/endpoints/catalog'
import {
  GUIDES_HUB_PATH,
  articlePagePath,
  refreshPublicPages,
} from '@/services/endpoints/revalidate'
import { adminArticlesKey, categoriesKey } from '@/services/swrKeys'

/**
 * Статьи раздела `/guides` (`SEO_PLAN.md`, фаза 7).
 *
 * Здесь только каркас: заголовок, адрес, вводка, текст и ссылки на товары и
 * категории. Тексты пишет владелец - код их не сочиняет. После сохранения и
 * удаления пересобираются оглавление `/guides` и страница статьи - по новому
 * адресу и по прежнему, если адрес сменили (прежний станет 404: истории
 * адресов у статей нет, как у категорий).
 *
 * Удаление спрашивает подтверждение: оно насовсем, а страница опубликованной
 * статьи сразу начнёт отвечать 404.
 */
const AdminArticlesPage: React.FC = () => {
  const { notify } = useToast()
  const { confirm } = useConfirm()

  const [isBusy, setIsBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const {
    data,
    isLoading,
    error: fetchError,
    mutate,
  } = useSWR<IAdminArticle[]>(adminArticlesKey, () => listAdminArticles())
  const { data: categories } = useSWR<ICategory[]>(categoriesKey, () => listCategories())

  const error = fetchError === undefined ? null : messageForError(fetchError, 'admin.articles')

  /** `pages` - адреса статьи, которых коснулось действие: нынешний и прежний. */
  const run = async (
    action: () => Promise<unknown>,
    success: string,
    pages: string[]
  ): Promise<boolean> => {
    setIsBusy(true)
    setActionError(null)

    try {
      await action()
      notify({ tone: 'success', title: success })
      refreshPublicPages(GUIDES_HUB_PATH, ...pages)
      await mutate()

      return true
    } catch (cause: unknown) {
      const message = messageForError(cause, 'admin.articles')

      setActionError(message)
      notify({ tone: 'danger', title: 'Не получилось', description: message })

      return false
    } finally {
      setIsBusy(false)
    }
  }

  const handleDelete = async (article: IAdminArticle): Promise<void> => {
    const confirmed = await confirm({
      title: `Удалить статью «${article.title}»?`,
      description: article.isPublished
        ? 'Статья опубликована: её страница перестанет открываться. Удаление насовсем - вернуть статью нельзя.'
        : 'Черновик удалится насовсем - вернуть его нельзя.',
      confirmLabel: 'Удалить',
    })

    if (!confirmed) {
      return
    }

    await run(() => deleteArticle(article.id), 'Статья удалена', [articlePagePath(article.slug)])
  }

  return (
    <AdminShell
      title="Статьи"
      summary="Статьи раздела «Статьи» на сайте: текст пишете вы, в поиск статья попадает опубликованной и со ссылками минимум на 2 товара и 1 категорию"
    >
      <AdminArticlesPanel
        articles={data ?? []}
        categories={categories ?? []}
        searchProducts={searchProductsForArticle}
        isLoading={isLoading}
        isBusy={isBusy}
        error={error ?? actionError}
        onCreate={(values: IAdminArticleValues) =>
          run(() => createArticle(values), 'Статья создана', [articlePagePath(values.slug)])
        }
        onUpdate={(article: IAdminArticle, values: IAdminArticleValues) =>
          run(() => updateArticle(article.id, values), 'Статья сохранена', [
            articlePagePath(article.slug),
            ...(values.slug === article.slug ? [] : [articlePagePath(values.slug)]),
          ])
        }
        onDelete={article => {
          void handleDelete(article)
        }}
      />
    </AdminShell>
  )
}

export default AdminArticlesPage
