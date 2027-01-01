import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeClipboard, writeClipboardWithMethod } from './clipboard'

function setClipboard(writeText: ((t: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  })
}
function setExecCommand(impl: (() => boolean) | undefined) {
  if (impl) Object.defineProperty(document, 'execCommand', { value: impl, configurable: true })
  else delete (document as { execCommand?: unknown }).execCommand
}

afterEach(() => {
  setExecCommand(undefined)
  vi.restoreAllMocks()
})

describe('writeClipboard', () => {
  it('uses the async Clipboard API when it works', async () => {
    const writeText = vi.fn(async () => {})
    setClipboard(writeText)
    const exec = vi.fn(() => true)
    setExecCommand(exec)
    await expect(writeClipboardWithMethod('hello')).resolves.toBe('clipboard_api')
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(exec).not.toHaveBeenCalled()
  })

  it('selects inside an open dialog when clipboard permissions are denied', async () => {
    setClipboard(undefined)
    const dialog = document.createElement('dialog')
    dialog.open = true
    const copy = document.createElement('button')
    dialog.appendChild(copy)
    document.body.appendChild(dialog)
    try {
      copy.focus()
      setExecCommand(() => dialog.querySelector('textarea')?.value === 'Version 3')
      await expect(writeClipboardWithMethod('Version 3')).resolves.toBe('exec_command')
      expect(dialog.querySelector('textarea')).toBeNull()
      expect(document.activeElement).toBe(copy)
    } finally {
      dialog.remove()
    }
  })

  it('falls back to execCommand when the async API rejects, and removes its textarea', async () => {
    setClipboard(vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError') }))
    let copiedValue: string | undefined
    setExecCommand(() => {
      copiedValue = (document.querySelector('textarea') as HTMLTextAreaElement | null)?.value
      return true
    })
    await expect(writeClipboardWithMethod('fallback text')).resolves.toBe('exec_command')
    expect(copiedValue).toBe('fallback text')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('falls back when there is no async Clipboard API at all', async () => {
    setClipboard(undefined)
    setExecCommand(() => true)
    await expect(writeClipboard('x')).resolves.toBe(true)
  })

  it('resolves false when both paths fail, and still removes its textarea', async () => {
    setClipboard(vi.fn(async () => { throw new Error('denied') }))
    setExecCommand(() => { throw new Error('not supported') })
    await expect(writeClipboard('x')).resolves.toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('resolves false when execCommand reports failure', async () => {
    setClipboard(undefined)
    setExecCommand(() => false)
    await expect(writeClipboard('x')).resolves.toBe(false)
  })
})
