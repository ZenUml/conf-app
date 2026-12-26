import type { GalleryCard } from './events'
import store from './store.drawio?raw'
import shipping from './examples/shipping.mmd?raw'
import login from './examples/login.mmd?raw'
import status from './examples/status.mmd?raw'
import release from './examples/release.mmd?raw'

export const examples = {
  payment_to_shipping: { renderer: 'mermaid', source: shipping },
  one_login_two_apps: { renderer: 'mermaid', source: login },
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
  order_status: { renderer: 'mermaid', source: status },
  product_release: { renderer: 'mermaid', source: release },
} as const satisfies Record<GalleryCard, { renderer: 'mermaid' | 'drawio' | 'sequence'; source: string }>
