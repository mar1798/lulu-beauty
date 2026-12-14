import clsx from 'clsx'
import { type FC, type FormEvent, useEffect, useRef, useState } from 'react'
import type {
  IAdminCertificateDesignFormProps,
  IAdminCertificateDesignValues,
  IBasicStyling,
  IFaceValueRow,
  IProductImage,
  IProductImageArrangement,
} from '../../types'
import { Alert } from '../../atoms/alert'
import { AppImage } from '../../atoms/app-image'
import { Button } from '../../atoms/button'
import { Heading } from '../../atoms/heading'
import { Input } from '../../atoms/input'
import { AdminFaceValuesEditor } from '../../molecules/admin-face-values-editor'
import { RichTextEditor } from '../../molecules/rich-text-editor'
import { AdminProductGallery } from '../admin-product-gallery'
import { toFaceValueInputs, toFaceValueRows, validateFaceValueRows } from '../../utils/faceValues'
import { plainTextToHtml, richTextLength } from '../../utils/richText'
import { slugify } from '../../utils/slug'
import * as styles from './AdminCertificateDesignForm.css'

/**
 * Дизайн подарочного сертификата в админке: урезанная карточка товара.
 *
 * Нет бренда, категории, объёма, тона, штрихкода и «на главной»; есть название,
 * адрес, описание, названия для поиска, номиналы (`AdminFaceValuesEditor`) и
 * фото. Поля названия, адреса и поиска ведут себя как у `AdminProductForm`:
 * адрес при создании подставляется транслитерацией, пока его не правили руками.
 *
 * Фото - та же `AdminProductGallery`, но без привязок к тонам и объёмам (варианты
 * ей не передаются). С `isReadOnly` (архивный дизайн) поля отключены, «Сохранить»
 * нет, а фото - просто превью без управления. У сохранённого дизайна каждая правка галереи уходит сразу;
 * при создании фото копятся в форме и грузятся после сабмита.
 */

/* Пределы повторяют схемы бэкенда, как и у `AdminProductForm`. */
const NAME_MAX_LENGTH = 255
const SLUG_MAX_LENGTH = 255
const SEARCH_NAME_MAX_LENGTH = 60
const ALT_NAMES_MAX_COUNT = 3
const ALT_NAME_MAX_LENGTH = 60
const DESCRIPTION_MAX_LENGTH = 2000

const splitAltNames = (value: string): string[] =>
  value
    .split(/[,;]/)
    .map(part => part.trim().replace(/\s+/g, ' '))
    .filter(part => part !== '')

const toArrangement = (images: IProductImage[]): IProductImageArrangement[] =>
  images.map(image => ({
    id: image.id,
    volumesMl: [],
    shades: [],
    hidden: image.hidden ?? false,
    alt: image.alt,
  }))

/** Фото, ждущее создания дизайна: файл и то, как его покажет галерея. */
interface IPendingImage {
  image: IProductImage
  file: File
}

let nextPendingId = 0

