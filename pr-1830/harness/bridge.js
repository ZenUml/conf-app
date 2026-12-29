// Stands in for the Forge bridge: context, REST and modals go to the parent page.
const host = window.parent
const name = new URLSearchParams(location.search).get('frame')
const ctx = () => JSON.parse(JSON.stringify(host.__contexts[name]))
export class FeatureFlags { async initialize() {} async checkFlag() { return false } shutdown() {} isInitialized() { return true } }
export const view = {
  getContext: async () => ctx(), onClose: async (cb) => { host.__onClose[name] = cb },
  submit: async (o) => host.__close(name, o), close: async (o) => host.__close(name, o),
  refresh: async () => {}, theme: { enable: async () => {} }, changeWindowTitle: async () => {}, emitReadyEvent: async () => {},
}
export const router = { open: async () => {}, navigate: async () => {} }
export const events = { emit: async () => {}, on: async () => ({ unsubscribe() {} }) }
export const requestConfluence = async (url, o = {}) => {
  const { status, body } = await host.__asUser(url, o)
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}
export const invokeRemote = async () => ({ status: 404, body: {} })
export const invoke = async () => ({})
export class Modal { constructor(o) { this.o = o } async open() { host.__modal(ctx(), this.o) } async close() {} }
