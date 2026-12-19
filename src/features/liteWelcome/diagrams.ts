import type { GalleryCard } from './events'

type Tone = 'blue' | 'purple' | 'green' | 'gold' | 'neutral'

export interface ExampleDiagram {
  description: string
  height?: number
  boxes: Array<[x: number, y: number, width: number, label: string, tone?: Tone, shape?: 'diamond' | 'pill' | 'database']>
  lines: Array<[path: string, dashed?: boolean]>
  labels?: Array<[x: number, y: number, label: string]>
  groups?: Array<[x: number, y: number, width: number, height: number, tone: Tone]>
  bars?: Array<[x: number, y: number, width: number, tone: Tone]>
}

export const welcomeFlowchart: ExampleDiagram = {
  description: 'Check whether checkout was paid. Ship paid orders and put the rest on hold.',
  height: 118,
  boxes: [
    [9, 43, 86, 'Checkout', 'purple'], [118, 43, 102, 'Paid?', 'purple', 'diamond'],
    [307, 15, 95, 'Ship order', 'purple'], [307, 72, 95, 'On hold', 'purple'],
  ],
  lines: [['M95 61H117'], ['M220 61H244Q251 61 251 54V40Q251 33 259 33H306'], ['M220 61H244Q251 61 251 69V82Q251 90 259 90H306']],
  labels: [[275, 22, 'Yes'], [275, 81, 'No']],
}

export const welcomeArchitecture: ExampleDiagram = {
  description: 'A browser calls the gateway and order API. Orders are stored in the database.',
  height: 118,
  boxes: [
    [8, 52, 76, 'Browser', 'blue'], [111, 52, 81, 'Gateway', 'green'],
    [213, 52, 82, 'Order API', 'purple'], [344, 50, 43, '', 'gold', 'database'],
  ],
  lines: [['M84 70H110'], ['M192 70H212'], ['M295 70H343']],
  labels: [[135, 26, 'Services'], [369, 26, 'Data'], [366, 103, 'Orders']],
  groups: [[102, 7, 204, 103, 'blue'], [326, 7, 81, 103, 'gold']],
}

export const galleryDiagrams: Record<GalleryCard, ExampleDiagram> = {
  payment_to_shipping: {
    description: 'Check stock after payment. Pack and ship if in stock. Backorder and check again after restocking.',
    boxes: [
      [12, 46, 79, 'Paid', 'blue', 'pill'], [117, 46, 106, 'In stock?', 'purple', 'diamond'],
      [274, 46, 92, 'Pack order', 'purple'], [274, 132, 92, 'Ship order', 'green', 'pill'],
      [123, 132, 94, 'Backorder', 'gold'],
    ],
    lines: [['M91 64H116'], ['M223 64H273'], ['M320 82V131'], ['M170 106V131'], ['M123 150H104Q96 150 96 142V94Q96 86 104 86H140', true]],
    labels: [[248, 55, 'Yes'], [191, 120, 'No'], [59, 135, 'Restock']],
  },
  one_login_two_apps: {
    description: 'Sign in to the identity provider for Docs and reuse that session to access Tickets.',
    boxes: [
      [12, 47, 85, 'Docs'], [146, 47, 106, 'Sign in', 'purple'], [306, 47, 91, 'View docs', 'blue'],
      [12, 131, 85, 'Tickets'], [146, 131, 106, 'Use session', 'purple'], [306, 131, 91, 'See tickets', 'green'],
    ],
    lines: [['M97 65H145'], ['M252 65H305'], ['M97 149H145'], ['M252 149H305']],
    labels: [[54, 30, 'Open app'], [199, 30, 'Identity provider'], [352, 30, 'Access']],
    groups: [[134, 8, 130, 180, 'purple']],
  },
  store_services: {
    description: 'The gateway routes reads to the catalog and purchases to the order API, which use separate databases.',
    boxes: [
      [8, 81, 91, 'Gateway', 'blue'], [156, 44, 89, 'Catalog'],
      [156, 122, 89, 'Order API'], [324, 42, 62, '', 'green', 'database'],
      [324, 120, 62, '', 'purple', 'database'],
    ],
    lines: [['M99 99H115Q123 99 123 91V70Q123 62 131 62H155'], ['M99 99H115Q123 99 123 107V132Q123 140 131 140H155'], ['M245 62H323'], ['M245 140H323']],
    labels: [[200, 28, 'Services'], [116, 52, 'Read'], [116, 155, 'Buy'], [355, 94, 'Products'], [355, 173, 'Orders']],
    groups: [[143, 8, 116, 180, 'green']],
  },
  look_up_order: {
    description: 'The client requests order 42. The order API looks it up in the database and returns the order with status 200.',
    boxes: [[8, 10, 83, 'Client', 'blue'], [160, 10, 91, 'Order API', 'purple'], [313, 10, 90, 'Database', 'green']],
    lines: [
      ['M50 77H204'], ['M206 107H357'], ['M358 141H207', true], ['M205 174H52', true],
    ],
    labels: [[124, 68, 'GET /orders/42'], [281, 97, 'Look up by ID'], [284, 132, 'Order details'], [125, 165, '200 OK']],
    bars: [[49, 47, 2, 'blue'], [204, 47, 3, 'purple'], [357, 47, 2, 'green']],
  },
  order_status: {
    description: 'An unpaid order can be canceled or paid. Paid orders ship and are then delivered.',
    boxes: [
      [10, 43, 87, 'Unpaid', 'blue', 'pill'], [157, 43, 87, 'Paid', 'purple', 'pill'],
      [301, 43, 91, 'Shipped', 'blue', 'pill'], [10, 131, 87, 'Canceled', 'neutral', 'pill'],
      [301, 131, 91, 'Delivered', 'green', 'pill'],
    ],
    lines: [['M97 61H156'], ['M244 61H300'], ['M54 79V130'], ['M346 79V130'], ['M97 149H198'], ['M301 149H205']],
    labels: [[126, 52, 'Pay'], [273, 52, 'Ship'], [82, 108, 'Cancel'], [315, 108, 'Deliver'], [202, 155, '◉']],
  },
  product_release: {
    description: 'Plan a release across four weeks: design in week one, build in weeks two and three, test in weeks three and four, and release at the end of week four.',
    boxes: [],
    lines: [],
    labels: [
      [115, 25, 'Week 1'], [193, 25, 'Week 2'], [271, 25, 'Week 3'], [349, 25, 'Week 4'],
      [43, 62, 'Design'], [43, 99, 'Build'], [43, 136, 'Test'], [43, 173, 'Release'],
    ],
    bars: [[88, 49, 61, 'blue'], [166, 86, 129, 'purple'], [244, 123, 121, 'green'], [365, 160, 15, 'green']],
  },
}
