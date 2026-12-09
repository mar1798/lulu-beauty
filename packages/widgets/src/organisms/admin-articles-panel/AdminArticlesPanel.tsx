import clsx from 'clsx'
import { type FC, type FormEvent, type ReactNode, useState } from 'react'
import type {
  IAdminArticle,
  IAdminArticleProduct,
  IAdminArticleValues,
  IAdminArticlesPanelProps,
  IBasicStyling,
  ICategory,
  IProduct,
} from '../../types'
import {
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconPencil,
  IconPlus,
  IconTrash,
} from '../../svg/icons'
import { Alert } from '../../atoms/alert'
import { Badge } from '../../atoms/badge'
import { Button } from '../../atoms/button'
import { IconButton } from '../../atoms/icon-button'
import { Input } from '../../atoms/input'
import { Select } from '../../atoms/select'
import { Skeleton } from '../../atoms/skeleton'
import { Switch } from '../../atoms/switch'
import { Text } from '../../atoms/text'
import { Textarea } from '../../atoms/textarea'
import { hasEnoughArticleLinks } from '../../utils/articleBody'
import { formatDate } from '../../utils/datetime'
import { pluralize } from '../../utils/plural'
import { slugify } from '../../utils/slug'
import { PromotionProductSearch } from '../promotion-product-search'
import * as styles from './AdminArticlesPanel.css'

/**
 * Статьи раздела `/guides` (`SEO_PLAN.md`, фаза 7): список и форма статьи.
 *
 * Тексты пишет владелец - код их не сочиняет. Форма даёт заголовок, адрес,
 * вводку, текст с простой разметкой (пустая строка, `## `, `- `), переключатель
 * публикации и ссылки статьи: товары (поиск тот же, что в конструкторе акций) и
 * категории каталога. Порядок товаров - порядок карточек на странице статьи,
 * стрелки его меняют.
 *
 * Статья попадает в поиск, только когда опубликована и ссылается минимум на два
 * товара и одну категорию (`hasEnoughArticleLinks`); форма и строка списка
 * говорят об этом прямо, чтобы владелец не гадал, почему статьи нет в выдаче.
 *
 * Сеть и подтверждения - забота страницы: удаление спрашивает `useConfirm` там.
 */

const DEFAULT_SKELETON_ROWS = 3

/** Те же потолки, что у бэкенда (`app/common/limits.py`). */
const TITLE_MAX_LENGTH = 120
const SLUG_MAX_LENGTH = 255
const LEAD_MAX_LENGTH = 300
const BODY_MAX_LENGTH = 20_000
const PRODUCTS_MAX_COUNT = 24
const CATEGORIES_MAX_COUNT = 10

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

const PRODUCT_FORMS = ['товар', 'товара', 'товаров'] as const
const CATEGORY_FORMS = ['категория', 'категории', 'категорий'] as const

/** Подсказка к тексту статьи: вся разметка, какая есть. */
const BODY_HINT =
  'Абзацы - через пустую строку. Строка с «## » в начале - подзаголовок, строка с «- » - пункт списка. Другого оформления нет: ссылки на товары и категории добавляются ниже.'

interface IDraft {
  title: string
  slug: string
  /** Адрес правили руками - заголовок его больше не подставляет. */
  isSlugTouched: boolean
  lead: string
  body: string
  isPublished: boolean
  products: IAdminArticleProduct[]
  categoryIds: string[]
}

type IMode = { kind: 'list' } | { kind: 'new' } | { kind: 'edit'; article: IAdminArticle }

const EMPTY_DRAFT: IDraft = {
  title: '',
  slug: '',
  isSlugTouched: false,
  lead: '',
  body: '',
  isPublished: false,
  products: [],
  categoryIds: [],
}

const toDraft = (article: IAdminArticle): IDraft => ({
  title: article.title,
  slug: article.slug,
  isSlugTouched: true,
  lead: article.lead,
  body: article.body,
  isPublished: article.isPublished,
  products: article.products,
  categoryIds: article.categories.map(category => category.id),
})

const toValues = (draft: IDraft): IAdminArticleValues => ({
  title: draft.title.trim(),
  slug: draft.slug.trim(),
  lead: draft.lead.trim(),
  body: draft.body,
  isPublished: draft.isPublished,
  productIds: draft.products.map(product => product.id),
  categoryIds: draft.categoryIds,
})

type IField = 'title' | 'slug' | 'lead' | 'body'

