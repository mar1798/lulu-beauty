import type {
  IAdminCertificate,
  IAdminCertificateGrantValues,
  IAdminCertificatePage,
  MyCertificateState,
  ICertificateDesign,
  ICertificateDesignCreate,
  ICertificateDesignUpdate,
  IMyCertificate,
  ICertificateBoxes,
  ICertificateTemplate,
  IPublicCertificate,
} from 'widgets/types'
import { api, download, type IDownload } from '../api'

/**
 * Подарочные сертификаты. Публичный список - для витрины, остальное - админка
 * (`/admin/certificates/designs`, только владелец). Параметры - camelCase.
 *
 * Фото дизайна - те же картинки товара: загрузка, порядок и удаление идут через
 * `uploadProductImage`, `arrangeProductImages` и `deleteProductImage` из `admin.ts`
 * (id дизайна - это id товара), здесь их нет.
 */

/** Дизайны в продаже, с номиналами. Без авторизации - доступно и из `getStaticProps`. */
export const listCertificates = (): Promise<IPublicCertificate[]> => api.get('/certificates')

/**
 * Сертификаты покупателя, купленные и подаренные магазином: действующие, потраченные,
 * истёкшие и отозванные, новые выше. Нужен вход; от переключателя витрины не зависит.
 */
export const listMyCertificates = (): Promise<IMyCertificate[]> => api.get('/me/certificates')

/** Все дизайны; с `includeDeleted` - и архивные. */
export const listCertificateDesigns = (includeDeleted = false): Promise<ICertificateDesign[]> =>
  api.get('/admin/certificates/designs', { query: { includeDeleted } })

/** Один дизайн; с `includeDeleted` отдаётся и архивный (карточка только на просмотр). */
export const getCertificateDesign = (
  id: string,
  includeDeleted = false
): Promise<ICertificateDesign> =>
  api.get(`/admin/certificates/designs/${encodeURIComponent(id)}`, { query: { includeDeleted } })

export const createCertificateDesign = (
  payload: ICertificateDesignCreate
): Promise<ICertificateDesign> => api.post('/admin/certificates/designs', { body: payload })

export const updateCertificateDesign = (
  id: string,
  payload: ICertificateDesignUpdate
): Promise<ICertificateDesign> =>
  api.patch(`/admin/certificates/designs/${encodeURIComponent(id)}`, { body: payload })

/** В архив (мягкое удаление): ответ пустой, 204. */
export const archiveCertificateDesign = (id: string): Promise<void> =>
  api.remove(`/admin/certificates/designs/${encodeURIComponent(id)}`)

export const restoreCertificateDesign = (id: string): Promise<ICertificateDesign> =>
  api.post(`/admin/certificates/designs/${encodeURIComponent(id)}/restore`)

export interface IAdminCertificateListParams {
  state?: MyCertificateState
  /** Часть имени или телефона покупателя. */
  buyer?: string
  /** Код целиком (в любой записи) или его часть. */
  code?: string
  page?: number
  pageSize?: number
}

/**
 * Реестр выпущенных сертификатов, новые выше. `summary` в ответе - по всему реестру,
 * а не по выбранным фильтрам.
 */
export const listAdminCertificates = (
  params: IAdminCertificateListParams = {}
): Promise<IAdminCertificatePage> =>
  api.get('/admin/certificates', {
    query: {
      state: params.state,
      buyer: params.buyer,
      code: params.code,
      page: params.page,
      pageSize: params.pageSize,
    },
  })

/**
 * Выдать новый код в подарок, без заявки. Повтор с тем же `requestId` вернёт уже
 * выданный сертификат, что бы ни было в остальных полях.
 */
export const grantCertificate = (
  payload: IAdminCertificateGrantValues & { requestId: string }
): Promise<IAdminCertificate> => api.post('/admin/certificates', { body: payload })

/**
 * Отозвать. Идемпотентно. Частично потраченный бэкенд отзывает только с `remainder`:
 * без него - `409 certificate_partially_used`, и страница спрашивает отдельно.
 */
export const revokeCertificate = (id: string, remainder = false): Promise<IAdminCertificate> =>
  api.post(`/admin/certificates/${encodeURIComponent(id)}/revoke`, { body: { remainder } })

/** Сертификат действует до конца `validUntil` (`YYYY-MM-DD`, день магазина). */
export const extendCertificate = (id: string, validUntil: string): Promise<IAdminCertificate> =>
  api.post(`/admin/certificates/${encodeURIComponent(id)}/extend`, { body: { validUntil } })

/**
 * PDF сертификата для печати. Собирается на лету и не хранится; скачивается запросом
 * через прокси (токен берётся из cookie), а не ссылкой. Чужой или несуществующий id -
 * `404 certificate_not_found`, дизайн без шаблона - `404 certificate_pdf_unavailable`.
 */
export const downloadMyCertificatePdf = (id: string): Promise<IDownload> =>
  download(`/me/certificates/${encodeURIComponent(id)}/pdf`)

const templatePath = (designId: string): string =>
  `/admin/certificates/designs/${encodeURIComponent(designId)}/template`

/** Шаблон PDF дизайна; `404 template_not_found`, пока картинку не загрузили. */
export const getCertificateTemplate = (designId: string): Promise<ICertificateTemplate> =>
  api.get(templatePath(designId))

/**
 * Загружает картинку шаблона или заменяет её. У первой загрузки рамки стандартные,
 * при замене остаются прежними (доли картинки).
 */
export const uploadCertificateTemplate = (
  designId: string,
  file: File
): Promise<ICertificateTemplate> => {
  const body = new FormData()

  body.append('file', file)

  return api.put(templatePath(designId), { body })
}

/** Сохраняет сразу все три рамки: `code`, `faceValue`, `expiry`. */
export const saveCertificateTemplateBoxes = (
  designId: string,
  boxes: ICertificateBoxes
): Promise<ICertificateTemplate> => api.put(`${templatePath(designId)}/boxes`, { body: boxes })

export const deleteCertificateTemplate = (designId: string): Promise<void> =>
  api.remove(templatePath(designId))

/** Пример PDF с кодом `GIFT-XXXX-XXXX`; блоб, как у выгрузок. */
export const downloadCertificatePreview = (designId: string): Promise<IDownload> =>
  download(`/admin/certificates/designs/${encodeURIComponent(designId)}/preview.pdf`)
