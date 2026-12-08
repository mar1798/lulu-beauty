import React from 'react'
import type { IInfoFact, IInfoSection } from 'widgets/types'
import { AppLink, Text } from 'widgets/atoms'
import { InfoPage } from '@/components/InfoPage'
import { DELIVERY_PAGE } from '@/utils/infoPages'
import { INSTAGRAM_URL } from '@/utils/contacts'
import {
  asSentence,
  DELIVERY_AREA,
  DELIVERY_COST,
  DELIVERY_TIME,
  PAYMENT_METHODS,
  RETURN_DAYS,
  RETURN_POLICY,
} from '@/utils/shopFacts'

/**
 * «Доставка и оплата».
 *
 * Каждое утверждение — из таблицы «Факты владельца (08.12.2026)» в
 * `SEO_PLAN.md`, раздел 6, а порядок оплаты — из того, как он устроен в коде
 * (`docs/domain.md`, «Payment»: счёт с реквизитами присылает бот, чек
 * отправляется ему же). Чего в таблице нет, того здесь не пишем: ни цены
 * доставки, ни адреса самовывоза, ни телефона. Поменялись условия — правится
 * таблица в плане и `utils/shopFacts.ts` (сводка ниже и блок «Коротко о
 * покупке» на карточке товара читают его), а заодно текст разделов этой
 * страницы, подвал и примечание главной.
 *
 * Сводка сверху отвечает на вопрос, с которым приходят из поиска («доставляете
 * ли в Казахстан?»), не заставляя читать разделы. Страница статическая (SSG):
 * весь текст лежит в HTML.
 */

const FACTS: IInfoFact[] = [
  { label: 'Куда', value: DELIVERY_AREA },
  { label: 'Срок', value: `${DELIVERY_TIME} до получения` },
  { label: 'Стоимость доставки', value: `${DELIVERY_COST} и зависит от адреса` },
  { label: 'Самовывоз', value: 'по договорённости' },
  { label: 'Оплата', value: PAYMENT_METHODS },
  { label: 'Возврат', value: RETURN_POLICY },
]

const SECTIONS: IInfoSection[] = [
  {
    id: 'delivery',
    title: 'Куда доставляем',
    body: [
      [
        'по Бишкеку;',
        'в регионы Кыргызстана - через доставщиков-посредников;',
        'в Казахстан - так же, через доставщиков-посредников.',
      ],
      'Стоимость доставки обговаривается отдельно и зависит от адреса. Самовывоз - тоже по договорённости.',
      <Text key="profile" tone="secondary">
        Адрес и удобный способ получения можно заранее вписать в{' '}
        <AppLink href="/account">профиле</AppLink> - их видит только магазин, когда договаривается с
        вами о доставке.
      </Text>,
    ],
  },
  {
    id: 'timing',
    title: 'Сроки',
    body: [
      asSentence(`${DELIVERY_TIME} до получения`),
      <Text key="cycle" tone="secondary">
        Срок считается от закрытия сбора, а не от дня заявки: товар закупается по всем заявкам сбора
        разом, общим заказом. Как это устроено - на странице{' '}
        <AppLink href="/about#cycle">«О магазине»</AppLink>.
      </Text>,
    ],
  },
  {
    id: 'payment',
    title: 'Оплата',
    body: [
      'На сайте оплаты нет: заявка - это не платёж, деньги при её оформлении не списываются. Платите вы после того, как магазин подтвердит заявку:',
      [
        'Telegram-бот присылает счёт - состав заявки, сумму и реквизиты;',
        'вы переводите сумму на карту - О!Деньги, Бакай Банк, MBank или Simbank;',
        'отправляете чек боту кнопкой «📎 Отправить чек» - фото или PDF;',
        'когда магазин примет чек, бот сообщит, что оплата получена.',
      ],
      'Пока заявка ждёт подтверждения, цены в ней идут вслед за каталогом. В счёте - цены на момент подтверждения, дальше они не меняются.',
    ],
  },
  {
    id: 'returns',
    title: 'Возврат',
    body: [
      `Вернуть товар можно только при браке. Сообщите о нём в течение ${RETURN_DAYS} дней после получения.`,
      <Text key="how" tone="secondary">
        Написать можно боту - кнопкой «✍️ Написать Sululu» в меню - или в{' '}
        <AppLink href={INSTAGRAM_URL} target="_blank">
          Instagram магазина
        </AppLink>
        .
      </Text>,
    ],
  },
]

const DeliveryPage: React.FC = () => (
  <InfoPage
    page={DELIVERY_PAGE}
    lead="Доставляем по Бишкеку, в регионы Кыргызстана и в Казахстан. Оплата - переводом на карту после подтверждения заявки, счёт и реквизиты присылает Telegram-бот."
    facts={FACTS}
    sections={SECTIONS}
    footer={
      <Text size="sm" tone="secondary">
        Остались вопросы - все способы связи на странице{' '}
        <AppLink href="/contacts">«Контакты»</AppLink>.
      </Text>
    }
  />
)

export default DeliveryPage
