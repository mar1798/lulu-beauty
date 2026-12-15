import clsx from 'clsx'
import { type FC, type ReactNode, useState } from 'react'
import type {
  IAdminBrand,
  IAdminBrandValues,
  IAdminBrandsPanelProps,
  IBasicStyling,
} from '../../types'
import { IconCheck, IconClose, IconPencil, IconTags } from '../../svg/icons'
import { Alert } from '../../atoms/alert'
import { IconButton } from '../../atoms/icon-button'
import { Input } from '../../atoms/input'
import { Select } from '../../atoms/select'
import { Skeleton } from '../../atoms/skeleton'
import { Text } from '../../atoms/text'
import { Textarea } from '../../atoms/textarea'
import { SearchField } from '../../molecules/search-field'
import * as styles from './AdminBrandsPanel.css'

/**
 * Справочник брендов: список с правкой по месту и слиянием двух брендов в один.
 *
 * Здесь же владелец пишет текст для страницы бренда (`/brands/<slug>`): простые
 * абзацы, без оформления. Без текста страница бренда остаётся вне индекса.
 *
 * Устроен как панель категорий (`AdminCategoriesPanel`): строка открывается
 * для правки здесь же, без отдельной страницы. Создавать бренд отсюда нельзя —
 * он заводится сам, когда его впервые называют в карточке товара или в импорте.
 *
 * Слияние — ответ на опечатки вроде `Centelian24` рядом с `Centellian24`: код
 * такие пары не угадывает, решает владелец. Подтверждение («точно слить?»)
 * спрашивает страница, а не панель: это то же `useConfirm`, что у остальных
 * необратимых действий админки.
 *
 * Списки написаний правятся одной строкой через запятую: их по два-три, и
 * отдельное поле на каждое было бы длиннее самой строки бренда.
 */

const DEFAULT_SKELETON_ROWS = 4

/** Столько же, сколько отводит бэкенд (`BrandUpdateRequest`). */
const NAME_MAX_LENGTH = 255
const SLUG_MAX_LENGTH = 255
/** `MAX_ALT_NAME_LENGTH` и `MAX_BRAND_ALT_NAMES` бэкенда. */
const ALT_NAME_MAX_LENGTH = 60
const ALT_NAMES_MAX_COUNT = 10
/** `MAX_BRAND_DESCRIPTION_LENGTH` бэкенда. */
const DESCRIPTION_MAX_LENGTH = 2000

interface IDraft {
  name: string
  slug: string
  altNames: string
  aliases: string
  description: string
}

/** Строка «Б Лаб, Би Лаб» — в список; пустые куски выбрасываются. */
const splitNames = (value: string): string[] =>
  value
    .split(/[,;]/)
    .map(part => part.trim().replace(/\s+/g, ' '))
    .filter(part => part !== '')

const toDraft = (brand: IAdminBrand): IDraft => ({
  name: brand.name,
  slug: brand.slug,
  altNames: brand.altNames.join(', '),
  aliases: brand.aliases.join(', '),
  description: brand.description ?? '',
})

const toValues = (draft: IDraft): IAdminBrandValues => ({
  name: draft.name.trim(),
  slug: draft.slug.trim(),
  altNames: splitNames(draft.altNames),
  aliases: splitNames(draft.aliases),
  // Пустое поле - стереть текст: бэкенд отличает «пусто» от «не прислали».
  description: draft.description.trim(),
})

const validate = (
  draft: IDraft
): Record<'name' | 'slug' | 'altNames' | 'description', string | null> => {
  const altNames = splitNames(draft.altNames)

  return {
    name:
      draft.name.trim() === ''
        ? 'Укажите название'
        : draft.name.trim().length > NAME_MAX_LENGTH
          ? `Название длиннее ${NAME_MAX_LENGTH} символов`
          : null,
    slug:
      draft.slug.trim() === ''
        ? 'Укажите адрес: например, b-lab'
        : !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(draft.slug.trim())
          ? 'Только латиница, цифры и дефис: например, b-lab'
          : draft.slug.length > SLUG_MAX_LENGTH
            ? `Адрес длиннее ${SLUG_MAX_LENGTH} символов`
            : null,
    altNames:
      altNames.length > ALT_NAMES_MAX_COUNT
        ? `Не больше ${ALT_NAMES_MAX_COUNT} написаний`
        : altNames.some(name => name.length > ALT_NAME_MAX_LENGTH)
          ? `Каждое написание - не длиннее ${ALT_NAME_MAX_LENGTH} символов`
          : null,
    description:
      draft.description.trim().length > DESCRIPTION_MAX_LENGTH
        ? `Текст длиннее ${DESCRIPTION_MAX_LENGTH} символов`
        : null,
  }
}