const validate = (draft: IDraft): Record<IField, string | null> => {
  const title = draft.title.trim()
  const slug = draft.slug.trim()
  const lead = draft.lead.trim()
  const body = draft.body.trim()

  return {
    title:
      title === ''
        ? 'Укажите заголовок'
        : title.length > TITLE_MAX_LENGTH
          ? `Заголовок длиннее ${TITLE_MAX_LENGTH} символов`
          : null,
    slug:
      slug === ''
        ? 'Укажите адрес: например, spf-kruglyy-god'
        : !SLUG_PATTERN.test(slug)
          ? 'Только латиница, цифры и дефис: например, spf-kruglyy-god'
          : slug.length > SLUG_MAX_LENGTH
            ? `Адрес длиннее ${SLUG_MAX_LENGTH} символов`
            : null,
    lead:
      lead.length > LEAD_MAX_LENGTH
        ? `Вводка длиннее ${LEAD_MAX_LENGTH} символов`
        : draft.isPublished && lead === ''
          ? 'Чтобы опубликовать, нужна вводка'
          : null,
    body:
      body.length > BODY_MAX_LENGTH
        ? `Текст длиннее ${BODY_MAX_LENGTH} символов`
        : draft.isPublished && body === ''
          ? 'Чтобы опубликовать, нужен текст'
          : null,
  }
}

/** Живые товары статьи - снятые на странице не показываются и в правило не идут. */
const liveCount = (products: IAdminArticleProduct[]): number =>
  products.filter(product => !product.isDeleted).length

/** Что сказать владельцу о поиске: попадёт ли статья туда и чего не хватает. */
const searchStatus = (
  isPublished: boolean,
  productCount: number,
  categoryCount: number
): string => {
  if (!isPublished) {
    return 'Черновик: на сайте статьи нет'
  }

  if (hasEnoughArticleLinks(productCount, categoryCount)) {
    return 'Опубликована и открыта поисковикам'
  }

  return 'Опубликована, но закрыта от поисковиков: нужно минимум 2 товара и 1 категория'
}

/** «Уход за лицом / Тонеры» для подкатегории, просто имя - для раздела. */
const categoryLabel = (category: ICategory, byId: Map<string, ICategory>): string => {
  const parent = category.parentId === null ? undefined : byId.get(category.parentId)

  return parent === undefined ? category.name : `${parent.name} / ${category.name}`
}

const move = <T,>(items: T[], index: number, shift: -1 | 1): T[] => {
  const target = index + shift

  if (target < 0 || target >= items.length) {
    return items
  }

  const next = [...items]

  ;[next[index], next[target]] = [next[target], next[index]]

  return next
}

