import { useCallback, useEffect, useRef, useState } from 'react'
import type { IPromoCodeCheck } from 'widgets/types'
import { messageForError } from '@/services/apiErrors'
import { checkPromoCode } from '@/services/endpoints/cart'
import {
  type ICertificateCodeCheck,
  type IPromoCheck,
  isCertificateCheck,
  isPromoCheck,
} from '@/utils/promoCodeCheck'

/**
 * Промокод и сертификат на оформлении: ввод, проверка сервером и перепроверка при правке
 * корзины.
 *
 * Поле одно, а слотов два: что ввели, говорит ответ проверки (`kind`). Промокод встаёт в
 * `applied`, сертификат - в `certificate`, и оба держатся разом (один и один); новый код
 * своего вида заменяет прежний. Перепроверка и «Убрать» работают с каждым слотом отдельно.
 *
 * Хук ничего не считает - скидку, подарки и «к оплате» отдаёт `POST /cart/promo-code/check`,
 * и принятый ответ хранится целиком (`applied`). Код резервируется не здесь, а самим
 * оформлением: до отправки заявки он только проверен.
 *
 * Условия кода зависят от состава корзины (порог суммы, штук, нужный товар), поэтому
 * при её изменении принятый код проверяется заново, не дожидаясь отправки: иначе человек
 * видел бы скидку, которую заявка уже не даст, и узнавал об этом отказом оформления.
 * Не прошёл - код снимается, а причина остаётся в `error`. `signature` - любая строка,
 * меняющаяся вместе с составом (объёмы и количества); `waitForCart` - ожидание, пока
 * корзина на сервере догонит экран (оптимистичные правки уходят очередью): ждёт и перепроверка,
 * и сам `apply`, а правка корзины во время его ожидания или проверки не отменяет его, а
 * повторяет проверку по новому составу.
 */

export interface IPromoCodeState {
  value: string
  setValue: (value: string) => void
  /** Принятый сервером промокод с суммами; `null` - кода нет. */
  applied: IPromoCheck | null
  /** Принятый сертификат (сколько покроет сейчас); `null` - сертификата нет. */
  certificate: ICertificateCodeCheck | null
  isChecking: boolean
  error: string | null
  /** Проверить введённый код или переданный (из списка «Ваши промокоды»). */
  apply: (code?: string) => Promise<void>
  /** Убрать промокод; сертификат остаётся. */
  remove: () => void
  /** Снять сертификат; промокод остаётся. */
  removeCertificate: () => void
}

/** Исход проверки: принят, отказан сервером или вытеснен более новой проверкой. */
type CheckOutcome =
  { kind: 'ok'; result: IPromoCodeCheck } | { kind: 'refused' } | { kind: 'stale' }

/** Регистр и края не важны человеку - и серверу, но показываем код так, как его выдали. */
export const normalizeCodeInput = (value: string): string => value.trim().toUpperCase()

