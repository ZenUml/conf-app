import type { WELCOME_EXPERIMENT, WelcomePilot } from './pilot'

export const welcomeTabs = {
  mermaid: 'Mermaid',
  drawio: 'draw.io',
  openapi: 'OpenAPI',
} as const

export const galleryTitles = {
  payment_to_shipping: 'From payment to shipping',
  one_login_two_apps: 'One login, two apps',
  store_services: 'How store services interact',
  look_up_order: 'Look up an order',
  order_status: 'Order status changes',
  product_release: 'Plan a product release',
  order_openapi: 'Look up an order · OpenAPI docs',
} as const

export type WelcomeTab = keyof typeof welcomeTabs
export type WelcomeExample = keyof typeof galleryTitles
export type GalleryCard = Exclude<WelcomeExample, 'order_openapi'>
export type WelcomeSource = 'welcome' | 'direct'
export type WelcomeClose = 'close_button_pointer' | 'close_button_keyboard' | 'escape' | 'host_close'

export interface WelcomeEventProperties {
  welcome_experiment: typeof WELCOME_EXPERIMENT
  welcome_arm: WelcomePilot['arm']
  welcome_tab: WelcomeTab
  welcome_example: WelcomeExample
  welcome_selection: `Preview · ${typeof welcomeTabs[WelcomeTab]}` | `Gallery · ${typeof galleryTitles[WelcomeExample]}`
  welcome_source: WelcomeSource
  welcome_close_method: WelcomeClose
}