export const AdminArticlesPanel: FC<IAdminArticlesPanelProps & IBasicStyling> = ({
  articles,
  categories,
  searchProducts,
  onCreate,
  onUpdate,
  onDelete,
  isLoading = false,
  isBusy = false,
  error,
  className,
}) => {
  const [mode, setMode] = useState<IMode>({ kind: 'list' })
  const [draft, setDraft] = useState<IDraft>(EMPTY_DRAFT)
  const [isSubmitted, setIsSubmitted] = useState(false)

  const categoriesById = new Map(categories.map(category => [category.id, category]))
  const errors = validate(draft)
  const hasErrors = Object.values(errors).some(message => message !== null)

  const patch = (next: Partial<IDraft>): void => {
    setDraft(current => ({ ...current, ...next }))
  }

  const open = (next: IMode): void => {
    setMode(next)
    setIsSubmitted(false)
    setDraft(next.kind === 'edit' ? toDraft(next.article) : EMPTY_DRAFT)
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setIsSubmitted(true)

    if (hasErrors) {
      return
    }

    const values = toValues(draft)
    const isSaved =
      mode.kind === 'edit' ? await onUpdate(mode.article, values) : await onCreate(values)

    if (isSaved !== false) {
      setMode({ kind: 'list' })
    }
  }

  const pickProduct = (product: IProduct): void => {
    if (
      draft.products.some(picked => picked.id === product.id) ||
      draft.products.length >= PRODUCTS_MAX_COUNT
    ) {
      return
    }

    patch({
      products: [
        ...draft.products,
        {
          id: product.id,
          name: product.name,
          slug: product.slug,
          brand: product.brand,
          isDeleted: false,
        },
      ],
    })
  }

  const errorAlert =
    error !== undefined && error !== null ? (
      <Alert tone="danger" title="Не получилось">
        {error}
      </Alert>
    ) : null

  const renderProducts = (): ReactNode => (
    <div className={styles.links}>
      {draft.products.length === 0 ? (
        <Text tone="muted" size="sm">
          Товаров пока нет
        </Text>
      ) : (
        <ol className={styles.linkList}>
          {draft.products.map((product, index) => (
            <li key={product.id} className={styles.linkRow}>
              <span className={styles.info}>
                <span className={styles.name}>{product.name}</span>
                <span className={styles.meta}>
                  {[product.brand, `/catalog/${product.slug}`]
                    .filter((part): part is string => part !== null && part !== '')
                    .join(' · ')}
                </span>
              </span>
              {product.isDeleted && <Badge tone="warning">Снят - на странице не виден</Badge>}
              <span className={styles.rowActions}>
                <IconButton
                  icon={<IconChevronUp />}
                  label={`Поднять «${product.name}»`}
                  size="sm"
                  variant="ghost"
                  disabled={index === 0}
                  onClick={() => {
                    patch({ products: move(draft.products, index, -1) })
                  }}
                />
                <IconButton
                  icon={<IconChevronDown />}
                  label={`Опустить «${product.name}»`}
                  size="sm"
                  variant="ghost"
                  disabled={index === draft.products.length - 1}
                  onClick={() => {
                    patch({ products: move(draft.products, index, 1) })
                  }}
                />
                <IconButton
                  icon={<IconClose />}
                  label={`Убрать «${product.name}» из статьи`}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    patch({ products: draft.products.filter(other => other.id !== product.id) })
                  }}
                />
              </span>
            </li>
          ))}
        </ol>
      )}

      {draft.products.length < PRODUCTS_MAX_COUNT ? (
        <PromotionProductSearch
          searchProducts={searchProducts}
          pickedProductIds={draft.products.map(product => product.id)}
          label="Добавить товар"
          hint="Введите слово из названия товара - он встанет в конец списка"
          onPick={product => {
            pickProduct(product)
          }}
        />
      ) : (
        <Text tone="muted" size="sm">
          {`Не больше ${PRODUCTS_MAX_COUNT} товаров в статье`}
        </Text>
      )}
    </div>
  )

  const renderCategories = (): ReactNode => {
    const options = categories
      .filter(category => !draft.categoryIds.includes(category.id))
      .map(category => ({ value: category.id, label: categoryLabel(category, categoriesById) }))

    return (
      <div className={styles.links}>
        {draft.categoryIds.length === 0 ? (
          <Text tone="muted" size="sm">
            Категорий пока нет
          </Text>
        ) : (
          <ul className={styles.linkList}>
            {draft.categoryIds.map(id => {
              const category = categoriesById.get(id)
              const label = category === undefined ? 'Категория удалена' : category.name

              return (
                <li key={id} className={styles.linkRow}>
                  <span className={styles.info}>
                    <span className={styles.name}>
                      {category === undefined ? label : categoryLabel(category, categoriesById)}
                    </span>
                    {category !== undefined && (
                      <span className={styles.meta}>/catalog/category/{category.slug}</span>
                    )}
                  </span>
                  <span className={styles.rowActions}>
                    <IconButton
                      icon={<IconClose />}
                      label={`Убрать «${label}» из статьи`}
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        patch({ categoryIds: draft.categoryIds.filter(other => other !== id) })
                      }}
                    />
                  </span>
                </li>
              )
            })}
          </ul>
        )}

        {draft.categoryIds.length < CATEGORIES_MAX_COUNT && options.length > 0 && (
          <Select
            label="Добавить категорию"
            value=""
            placeholder="Выберите категорию"
            options={options}
            onChange={id => {
              if (id !== '') {
                patch({ categoryIds: [...draft.categoryIds, id] })
              }
            }}
          />
        )}
      </div>
    )
  }

  if (mode.kind !== 'list') {
    const status = searchStatus(
      draft.isPublished,
      liveCount(draft.products),
      draft.categoryIds.length
    )

    return (
      <form
        className={clsx(styles.container, className)}
        noValidate={true}
        onSubmit={event => {
          void submit(event)
        }}
      >
        <div className={styles.formHead}>
          <Text weight="semibold">{mode.kind === 'edit' ? 'Правка статьи' : 'Новая статья'}</Text>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setMode({ kind: 'list' })
            }}
          >
            К списку статей
          </Button>
        </div>

        <div className={styles.section}>
          <Input
            label="Заголовок"
            value={draft.title}
            maxLength={TITLE_MAX_LENGTH}
            required={true}
            hint="Заголовок страницы статьи. Первые 60 знаков видны в выдаче поисковика."
            error={isSubmitted ? errors.title : null}
            onChange={next => {
              patch(draft.isSlugTouched ? { title: next } : { title: next, slug: slugify(next) })
            }}
          />
          <Input
            label="Адрес (slug)"
            value={draft.slug}
            maxLength={SLUG_MAX_LENGTH}
            required={true}
            hint={`Страница статьи: /guides/${draft.slug.trim() === '' ? '…' : draft.slug.trim()}. У опубликованной статьи адрес лучше не менять: старый перестанет открываться.`}
            error={isSubmitted ? errors.slug : null}
            onChange={next => {
              patch({ slug: next, isSlugTouched: true })
            }}
          />
          <Textarea
            label="Вводка"
            value={draft.lead}
            rows={3}
            maxLength={LEAD_MAX_LENGTH}
            hint="Одно-два предложения: о чём статья. Видна под заголовком в списке статей и уходит в описание для поисковика (там видно первые 160 знаков)."
            error={isSubmitted ? errors.lead : null}
            onChange={next => {
              patch({ lead: next })
            }}
          />
          <Textarea
            label="Текст статьи"
            value={draft.body}
            rows={18}
            maxLength={BODY_MAX_LENGTH}
            hint={BODY_HINT}
            error={isSubmitted ? errors.body : null}
            onChange={next => {
              patch({ body: next })
            }}
          />
        </div>

        <div className={styles.section}>
          <Text weight="semibold">Товары в статье</Text>
          <Text tone="secondary" size="sm">
            Карточки под текстом статьи, в этом порядке. Для поиска нужно минимум два.
          </Text>
          {renderProducts()}
        </div>

        <div className={styles.section}>
          <Text weight="semibold">Категории в статье</Text>
          <Text tone="secondary" size="sm">
            Ссылки на страницы категорий под текстом. Для поиска нужна минимум одна.
          </Text>
          {renderCategories()}
        </div>

        <div className={styles.section}>
          <Switch
            label="Опубликована"
            checked={draft.isPublished}
            onChange={next => {
              patch({ isPublished: next })
            }}
          />
          <Text tone="secondary" size="sm">
            {status}
          </Text>
        </div>

        {errorAlert}

        {isSubmitted && hasErrors && (
          <Alert tone="warning" title="Проверьте форму">
            Некоторые поля заполнены неверно - они отмечены выше.
          </Alert>
        )}

        <div className={styles.actions}>
          <Button type="submit" isFullWidth="mobile" isLoading={isBusy}>
            {mode.kind === 'edit' ? 'Сохранить' : 'Создать статью'}
          </Button>
        </div>
      </form>
    )
  }

  const renderRow = (article: IAdminArticle): ReactNode => {
    const products = liveCount(article.products)
    const status = searchStatus(article.isPublished, products, article.categories.length)

    return (
      <div key={article.id} className={styles.row}>
        <div className={styles.info}>
          <span className={styles.name}>{article.title}</span>
          <span className={styles.meta}>
            {`/guides/${article.slug} · ${pluralize(products, PRODUCT_FORMS)} · ${pluralize(article.categories.length, CATEGORY_FORMS)}`}
          </span>
          <span className={styles.meta}>
            {article.isPublished && article.publishedAt !== null
              ? `${status} · с ${formatDate(article.publishedAt)}`
              : status}
          </span>
        </div>

        <div className={styles.rowActions}>
          <Badge tone={article.isPublished ? 'success' : 'neutral'} withDot={true}>
            {article.isPublished ? 'Опубликована' : 'Черновик'}
          </Badge>
          <IconButton
            icon={<IconPencil />}
            label={`Изменить «${article.title}»`}
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={() => {
              open({ kind: 'edit', article })
            }}
          />
          <IconButton
            icon={<IconTrash />}
            label={`Удалить «${article.title}»`}
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={() => {
              onDelete(article)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className={clsx(styles.container, className)}>
      {errorAlert}

      <div className={styles.actions}>
        <Button
          iconStart={<IconPlus />}
          isFullWidth="mobile"
          disabled={isBusy || isLoading}
          onClick={() => {
            open({ kind: 'new' })
          }}
        >
          Новая статья
        </Button>
      </div>

      <div className={styles.list}>
        {isLoading ? (
          Array.from({ length: DEFAULT_SKELETON_ROWS }, (_, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <Skeleton key={index} height={56} shape="block" />
          ))
        ) : articles.length === 0 ? (
          <Text tone="secondary" size="sm">
            Статей пока нет. Раздел «Статьи» на сайте пустой и закрыт от поисковиков, пока не
            появится первая опубликованная.
          </Text>
        ) : (
          articles.map(renderRow)
        )}
      </div>
    </div>
  )
}