export const usePromoCode = (
  signature: string,
  waitForCart: () => Promise<void>
): IPromoCodeState => {
  const [value, setValue] = useState('')
  const [applied, setApplied] = useState<IPromoCheck | null>(null)
  const [certificate, setCertificate] = useState<ICertificateCodeCheck | null>(null)
  const [isChecking, setIsChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Номер последней проверки: ответ запоздавшей перекрывать новую не должен. */
  const attempt = useRef(0)
  /**
   * Последнее намерение: правка состава, «Применить» или «Убрать». Перепроверка, которая
   * ждёт корзину, после ожидания проверяет, что оно не сменилось: иначе она вернула бы
   * снятый код или вытеснила бы выбранный человеком.
   */
  const intent = useRef(0)
  /** Выбор человека: «Применить» или «Убрать». Правка состава его не меняет. */
  const choice = useRef(0)
  /** Счётчик правок состава корзины: `apply` по нему понимает, что ответ устарел. */
  const cartVersion = useRef(0)
  /** Выбор, чей `apply` ещё идёт (0 - никакой): перепроверка принятого кода ему не мешает. */
  const pending = useRef(0)
  const waitRef = useRef(waitForCart)

  useEffect(() => {
    waitRef.current = waitForCart
  }, [waitForCart])

  /**
   * Коды принятых слотов и пометки «ждёт перепроверки по новой корзине»: пометка снимается,
   * только когда проверка слота дошла до конца (принят или отказан) или слот убран. Так
   * «Убрать» одного слота или «Применить» посреди перепроверки не оставляют второй слот
   * со старыми суммами. Обновляются сразу вместе с состоянием, а не после рендера.
   */
  const slotCodes = useRef<{ promo: string | null; cert: string | null }>({
    promo: null,
    cert: null,
  })
  const dirty = useRef({ promo: false, cert: false })

  const clearPromo = useCallback((): void => {
    slotCodes.current.promo = null
    dirty.current.promo = false
    setApplied(null)
  }, [])

  const clearCertificate = useCallback((): void => {
    slotCodes.current.cert = null
    dirty.current.cert = false
    setCertificate(null)
  }, [])

  /** Принятый ответ - в слот своего вида; не похожий ни на один вид не принимается. */
  const place = useCallback((result: IPromoCodeCheck): void => {
    if (isPromoCheck(result)) {
      slotCodes.current.promo = result.code.code
      dirty.current.promo = false
      setApplied(result)
    } else if (isCertificateCheck(result)) {
      slotCodes.current.cert = result.certificate.code
      dirty.current.cert = false
      setCertificate(result)
    }
  }, [])

  /** `keepError` - вторая проверка подряд не стирает отказ первой. */
  const check = useCallback(async (code: string, keepError = false): Promise<CheckOutcome> => {
    const current = attempt.current + 1

    attempt.current = current
    setIsChecking(true)

    if (!keepError) {
      setError(null)
    }

    try {
      const result = await checkPromoCode(code)

      return current === attempt.current ? { kind: 'ok', result } : { kind: 'stale' }
    } catch (cause: unknown) {
      if (current === attempt.current) {
        setError(messageForError(cause, 'promoCode.check'))
      }

      return current === attempt.current ? { kind: 'refused' } : { kind: 'stale' }
    } finally {
      if (current === attempt.current) {
        setIsChecking(false)
      }
    }
  }, [])

  /**
   * Перепроверка слотов, помеченных грязными, по текущей корзине. Слоты идут по очереди:
   * проверка одна на всех (`attempt`), параллельные вытесняли бы друг друга. Новое намерение
   * (`intent`) обрывает прогон; тот, кто его обрывает, сам запускает прогон для оставшихся.
   */
  const recheckDirty = useCallback((): void => {
    if (!dirty.current.promo && !dirty.current.cert) {
      return
    }

    intent.current += 1

    const mine = intent.current

    void (async (): Promise<void> => {
      await waitRef.current()

      // За время ожидания код сняли, ввели другой или состав изменился ещё раз.
      if (intent.current !== mine) {
        return
      }

      let hasRefusal = false

      for (const key of ['promo', 'cert'] as const) {
        const code = slotCodes.current[key]

        if (!dirty.current[key]) {
          continue
        }

        if (code === null) {
          dirty.current[key] = false
          continue
        }

        const outcome = await check(code, hasRefusal)

        // Вытесненная проверка ничего не решает: актуальный ответ придёт от более новой.
        if (outcome.kind === 'stale' || intent.current !== mine) {
          return
        }

        if (outcome.kind === 'ok') {
          place(outcome.result)
        } else {
          // Отказ (`error` уже записан) снимает код: условия перестали выполняться.
          hasRefusal = true

          if (key === 'promo') {
            clearPromo()
          } else {
            clearCertificate()
          }
        }
      }
    })()
  }, [check, place, clearPromo, clearCertificate])

  const apply = useCallback(
    async (code?: string): Promise<void> => {
      const normalized = normalizeCodeInput(code ?? value)

      if (normalized === '') {
        return
      }

      setValue(normalized)
      intent.current += 1
      choice.current += 1

      const mine = choice.current

      pending.current = mine

      try {
        // Сперва корзина на сервере догоняет экран, иначе код проверится по составу до «+».
        // Правка корзины во время ожидания или проверки не отменяет выбор: ждём и проверяем
        // заново, уже по новому составу. Отменить его могут только «Убрать» и другой код.
        for (;;) {
          const version = cartVersion.current

          await waitRef.current()

          if (choice.current !== mine) {
            return
          }

          if (cartVersion.current !== version) {
            continue
          }

          const outcome = await check(normalized)

          if (choice.current !== mine || outcome.kind === 'stale') {
            return
          }

          if (cartVersion.current !== version) {
            continue
          }

          if (outcome.kind === 'ok') {
            place(outcome.result)
            setValue('')
          }

          return
        }
      } finally {
        if (pending.current === mine) {
          pending.current = 0
          // Второй слот, не дождавшийся перепроверки из-за «Применить», проверяется теперь.
          recheckDirty()
        }
      }
    },
    [check, place, recheckDirty, value]
  )

  /** Отмена всего, что в пути: ответы запоздавших проверок и ждущие «Применить» не оживут. */
  const cancelPending = useCallback((): void => {
    attempt.current += 1
    intent.current += 1
    choice.current += 1
    pending.current = 0
    setError(null)
    setIsChecking(false)
  }, [])

  const remove = useCallback((): void => {
    cancelPending()
    clearPromo()
    // Отмена оборвала перепроверку: оставшийся слот проверяется заново.
    recheckDirty()
  }, [cancelPending, clearPromo, recheckDirty])

  const removeCertificate = useCallback((): void => {
    cancelPending()
    clearCertificate()
    recheckDirty()
  }, [cancelPending, clearCertificate, recheckDirty])

  const lastSignature = useRef(signature)

  useEffect(() => {
    if (lastSignature.current === signature) {
      return
    }

    lastSignature.current = signature
    // Каждая правка состава - новое намерение: живой остаётся только последняя перепроверка.
    intent.current += 1
    cartVersion.current += 1
    dirty.current = {
      promo: slotCodes.current.promo !== null,
      cert: slotCodes.current.cert !== null,
    }

    // Идёт «Применить»: он сам дождётся корзины, а второй слот проверит по завершении.
    if (pending.current !== 0) {
      return
    }

    recheckDirty()
  }, [signature, recheckDirty])

  return {
    value,
    setValue,
    applied,
    certificate,
    isChecking,
    error,
    apply,
    remove,
    removeCertificate,
  }
}
