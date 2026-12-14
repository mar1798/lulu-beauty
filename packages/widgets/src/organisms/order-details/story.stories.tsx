import type { StoryFn, Meta } from '@storybook/react'
import { OrderDetails } from '.'
import { PromoCodeField } from '../../molecules/promo-code-field'
import {
  feedOrder,
  feedOrderDetails,
  feedOrderWithPromotions,
  feedPromoCodeField,
} from '../../stories/feed'
import { StoryWrapper } from '../../stories/wrapper'

export default {
  title: 'Organisms/OrderDetails',
  component: OrderDetails,
} satisfies Meta<typeof OrderDetails>

const Template: StoryFn<typeof OrderDetails> = args => (
  <StoryWrapper>
    <OrderDetails {...args} />
  </StoryWrapper>
)

export const Default = Template.bind({})
Default.parameters = {
  layout: 'centered',
}
Default.args = feedOrderDetails()

/** Своя отмена при открытом сборе: она обратима, а не окончательна. */
export const Cancelled = Template.bind({})
Cancelled.parameters = { layout: 'centered' }
Cancelled.args = {
  ...feedOrderDetails(),
  order: feedOrder({
    status: 'CANCELLED_BY_CUSTOMER',
    isEditable: false,
    isRestorable: true,
    isCancellable: false,
    pendingStage: null,
  }),
  onRestore: () => undefined,
}

/**
 * Отмена владельца: возвращает её он сам, поэтому кнопки нет — вместо неё
 * объяснение, к кому идти. Пустая карточка тут читалась бы как поломка.
 */
export const CancelledByOwner = Template.bind({})
CancelledByOwner.parameters = { layout: 'centered' }
CancelledByOwner.args = {
  ...feedOrderDetails(),
  order: feedOrder({
    status: 'CANCELLED_BY_OWNER',
    isEditable: false,
    isRestorable: false,
    isCancellable: false,
    pendingStage: null,
  }),
  isCurrentCycle: true,
  onRestore: () => undefined,
}

/**
 * Сбор закрыт, владелец закупает. Правки нет, но заявка ещё не куплена — значит
 * отозвать её можно, и карточка говорит, чего именно человек ждёт.
 */
export const Purchasing = Template.bind({})
Purchasing.parameters = { layout: 'centered' }
Purchasing.args = {
  ...feedOrderDetails(),
  order: feedOrder({ isEditable: false, pendingStage: 'PURCHASING' }),
  onCancel: () => undefined,
}

/**
 * Та же заявка спустя недели. Именно этот экран был пустым: бейдж «Ожидает
 * подтверждения» и ни слова под ним. Кнопок здесь снова нет — `isCancellable`
 * приходит `false`, — но теперь под шапкой сказано, что произошло и куда
 * написать: отменять нечего, отвечать по такой заявке магазину.
 */
export const Unfulfilled = Template.bind({})
Unfulfilled.parameters = { layout: 'centered' }
Unfulfilled.args = {
  ...feedOrderDetails(),
  order: feedOrder({ isEditable: false, isCancellable: false, pendingStage: 'UNFULFILLED' }),
  onCancel: () => undefined,
}

/** Скелетон вместо спиннера: раскладка известна заранее, страница не прыгает. */
export const Loading = Template.bind({})
/* `padded`, а не `centered`: у скелетона нет содержимого, задающего ширину. */
Loading.parameters = { layout: 'padded' }
Loading.args = { ...feedOrderDetails(), order: null, isLoading: true }

/** Акции заявки: подарок после состава, строки скидок, промокод и выданный код. */
export const WithPromotions = Template.bind({})
WithPromotions.parameters = { layout: 'centered' }
WithPromotions.args = {
  ...feedOrderDetails(),
  order: feedOrderWithPromotions(),
  promoCodesHref: '/promocodes',
}

/** Правимая заявка: промокод вводится здесь же, тем же полем, что на оформлении. */
export const WithPromoCodeField = Template.bind({})
WithPromoCodeField.parameters = { layout: 'centered' }
WithPromoCodeField.args = {
  ...feedOrderDetails(),
  order: feedOrder({ isEditable: true }),
  onItemQuantityChange: () => undefined,
  onItemRemove: () => undefined,
  promoCode: <PromoCodeField {...feedPromoCodeField()} />,
}

/** Заявку оплачивает сертификат: строка оплаты и «К переводу» под итогом. */
export const WithCertificate = Template.bind({})
WithCertificate.parameters = { layout: 'centered' }
WithCertificate.args = {
  ...feedOrderDetails(),
  order: feedOrder({
    isEditable: false,
    certificate: { code: 'GIFT-ABCD-EFGH', amountCents: 100_000 },
  }),
}

export const WithPromotionsMobile = Template.bind({})
WithPromotionsMobile.parameters = { layout: 'fullscreen', viewport: { defaultViewport: 'mobile1' } }
WithPromotionsMobile.args = WithPromotions.args
