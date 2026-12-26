import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'zenuml.auto-repair-pasted-code.v1'

async function loadPreference() {
  vi.resetModules()
  return import('./preferences')
}

describe('auto repair preference', () => {
  beforeEach(() => { localStorage.clear() })

  it.each([
    ['the user never touched the switch', null, false],
    ['the user turned the switch on', 'on', true],
    ['the user turned the switch off', 'off', false],
  ])('when %s', async (_case, stored, expected) => {
    if (stored) localStorage.setItem(KEY, stored)
    expect((await loadPreference()).autoRepairEnabled.value).toBe(expected)
  })

  it('stays off when browser storage cannot be read', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    try { expect((await loadPreference()).autoRepairEnabled.value).toBe(false) }
    finally { read.mockRestore() }
  })

  it('keeps the choice for the next visit after the user turns the switch on', async () => {
    (await loadPreference()).setAutoRepairEnabled(true)
    expect((await loadPreference()).autoRepairEnabled.value).toBe(true)
  })
})
