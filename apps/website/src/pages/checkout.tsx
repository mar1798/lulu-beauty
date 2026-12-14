import React, { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { mutate as globalMutate } from 'swr'
import type { IOrder } from 'widgets/types'
import { Alert, AppLink, Button, Text, formatPrice } from 'widgets/atoms'
import { EmptyState, PromoCodeField } from 'widgets/molecules'
import { CheckoutForm, CheckoutPanel, ProductPicker } from 'widgets/organisms'
import { ITEM_FORMS, orderNumber } from 'widgets/molecules'
import { useToast } from 'widgets/contexts'
import { formatDate, pluralize } from 'widgets/utils'
import { CartTemplate } from 'widgets/templates'
import { SiteLayout } from '@/layouts/SiteLayout'
import { CartTree, Decor, Snowfall } from '@/seasonal/NewYear'
import { EditableOrderNotice } from '@/components/EditableOrderNotice'
import * as styles from '@/styles/layout.css'
import { useAuth } from '@/contexts/AuthContext'
import { useCart } from '@/contexts/CartContext'
import { useProductSearch } from '@/hooks/useProductSearch'
import {
  linesOfVariants,
  useCheckoutCertificateConfirm,
  useDiscountLossConfirm,
} from '@/hooks/useDiscountLossConfirm'
import { isApiError, messageForError } from '@/services/apiErrors'
import { addMyOrderItem, checkout, getMyOrder } from '@/services/endpoints/orders'
import { isMyCertificatesKey, isOrdersKey, isPromoCodesKey } from '@/services/swrKeys'
import { normalizeCodeInput, usePromoCode } from '@/hooks/usePromoCode'
import { checkoutAmounts, isCertificateShaped } from '@/utils/promoCodeCheck'
import { promoCodeSummary, usePromoCodeOptions } from '@/hooks/usePromoCodeOptions'
import { useLoginHref } from '@/hooks/useLoginHref'
import { useCycleExpiryRefresh } from '@/hooks/useCycleExpiryRefresh'

/**
 * Оформление заявки.
 *
 * После успеха бэкенд забирает позиции из корзины в заявку, поэтому корзина
 * перезагружается — иначе счётчик в шапке остался бы висеть. Список заявок
 * тоже ревалидируется, чтобы новая заявка была видна на `/orders` сразу.
 *
 * Количество правится здесь же степперами (удаление — только в корзине, см.
 * `CheckoutPanel`). Перед отправкой ждём `settled()`: количество применяется
 * оптимистично, а `checkout` идёт мимо очереди изменений корзины — иначе `+`
 * и сразу «Отправить» дали бы заявку прежнего состава.
 *
 * Забытый товар добавляется здесь же — тем же `ProductPicker`, что и в уже
 * поданной заявке. Разница только в получателе: до отправки товар кладётся в
 * корзину (заявки ещё нет), после — прямо в заявку (`POST /orders/{id}/items`),
 * не создавая вторую. Экран успеха поэтому не тупик: подборщик остаётся на
 * нём, пока бэкенд считает заявку правимой (`isEditable`), — вспоминают
 * забытое чаще всего ровно после отправки, и уводить за этим на `/orders/[id]`
 * значит терять только что поданную заявку из виду.
 */
/** Номер поданной заявки в адресе — чтобы экран успеха пережил перезагрузку. */
const ORDER_PARAM = 'order'

/** Что дали акции: по строке на скидку и подарок; если ни того ни другого - названия акций. */
const promotionLines = (order: IOrder): string[] => {
  const lines = [
    ...order.promotions
      .filter(entry => entry.discountCents > 0)
      .map(entry => `${entry.title}: скидка ${formatPrice(entry.discountCents)}`),
    ...order.gifts.map(gift => `Подарок: ${gift.title}`),
  ]

  return lines.length > 0 ? lines : order.promotions.map(entry => entry.title)
}

const CheckoutPage: React.FC = () => {
  const router = useRouter()
  const { user, isLoading: isAuthLoading } = useAuth()
  const loginHref = useLoginHref()
  const { cart, isLoading, error: cartError, reload, addItem, updateItem, settled } = useCart()
  const userId = user?.id ?? null
  const { notify } = useToast()
  const search = useProductSearch()
  // Дедлайн прошёл, пока страница открыта, — перечитать сбор и корзину, чтобы
  // «Оформить» погасла сразу, а не ответила 409.
  useCycleExpiryRefresh(cart?.cycleDeadlineAt ?? null)

  /*
    Промокод: проверка и суммы - с сервера (`POST /cart/promo-code/check`), перепроверка при
    любой правке состава. Подпись - объёмы с количествами: от них зависят условия кода.
  */
  const promo = usePromoCode(
    cart?.items.map(item => `${item.variantId}:${item.quantity}`).join(',') ?? '',
    settled
  )
  const codeOptions = usePromoCodeOptions(userId)
  const appliedCode = promo.applied
  const appliedCertificate = promo.certificate
  /*
    Суммы экрана: с сертификатом акции корзины не действуют, остаётся только промокод, а
    «К переводу» - то, что не покроет сертификат. Настоящее число сервер считает при отправке.
  */
  const amounts =
    cart === null
      ? null
      : checkoutAmounts(cart.totalCents, cart.promotions, appliedCode, appliedCertificate)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [order, setOrder] = useState<IOrder | null>(null)
  const confirmDiscountLoss = useDiscountLossConfirm()
  const confirmCertificate = useCheckoutCertificateConfirm()

  /*
    Сертификат в слот кладут после предупреждения: акции корзины с ним не действуют
    (`checkoutAmounts`). Спрашиваем, только когда в слоте сертификата пусто и код им
    выглядит - замена одного сертификата другим ничего нового не снимает.
  */
  const applyCode = async (code?: string): Promise<void> => {
    const normalized = normalizeCodeInput(code ?? promo.value)

    if (
      cart !== null &&
      appliedCertificate === null &&
      isCertificateShaped(normalized) &&
      !(await confirmCertificate(cart.promotions))
    ) {
      return
    }

    await promo.apply(code)
  }
  /** Идёт добавление: подборщик блокируется целиком, чтобы не задвоить товар. */
  const [isAdding, setIsAdding] = useState(false)

  /*
    Экран успеха держался только в памяти: webview Telegram перезагружает страницу
    при возврате, и вместо «Заявка принята» человек видел «Оформлять нечего» — и мог
    решить, что заявка не ушла. Поэтому после отправки номер уезжает в адрес, а
    при загрузке с ним заявка перечитывается.
  */
  const orderParam = router.isReady ? router.query[ORDER_PARAM] : undefined
  const restoringId = typeof orderParam === 'string' && order === null ? orderParam : null
  const restoredId = useRef<string | null>(null)
  const [failedRestoreId, setFailedRestoreId] = useState<string | null>(null)
  const isRestoring = restoringId !== null && failedRestoreId !== restoringId

  useEffect(() => {
    if (restoringId === null || user === null || restoredId.current === restoringId) {
      return
    }

    restoredId.current = restoringId

    getMyOrder(restoringId)
      .then(setOrder)
      .catch(() => {
        // Заявки нет или она чужая — просто остаёмся на оформлении.
        setFailedRestoreId(restoringId)
      })
  }, [restoringId, user])

  const handleAdd = async (variantId: string): Promise<void> => {
    setIsAdding(true)

    const result = await addItem(variantId)

    setIsAdding(false)

    notify(
      result.ok
        ? { tone: 'success', title: 'Товар добавлен' }
        : { tone: 'danger', title: 'Не получилось', description: result.error ?? undefined }
    )
  }

  /**
   * Правка количества до отправки.
   *
   * Экран оформления ошибку корзины нигде не показывает (`error` под формой —
   * про саму отправку), поэтому осечка уходит тостом, как и у дозаказа. Число
   * при этом откатывается само: откат оптимистичного слепка делает
   * `CartContext`.
   */
  const handleQuantityChange = async (variantId: string, quantity: number): Promise<void> => {
    const result = await updateItem(variantId, quantity)

    if (!result.ok) {
      notify({
        tone: 'danger',
        title: 'Количество не изменилось',
        description: result.error ?? undefined,
      })
    }
  }

  /**
   * Добавление в уже поданную заявку — с экрана успеха.
   *
   * Ручка возвращает заявку целиком, поэтому состав и номер на экране берутся
   * из ответа: количество позиций пересчитывает сервер (объём, который в
   * заявке уже есть, сливается со своей строкой, а не заводит вторую).
   */
  const handleAddToOrder = async (current: IOrder, variantId: string): Promise<void> => {
    // Скидку на заявку, открытую заново, магазин мог дать, пока экран висел.
    const edits = [{ variantId, quantity: 1 }]

    if (!(await confirmDiscountLoss(current, linesOfVariants(current, [variantId]), edits))) {
      return
    }

    setIsAdding(true)

    try {
      setOrder(await addMyOrderItem(current.id, current.revision, variantId))
      // Список заявок показывает состав — там та же заявка уже другая.
      void globalMutate(isOrdersKey)
      // Сертификат следует за суммой заявки: остаток на /promocodes меняется.
      void globalMutate(isPromoCodesKey)
      void globalMutate(isMyCertificatesKey)
      notify({ tone: 'success', title: 'Товар добавлен в заявку' })
    } catch (cause: unknown) {
      notify({
        tone: 'danger',
        title: 'Не получилось',
        description: messageForError(cause, 'order.item.add'),
      })

      // Магазин успел поменять заявку: берём свежую, иначе повтор упрётся в тот же отказ.
      if (isApiError(cause) && cause.code === 'order_changed') {
        setOrder(await getMyOrder(current.id).catch(() => current))
      }
    } finally {
      setIsAdding(false)
    }
  }

  const handleSubmit = async (note: string | null): Promise<void> => {
    setIsSubmitting(true)
    setError(null)

    try {
      // Сервер снимает заявку с корзины — сперва пусть корзина догонит экран.
      await settled()

      const placed = await checkout(
        note ?? undefined,
        appliedCode?.code.code,
        appliedCertificate?.certificate.code
      )

      setOrder(placed)
      void router.replace(
        { pathname: router.pathname, query: { [ORDER_PARAM]: placed.id } },
        undefined,
        { shallow: true, scroll: false }
      )
      await reload()

      if (user !== null) {
        // Все страницы списка: новая заявка встаёт первой и сдвигает остальные.
        void globalMutate(isOrdersKey)
        // Код ушёл в резерв заявки: список «Промокоды» и подсказки читаются заново.
        void globalMutate(isPromoCodesKey)
        // Сертификат ушёл в резерв заявки: остаток на «Промокодах» читается заново.
        void globalMutate(isMyCertificatesKey)
      }
      promo.remove()
      promo.removeCertificate()
    } catch (cause: unknown) {
      const message = messageForError(cause, 'checkout')

      setError(message)

      // Отказ из-за кода: он больше не годится, и повторная отправка с ним упёрлась бы в то же.
      if (isApiError(cause) && cause.code.startsWith('promo_code_')) {
        promo.remove()
      }
      // Так же с сертификатом: он закончился, истёк или заявка уже оплачена им.
      if (isApiError(cause) && cause.code.startsWith('certificate_')) {
        promo.removeCertificate()
      }
      // Дублируем тостом: на телефоне форма длинная, и ошибка у кнопки может
      // оказаться под клавиатурой.
      notify({ tone: 'danger', title: 'Заявка не оформилась', description: message })
    } finally {
      setIsSubmitting(false)
    }
  }

  const content = (): React.ReactNode => {
    if (order !== null) {
      // У отменённой заявки праздничный снег и подарок неуместны.
      const isFestive =
        order.status !== 'CANCELLED_BY_CUSTOMER' && order.status !== 'CANCELLED_BY_OWNER'
      return (
        <>
          {/*
            Новогодняя группа: снег фоном, подарок, номер и врезка. Экран успеха рисуется только
            после отправки (или перечитывания заявки по адресу), то есть на клиенте и после
            гидрации: `Decor` встаёт в том же рендере, что и сама заявка, с размерами в атрибутах,
            поэтому резерв места не нужен. Вне сезона `.ny-success` - `display: contents`
            (`seasonal/newyear.css`), раскладка та же, что без обёртки.
          */}
          <div className="ny-success">
            {isFestive && <Snowfall />}
            {isFestive && <Decor name="gift-box" size={160} className="ny-decor--success" />}

            {/*
              Номер над врезкой, а не под ней: это опознавательный знак заявки —
              по нему её называют владельцу, — и искать его после абзаца про
              подтверждение значит читать абзац целиком.

              `items.length` — число позиций, а не штук: складывать количества
              здесь незачем.
            */}
            <Text tone="secondary">
              {`Номер заявки: ${orderNumber(order.id)} · ${pluralize(order.items.length, ITEM_FORMS)}`}
            </Text>

            <Alert tone="success" title="Заявка принята">
              Мы её получили. После закрытия сбора подтвердим заявку - уведомление придёт в
              Telegram, а о выдаче договоримся лично.
              {order.isEditable && (
                <>
                  {' Пока сбор открыт, заявку можно дополнить - добавьте товар прямо здесь или на '}
                  <AppLink href={`/orders/${order.id}`} className={styles.alertLink}>
                    странице заявки
                  </AppLink>
                  {', второй заявки для этого не нужно.'}
                </>
              )}
            </Alert>
          </div>

          {/* Что дали акции: подарки кладёт владелец вместе с товарами, скидка уже в сумме заявки. */}
          {(order.gifts.length > 0 || order.promotions.length > 0) && (
            <Alert tone="info" title="Акции в вашей заявке">
              {/* Списком, а не строкой через точку: по пункту на скидку и подарок. */}
              <ul className={styles.alertList}>
                {promotionLines(order).map((line, index) => (
                  // Строки могут совпасть (два одинаковых подарка), поэтому ключ с индексом.
                  // eslint-disable-next-line react/no-array-index-key
                  <li key={`${index}-${line}`}>{line}</li>
                ))}
              </ul>
            </Alert>
          )}

          {/*
            Правимость решает бэкенд: между отправкой и этим кадром сбор мог
            закрыться, а владелец — подтвердить заявку. Обещать добавление,
            которое вернёт 409, хуже, чем не обещать его вовсе.
          */}
          {order.isEditable && (
            <ProductPicker
              query={search.query}
              onQueryChange={search.setQuery}
              products={search.products}
              isSearching={search.isSearching}
              error={search.error}
              addedVariantIds={order.items
                .map(item => item.variantId)
                .filter((variantId): variantId is string => variantId !== null)}
              onAdd={variantId => {
                void handleAddToOrder(order, variantId)
              }}
              isBusy={isAdding}
              label="Забыли что-то? Добавьте в эту же заявку"
              className={styles.flushPicker}
            />
          )}

          <div className={styles.actions}>
            <Button link={{ href: `/orders/${order.id}` }} isFullWidth="mobile">
              Открыть заявку
            </Button>

            <Button link={{ href: '/catalog' }} variant="secondary" isFullWidth="mobile">
              Вернуться в каталог
            </Button>
          </div>
        </>
      )
    }

    const isCartLoading = isAuthLoading || (user !== null && isLoading) || isRestoring

    if (user === null && !isAuthLoading) {
      return (
        <EmptyState
          title="Нужен вход"
          description={
            /*
              Гостевая корзина лежит в браузере и переедет в аккаунт сразу после
              входа (`CartContext`) — об этом и говорим, иначе вход читается как
              «начинать заново».
            */
            cart !== null && cart.items.length > 0
              ? 'Заявка оформляется на аккаунт через Telegram - туда придёт подтверждение. Корзина никуда не денется: после входа она перенесётся в аккаунт.'
              : 'Заявка оформляется на аккаунт - в привязанный к нему чат придёт подтверждение'
          }
          action={
            <Button link={{ href: loginHref }} isFullWidth="mobile">
              Войти
            </Button>
          }
        />
      )
    }

    if (!isCartLoading && (cart === null || cart.items.length === 0)) {
      return (
        <EmptyState
          title="Оформлять нечего"
          /*
            Пустота после входа бывает объяснимой: перенос гостевой корзины не
            удался или корзина прошлого сбора уехала в избранное. Тогда сказать
            нужно именно это, а не «соберите заново» (`CartContext`, `mergeError`).
          */
          description={cartError ?? 'Соберите корзину - и возвращайтесь сюда'}
          action={
            <Button link={{ href: '/catalog' }} isFullWidth="mobile">
              В каталог
            </Button>
          }
        />
      )
    }

    if (!isCartLoading && cart !== null && cart.cycleId === null) {
      return (
        <Alert tone="warning" title="Приём заявок закрыт">
          Сейчас нет открытого сбора. Корзина сохранится до следующего.
        </Alert>
      )
    }

    /*
      Пока корзина грузится, и состав, и форма рисуются скелетонами в своих же
      раскладках: спиннер сменился бы содержимым другой высоты, и страница
      дёрнулась бы.
    */
    return (
      <>
        {/* Врезка над составом: решение «добавить в открытую заявку» принимают
            до отправки, а не после. */}
        <EditableOrderNotice />

        <CheckoutPanel
          // Акции с учётом кода, если он принят: подарки и суммы - ответ его проверки.
          cart={
            cart !== null &&
            amounts !== null &&
            (appliedCode !== null || appliedCertificate !== null)
              ? { ...cart, promotions: amounts.promotions }
              : cart
          }
          buildProductHref={slug => `/catalog/${slug}`}
          cartHref="/cart"
          isLoading={isCartLoading}
          code={
            appliedCode === null ? null : { code: appliedCode.code.code, gifts: appliedCode.gifts }
          }
          /*
            Степперы замирают только под отправкой: под собственный запрос
            гасить их нельзя — быстрые нажатия должны складываться.
          */
          isBusy={isSubmitting}
          onQuantityChange={(variantId, quantity) => {
            void handleQuantityChange(variantId, quantity)
          }}
          addItem={
            <ProductPicker
              query={search.query}
              onQueryChange={search.setQuery}
              products={search.products}
              isSearching={search.isSearching}
              error={search.error}
              addedVariantIds={cart?.items.map(item => item.variantId) ?? []}
              addedLabel="Уже в корзине"
              onAdd={variantId => {
                void handleAdd(variantId)
              }}
              isBusy={isAdding || isSubmitting}
              label="Проверьте - возможно, вы что-то забыли"
              hint="Найденный товар попадёт в корзину и уйдёт в эту же заявку"
            />
          }
          form={
            <CheckoutForm
              totalCents={cart?.totalCents ?? 0}
              itemCount={cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0}
              promotions={amounts?.promotions ?? cart?.promotions}
              certificate={
                appliedCertificate === null || amounts === null
                  ? null
                  : {
                      code: appliedCertificate.certificate.code,
                      amountCents: amounts.certificateCents,
                    }
              }
              transferCents={amounts?.transferCents}
              code={
                appliedCode === null
                  ? null
                  : { code: appliedCode.code.code, discountCents: appliedCode.discountCents }
              }
              buildPromotionHref={slug => `/promotions/${slug}`}
              promoCode={
                <PromoCodeField
                  value={promo.value}
                  onChange={promo.setValue}
                  onApply={() => {
                    void applyCode()
                  }}
                  applied={
                    appliedCode === null
                      ? null
                      : {
                          code: appliedCode.code.code,
                          discountCents: appliedCode.discountCents,
                          description: promoCodeSummary(appliedCode.code),
                        }
                  }
                  onRemove={promo.remove}
                  appliedCertificate={
                    appliedCertificate === null || amounts === null
                      ? null
                      : {
                          code: appliedCertificate.certificate.code,
                          amountCents: amounts.certificateCents,
                          description: `Действует до ${formatDate(appliedCertificate.certificate.validUntil)}`,
                        }
                  }
                  onRemoveCertificate={promo.removeCertificate}
                  isChecking={promo.isChecking}
                  error={promo.error}
                  options={codeOptions}
                  onPickOption={code => {
                    void applyCode(code)
                  }}
                  // Ссылка - к своим кодам; когда применить нечего, она ведёт в пустоту.
                  allCodesHref={codeOptions.length > 0 ? '/promocodes' : undefined}
                  disabled={isSubmitting}
                />
              }
              deadlineAt={cart?.cycleDeadlineAt ?? null}
              isLoading={isCartLoading}
              isSubmitting={isSubmitting}
              error={error}
              onSubmit={note => {
                void handleSubmit(note)
              }}
            />
          }
        />

        {/* Ёлка под панелью - на узком экране, где у заголовка ей нет места (с `lg` скрыта). */}
        {cart !== null && cart.items.length > 0 && <CartTree placement="below" />}
      </>
    )
  }

  /*
    Подпись шапки: до отправки — про состав и комментарий, после — про то, что
    заявка ещё открыта для правок. Молчать на экране успеха значило бы прятать
    главное: подать вторую заявку взамен дополнения — самая дорогая ошибка,
    потому что сводит их владелец руками.
  */
  const orderSummary = (): string | undefined => {
    if (order === null) {
      return 'Проверьте состав и добавьте комментарий, если он нужен'
    }

    return order.isEditable
      ? 'Пока сбор открыт и заявка не подтверждена, в неё можно добавить товар - новая заявка не нужна'
      : undefined
  }

  return (
    <SiteLayout>
      <Head>
        <title>Оформление заявки - Sululu</title>
        <meta name="robots" content="noindex" />
      </Head>

      <CartTemplate
        title={order === null ? 'Оформление заявки' : 'Заявка отправлена'}
        summary={orderSummary()}
        /*
          Ёлка с подарками, как в корзине: только на самой форме. У экрана успеха свой снег и
          подарок, а «Нужен вход» и «Оформлять нечего» - не повод для праздника. Слой места
          не занимает, так что появление после ответа по корзине страницу не двигает.
        */
        decor={
          order === null && cart !== null && cart.items.length > 0 ? (
            <CartTree placement="head" />
          ) : undefined
        }
      >
        {content()}
      </CartTemplate>
    </SiteLayout>
  )
}

export default CheckoutPage
