import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import WelcomeDialog from './WelcomeDialog.vue'

describe('WelcomeDialog dismissal', () => {
  it.each([
    [1, 'close_button_pointer'],
    [0, 'close_button_keyboard'],
  ])('reports the source of a close button click with detail %i', (detail, method) => {
    const dialog = mount(WelcomeDialog)
    try {
      dialog.get('[aria-label="Close welcome"]').element.dispatchEvent(new MouseEvent('click', { detail }))
      expect(dialog.emitted('dismiss')).toEqual([[method]])
    } finally {
      dialog.unmount()
    }
  })

  it('reports Escape separately', () => {
    const dialog = mount(WelcomeDialog)
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
      expect(dialog.emitted('dismiss')).toEqual([['escape']])
    } finally {
      dialog.unmount()
    }
  })
})
