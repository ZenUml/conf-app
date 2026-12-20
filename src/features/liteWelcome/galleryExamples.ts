import type { GalleryCard } from './events'
import store from './store.drawio?raw'

export const examples = {
  payment_to_shipping: {
    renderer: 'mermaid',
    source: `flowchart LR
      paid([Paid]) --> stock{In stock?}
      stock -->|Yes| pack[Pack order] --> ship([Ship order])
      stock -->|No| wait[Backorder]
      wait -. Restock .-> stock
      classDef done fill:#d5e8d4,stroke:#82b366
      classDef pending fill:#fff2cc,stroke:#d6b656
      class ship done
      class wait pending`,
  },
  one_login_two_apps: {
    renderer: 'mermaid',
    source: `flowchart LR
      docs[Docs] --> login[Sign in] --> view[View docs]
      tickets[Tickets] --> reuse[Use session] --> see[See tickets]
      subgraph Identity provider
        login
        reuse
      end
      classDef identity fill:#eee7fc,stroke:#9673a6
      class login,reuse identity`,
  },
  store_services: { renderer: 'drawio', source: store },
  look_up_order: {
    renderer: 'sequence',
    source: `title GET /orders/42
Client
OrderAPI
@Database Orders

Client->OrderAPI.getOrder(42) {
  order = Orders.findById(42)
  return order
}`,
  },
  order_status: {
    renderer: 'mermaid',
    source: `stateDiagram-v2
      direction LR
      Unpaid --> Paid: Pay
      Unpaid --> Canceled: Cancel
      Paid --> Shipped: Ship
      Shipped --> Delivered: Deliver
      classDef done fill:#d5e8d4,stroke:#82b366
      class Delivered done`,
  },
  product_release: {
    renderer: 'mermaid',
    source: `---
config:
  gantt:
    useWidth: 580
    barHeight: 36
    barGap: 10
    fontSize: 18
    leftPadding: 32
    rightPadding: 62
---
gantt
      dateFormat YYYY-MM-DD
      axisFormat %b %d
      tickInterval 1week
      todayMarker off
      Design   :done, design, 2026-06-01, 7d
      Build    :active, build, after design, 14d
      Test     :test, 2026-06-15, 12d
      Release  :milestone, ship, 2026-06-28, 0d`,
  },
} as const satisfies Record<GalleryCard, { renderer: 'mermaid' | 'drawio' | 'sequence'; source: string }>