export const AdminCertificateDesignForm: FC<IAdminCertificateDesignFormProps & IBasicStyling> = ({
  design,
  onSubmit,
  isSubmitting = false,
  error,
  images,
  onImagesUpload,
  onImageDelete,
  onImagesArrange,
  isImageBusy = false,
  imageError,
  footer,
  isReadOnly = false,
  className,
}) => {
  const [name, setName] = useState(design?.name ?? '')
  const [slug, setSlug] = useState(design?.slug ?? '')
  const [isSlugTouched, setIsSlugTouched] = useState(design !== undefined)
  const [descriptionHtml, setDescriptionHtml] = useState(
    () => design?.descriptionHtml ?? plainTextToHtml(design?.description ?? '')
  )
  const [searchName, setSearchName] = useState(design?.searchName ?? '')
  const [altNames, setAltNames] = useState((design?.altNames ?? []).join(', '))
  const [faceValueRows, setFaceValueRows] = useState<IFaceValueRow[]>(() => toFaceValueRows(design))
  const [isSubmitted, setIsSubmitted] = useState(false)

  // Неудачный сабмит - фокус на первое поле с ошибкой; счётчик, чтобы второй подряд тоже сработал.
  const formRef = useRef<HTMLFormElement>(null)
  const [invalidSubmits, setInvalidSubmits] = useState(0)

  useEffect(() => {
    if (invalidSubmits === 0) {
      return
    }

    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')

    field?.scrollIntoView({ block: 'center' })
    field?.focus({ preventScroll: true })
  }, [invalidSubmits])

  // Фото при создании: объектные URL освобождаются при уходе со страницы и при удалении.
  const [pendingImages, setPendingImages] = useState<IPendingImage[]>([])
  const previewUrls = useRef(new Set<string>())

  useEffect(() => {
    const urls = previewUrls.current

    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url)
      }
    }
  }, [])

  const validateSlug = (): string | null => {
    if (slug.trim() === '') {
      return 'Укажите адрес: например, podarochnyj-sertifikat'
    }

    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      return 'Только латиница, цифры и дефис: например, podarochnyj-sertifikat'
    }

    return slug.length > SLUG_MAX_LENGTH ? `Адрес длиннее ${SLUG_MAX_LENGTH} символов` : null
  }

  const faceValues = validateFaceValueRows(faceValueRows)

  const errors = {
    name:
      name.trim() === ''
        ? 'Укажите название'
        : name.trim().length > NAME_MAX_LENGTH
          ? `Название длиннее ${NAME_MAX_LENGTH} символов`
          : null,
    slug: validateSlug(),
    searchName:
      searchName.trim().length > SEARCH_NAME_MAX_LENGTH
        ? `Название для поиска длиннее ${SEARCH_NAME_MAX_LENGTH} символов`
        : null,
    altNames:
      splitAltNames(altNames).length > ALT_NAMES_MAX_COUNT
        ? `Не больше ${ALT_NAMES_MAX_COUNT} вариантов`
        : splitAltNames(altNames).some(value => value.length > ALT_NAME_MAX_LENGTH)
          ? `Каждый вариант - не длиннее ${ALT_NAME_MAX_LENGTH} символов`
          : null,
    description:
      richTextLength(descriptionHtml) > DESCRIPTION_MAX_LENGTH
        ? `Описание длиннее ${DESCRIPTION_MAX_LENGTH} символов`
        : null,
  }

  const isValid =
    Object.values(errors).every(value => value === null) &&
    faceValues.listError === null &&
    faceValues.rowErrors.every(value => value === null)

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    setIsSubmitted(true)

    if (!isValid) {
      setInvalidSubmits(current => current + 1)

      return
    }

    onSubmit({
      name: name.trim(),
      slug: slug.trim(),
      descriptionHtml,
      searchName: searchName.trim(),
      altNames: splitAltNames(altNames),
      faceValues: toFaceValueInputs(faceValueRows),
      images: pendingImages.map(({ image, file }) => ({
        file,
        alt: image.alt ?? '',
        volumesMl: [],
        shades: [],
        hidden: image.hidden ?? false,
      })),
    } satisfies IAdminCertificateDesignValues)
  }

  return (
    <div className={clsx(styles.container, className)}>
      <form ref={formRef} className={styles.form} noValidate={true} onSubmit={handleSubmit}>
        {/* Только просмотр: весь набор полей отключается разом, без своего disabled у каждого. */}
        <fieldset className={styles.fields} disabled={isReadOnly}>
          <Input
            label="Название"
            value={name}
            maxLength={NAME_MAX_LENGTH}
            required={true}
            error={isSubmitted ? errors.name : null}
            onChange={next => {
              setName(next)

              if (!isSlugTouched) {
                setSlug(slugify(next))
              }
            }}
          />

          <Input
            label="Адрес (slug)"
            value={slug}
            maxLength={SLUG_MAX_LENGTH}
            required={true}
            hint="Часть ссылки на дизайн: /catalog/podarochnyj-sertifikat"
            error={isSubmitted ? errors.slug : null}
            onChange={next => {
              setIsSlugTouched(true)
              setSlug(next)
            }}
          />

          <Input
            label="Название для поиска"
            value={searchName}
            maxLength={SEARCH_NAME_MAX_LENGTH}
            placeholder="Подарочный сертификат Sululu"
            hint="Необязательно. Встаёт в заголовок страницы в Google вместо полного названия. Пусто - название дизайна."
            error={isSubmitted ? errors.searchName : null}
            onChange={setSearchName}
          />

          <Input
            label="Как ещё называют"
            value={altNames}
            placeholder="сертификат на подарок"
            hint="Необязательно. До трёх коротких названий через запятую - только те, которыми дизайн действительно ищут."
            error={isSubmitted ? errors.altNames : null}
            onChange={setAltNames}
          />

          <AdminFaceValuesEditor
            rows={faceValueRows}
            rowErrors={isSubmitted ? faceValues.rowErrors : []}
            error={isSubmitted ? faceValues.listError : null}
            onChange={setFaceValueRows}
          />

          <RichTextEditor
            label="Описание"
            value={descriptionHtml}
            maxLength={DESCRIPTION_MAX_LENGTH}
            error={isSubmitted ? errors.description : null}
            onChange={setDescriptionHtml}
          />

          {error !== undefined && error !== null && (
            <Alert tone="danger" title="Не получилось сохранить">
              {error}
            </Alert>
          )}
        </fieldset>

        <div className={styles.formActions}>
          {!isReadOnly && (
            <Button isFullWidth="mobile" type="submit" isLoading={isSubmitting}>
              {design === undefined ? 'Создать дизайн' : 'Сохранить'}
            </Button>
          )}
          {footer}
        </div>
      </form>

      {design === undefined && !isReadOnly && (
        <AdminProductGallery
          className={styles.mediaPanel}
          images={pendingImages.map(({ image }) => image)}
          variants={[]}
          productName={name}
          isBusy={isSubmitting}
          hint="Фото загрузятся вместе с дизайном."
          onChange={next => {
            setPendingImages(current =>
              next.flatMap(image => {
                const file = current.find(item => item.image.id === image.id)?.file

                return file === undefined ? [] : [{ image, file }]
              })
            )
          }}
          onAdd={uploads => {
            // Вне апдейтера: в StrictMode он вызывается дважды, а URL и id нужны по одному.
            const start = pendingImages.length
            const added = uploads.map((upload, index): IPendingImage => {
              const url = URL.createObjectURL(upload.file)
              previewUrls.current.add(url)
              nextPendingId += 1

              return {
                file: upload.file,
                image: {
                  id: `pending-${nextPendingId}`,
                  url,
                  alt: null,
                  sortOrder: start + index,
                  isPrimary: start + index === 0,
                  volumesMl: [],
                  shades: [],
                  hidden: upload.hidden,
                },
              }
            })

            setPendingImages(current => [...current, ...added])
          }}
          onDelete={removed => {
            URL.revokeObjectURL(removed.url)
            previewUrls.current.delete(removed.url)
            setPendingImages(current =>
              current
                .filter(item => item.image.id !== removed.id)
                .map((item, index) => ({
                  ...item,
                  image: { ...item.image, sortOrder: index, isPrimary: index === 0 },
                }))
            )
          }}
        />
      )}

      {isReadOnly && images !== undefined && (
        <section className={clsx(styles.mediaPanel, styles.readOnlyGallery)}>
          <Heading level={2} size="sm">
            Фотографии
          </Heading>
          {images.length === 0 ? (
            <p className={styles.readOnlyEmpty}>Фотографий нет</p>
          ) : (
            <ul className={styles.readOnlyList}>
              {images.map(image => (
                <li key={image.id} className={styles.readOnlyItem}>
                  <AppImage
                    className={styles.readOnlyImage}
                    image={{ src: image.url, alt: image.alt ?? name }}
                    sizes={{ fb: '160px' }}
                    fill={true}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!isReadOnly &&
        design !== undefined &&
        images !== undefined &&
        onImagesUpload !== undefined &&
        onImageDelete !== undefined && (
          <AdminProductGallery
            className={styles.mediaPanel}
            images={images}
            variants={[]}
            productName={name}
            isBusy={isImageBusy}
            error={imageError}
            onChange={next => {
              onImagesArrange?.(toArrangement(next))
            }}
            onAdd={onImagesUpload}
            onDelete={onImageDelete}
          />
        )}
    </div>
  )
}
