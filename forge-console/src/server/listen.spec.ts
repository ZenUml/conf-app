import type { AddressInfo } from 'node:net'
import Fastify from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import viteConfig from '../../vite.config'
import { LISTEN_OPTIONS } from './listen'

const servers: { close(): Promise<unknown> }[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()))
})

describe('console listen address', () => {
  it('serves this machine only', async () => {
    const server = Fastify()
    servers.push(server)
    // Port 0: a console that is already running must not fail this test.
    await server.listen({ ...LISTEN_OPTIONS, port: 0 })
    expect(server.addresses().map(a => (a as AddressInfo).address)).toEqual(['127.0.0.1'])
  })

  it('keeps the dev frontend, which proxies /api, on this machine and on the same API address', () => {
    const { server } = viteConfig as { server: { host: string; proxy: Record<string, { target: string }> } }
    expect(server.host).toBe('127.0.0.1')
    expect(server.proxy['/api'].target).toBe(`http://${LISTEN_OPTIONS.host}:${LISTEN_OPTIONS.port}`)
  })
})