const isValid = (draft: IDraft): boolean =>
  Object.values(validate(draft)).every(message => message === null)

/** Совпадение по названию, слагу или любому написанию — без учёта регистра. */
const matches = (brand: IAdminBrand, query: string): boolean => {
  const needle = query.trim().toLowerCase()

  return (
    needle === '' ||
    [brand.name, brand.slug, ...brand.altNames, ...brand.aliases].some(value =>
      value.toLowerCase().includes(needle)
    )
  )
}

const countLabel = (count: number): string => {
  const tail = count % 10
  const tens = count % 100
  const word =
    tail === 1 && tens !== 11
      ? 'товар'
      : tail >= 2 && tail <= 4 && (tens < 12 || tens > 14)
        ? 'товара'
        : 'товаров'

  return `${count} ${word}`
}

export const AdminBrandsPanel: FC<IAdminBrandsPanelProps & IBasicStyling> = ({
  brands,
  onUpdate,
  onMerge,
  isLoading = false,
  isBusy = false,
  error,
  className,
}) => {
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [mergingId, setMergingId] = useState<string | null>(null)
  const [mergeTargetId, setMergeTargetId] = useState('')
  const [draft, setDraft] = useState<IDraft>({
    name: '',
    slug: '',
    altNames: '',
    aliases: '',
    description: '',
  })

  const draftErrors = validate(draft)
  const found = brands.filter(brand => matches(brand, query))

  const startEditing = (brand: IAdminBrand): void => {
    setMergingId(null)
    setEditingId(brand.id)
    setDraft(toDraft(brand))
  }

  const startMerging = (brand: IAdminBrand): void => {
    setEditingId(null)
    setMergingId(brand.id)
    setMergeTargetId('')
  }

  const submitUpdate = async (brand: IAdminBrand): Promise<void> => {
    const isSaved = await onUpdate(brand, toValues(draft))

    if (isSaved !== false) {
      setEditingId(null)
    }
  }

  const submitMerge = async (brand: IAdminBrand): Promise<void> => {
    const target = brands.find(other => other.id === mergeTargetId)

    if (target === undefined) {
      return
    }

    const isMerged = await onMerge(brand, target)

    if (isMerged !== false) {
      setMergingId(null)
    }
  }

  const renderEdit = (brand: IAdminBrand): ReactNode => (
    <div key={brand.id} className={styles.editRow}>
      <div className={styles.editFields}>
        <Input
          label="Название"
          value={draft.name}
          maxLength={NAME_MAX_LENGTH}
          required={true}
          error={draftErrors.name}
          onChange={next => {
            setDraft(current => ({ ...current, name: next }))
          }}
        />
        <Input
          label="Адрес (slug)"
          value={draft.slug}
          maxLength={SLUG_MAX_LENGTH}
          required={true}
          hint="Адрес страницы бренда: /brands/b-lab. Старый адрес бренд сохранит за собой - он будет вести на новый."
          error={draftErrors.slug}
          onChange={next => {
            setDraft(current => ({ ...current, slug: next }))
          }}
        />
        <Input
          label="Как пишут по-русски"
          value={draft.altNames}
          placeholder="Б Лаб, Би Лаб"
          hint="Через запятую. Только те написания, которыми действительно ищут: они видны покупателю мелкой строкой под описанием товара и внизу страницы бренда."
          error={draftErrors.altNames}
          onChange={next => {
            setDraft(current => ({ ...current, altNames: next }))
          }}
        />
        <Textarea
          label="Текст для страницы бренда"
          value={draft.description}
          rows={5}
          maxLength={DESCRIPTION_MAX_LENGTH}
          placeholder="Что это за бренд и чем известен - 2-4 предложения фактов"
          hint="Виден на странице бренда. Абзацы - через пустую строку. Пока текста нет, страница бренда закрыта от поисковиков; с текстом и хотя бы двумя товарами она попадает в поиск."
          error={draftErrors.description}
          onChange={next => {
            setDraft(current => ({ ...current, description: next }))
          }}
        />
        <Input
          label="Прежние написания"
          value={draft.aliases}
          hint="Через запятую. Не показываются; по ним импорт узнаёт этот бренд в старых файлах."
          onChange={next => {
            setDraft(current => ({ ...current, aliases: next }))
          }}
        />
      </div>
      <div className={styles.rowActions}>
        <IconButton
          icon={<IconCheck />}
          label="Сохранить бренд"
          size="sm"
          variant="solid"
          disabled={isBusy || !isValid(draft)}
          onClick={() => {
            void submitUpdate(brand)
          }}
        />
        <IconButton
          icon={<IconClose />}
          label="Отменить правку"
          size="sm"
          variant="ghost"
          onClick={() => {
            setEditingId(null)
          }}
        />
      </div>
    </div>
  )

  const renderMerge = (brand: IAdminBrand): ReactNode => (
    <div key={brand.id} className={styles.editRow}>
      <div className={styles.mergeField}>
        <Select
          label={`Слить «${brand.name}» в`}
          value={mergeTargetId}
          placeholder="Выберите бренд"
          options={brands
            .filter(other => other.id !== brand.id)
            .map(other => ({ value: other.id, label: other.name }))}
          hint={`Товары «${brand.name}» перейдут к выбранному бренду, а «${brand.name}» станет его прежним написанием.`}
          onChange={setMergeTargetId}
        />
      </div>
      <div className={styles.rowActions}>
        <IconButton
          icon={<IconCheck />}
          label="Слить бренды"
          size="sm"
          variant="solid"
          disabled={isBusy || mergeTargetId === ''}
          onClick={() => {
            void submitMerge(brand)
          }}
        />
        <IconButton
          icon={<IconClose />}
          label="Отменить слияние"
          size="sm"
          variant="ghost"
          onClick={() => {
            setMergingId(null)
          }}
        />
      </div>
    </div>
  )

  const renderRow = (brand: IAdminBrand): ReactNode => (
    <div key={brand.id} className={styles.row}>
      <div className={styles.info}>
        <span className={styles.name}>{brand.name}</span>
        <span className={styles.meta}>
          /{brand.slug} · {countLabel(brand.productCount)}
        </span>
        {brand.altNames.length > 0 && (
          <span className={styles.meta}>По-русски: {brand.altNames.join(', ')}</span>
        )}
        {brand.aliases.length > 0 && (
          <span className={styles.meta}>Прежние написания: {brand.aliases.join(', ')}</span>
        )}
        <span className={styles.meta}>
          {brand.description === null
            ? 'Текст страницы бренда: нет'
            : 'Текст страницы бренда: есть'}
        </span>
      </div>

      <div className={styles.rowActions}>
        <IconButton
          icon={<IconPencil />}
          label={`Изменить «${brand.name}»`}
          size="sm"
          variant="ghost"
          disabled={isBusy}
          onClick={() => {
            startEditing(brand)
          }}
        />
        <IconButton
          icon={<IconTags />}
          label={`Слить «${brand.name}» с другим брендом`}
          size="sm"
          variant="ghost"
          disabled={isBusy || brands.length < 2}
          onClick={() => {
            startMerging(brand)
          }}
        />
      </div>
    </div>
  )

  return (
    <div className={clsx(styles.container, className)}>
      {error !== undefined && error !== null && (
        <Alert tone="danger" title="Не получилось">
          {error}
        </Alert>
      )}

      {!isLoading && brands.length > 0 && (
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Поиск по названию, адресу или написанию"
        />
      )}

      <div className={styles.list}>
        {isLoading ? (
          Array.from({ length: DEFAULT_SKELETON_ROWS }, (_, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <Skeleton key={index} height={56} shape="block" />
          ))
        ) : brands.length === 0 ? (
          <Text tone="secondary" size="sm">
            Брендов пока нет. Бренд появляется сам, когда его называют в карточке товара или в
            импорте.
          </Text>
        ) : found.length === 0 ? (
          <Text tone="secondary" size="sm">
            {`По запросу «${query.trim()}» ничего не нашлось`}
          </Text>
        ) : (
          found.map(brand =>
            editingId === brand.id
              ? renderEdit(brand)
              : mergingId === brand.id
                ? renderMerge(brand)
                : renderRow(brand)
          )
        )}
      </div>
    </div>
  )
}
